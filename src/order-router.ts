import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { Router, raw } from "express";
import type { PoolClient } from "pg";
import { requireRole } from "./account-router.js";
import { z } from "zod";
import { database } from "./db.js";

export const orderRouter = Router();
export const razorpayWebhook = Router();

const cartItem = z.object({ id: z.string().min(1).max(150), quantity: z.number().int().min(1).max(1000) });
const input = z.object({
  key: z.uuid(),
  name: z.string().trim().min(1).max(150),
  address: z.string().trim().min(1).max(500),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  pin: z.string().regex(/^[1-9]\d{5}$/),
  payment: z.enum(["online", "cod"]),
  coupon: z.enum(["", "FRESH10"]),
  expectedAmount: z.number().int().min(0).max(2147483647),
  items: z.array(cartItem).min(1).max(100).refine((items) => new Set(items.map(({ id }) => id)).size === items.length),
});
const gatewayPayment = z.object({
  id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
  order_id: z.string(),
  currency: z.string(),
  amount: z.number().int(),
  status: z.string(),
  method: z.string(),
});

type Item = z.infer<typeof cartItem> & { name: string; unitPrice: number };
type Order = {
  id: string; customer_id: string | null; customer_name: string | null; stock_reserved: boolean; request_hash: string; phone: string; address: string; items: Item[];
  subtotal: number; shipping: number; discount: number; amount: number; status: string;
  payment_type: "online" | "cod"; gateway_order_id: string | null;
  gateway_payment_id: string | null; gateway_method: string | null;
  paid_at: Date | null; created_at: Date;
};

class OrderError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function publicOrder(order: Order) {
  return {
    customerName: order.customer_name ?? order.address.split(",", 1)[0]?.trim() ?? "",
    id: order.id, date: order.created_at, phone: order.phone, address: order.address,
    items: order.items, subtotal: order.subtotal, shipping: order.shipping,
    discount: order.discount, total: order.amount / 100, status: order.status,
    paymentStatus: order.paid_at ? (order.status === "Cancelled" && order.payment_type === "online" ? "Refund required" : "Paid") : "Pending",
    payment: order.payment_type === "cod" ? "Cash on delivery" : "Razorpay",
    gatewayOrderId: order.gateway_order_id, gatewayPaymentId: order.gateway_payment_id,
    gatewayMethod: order.gateway_method, paidAt: order.paid_at,
  };
}

function credentials() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId?.startsWith("rzp_test_") || !secret) throw new OrderError(503, "Razorpay Test Mode is currently unavailable.");
  return { keyId, secret };
}

async function razorpay(path: string, body?: object) {
  const { keyId, secret } = credentials();
  try {
    const response = await fetch("https://api.razorpay.com/v1/" + path, {
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Basic " + Buffer.from(keyId + ":" + secret).toString("base64"),
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : null,
    });
    if (response.ok) return await response.json();
  } catch {
    // Network failures are recoverable using the same checkout key.
  }
  throw new OrderError(502, "Razorpay is temporarily unavailable. Please try again.");
}

async function transaction<T>(fn: (client: PoolClient) => Promise<T>) {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function signatureMatches(secret: string, payload: string | Buffer, signature: string) {
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(payload).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

async function productsFor(client: PoolClient, items: { id: string }[]) {
  const { rows } = await client.query<{ id: string; name: string; price: string; stock: number }>(
    `SELECT p.id, p.name, p.price, p.stock FROM products p JOIN categories c ON c.id = p.category
     WHERE p.id = ANY($1) AND p.active AND c.active ORDER BY p.id FOR UPDATE OF p`,
    [items.map(({ id }) => id)],
  );
  return new Map(rows.map((product) => [product.id, product]));
}

async function deductStock(client: PoolClient, items: Item[]) {
  for (const { id, quantity } of items) {
    await client.query("UPDATE products SET stock = stock - $2 WHERE id = $1", [id, quantity]);
  }
}

async function recordPayment(payment: z.infer<typeof gatewayPayment>) {
  return transaction(async (client) => {
    const { rows: [order] } = await client.query<Order>(
      "SELECT * FROM store_orders WHERE gateway_order_id = $1 FOR UPDATE", [payment.order_id],
    );
    if (!order) return null;
    if (payment.currency !== "INR" || payment.amount !== order.amount) {
      throw new OrderError(409, "Payment amount does not match the order.");
    }
    if (order.paid_at) {
      if (order.gateway_payment_id !== payment.id) throw new OrderError(409, "A different payment is already recorded.");
      return order;
    }
    if (payment.status !== "captured") return order;

    let reserved = order.stock_reserved;
    let status = order.status;
    if (status !== "Cancelled" && !reserved) {
      // Legacy pending orders predate reservations. Never deduct below zero.
      const products = await productsFor(client, order.items);
      reserved = order.items.every(({ id, quantity }) => (products.get(id)?.stock ?? 0) >= quantity);
      if (reserved) await deductStock(client, order.items);
    }
    if (status !== "Cancelled") status = reserved ? "Paid" : "Paid · Stock review";
    const { rows: [updated] } = await client.query<Order>(
      `UPDATE store_orders SET gateway_payment_id = $2, gateway_method = $3, paid_at = now(), status = $4, stock_reserved = $5
       WHERE id = $1 RETURNING *`,
      [order.id, payment.id, payment.method, status, reserved],
    );
    return updated!;
  });
}

orderRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

orderRouter.use("/orders", requireRole("customer"));

orderRouter.post("/orders", async (req, res) => {
  const parsed = input.safeParse(req.body);
  if (!parsed.success) throw new OrderError(400, "Check your delivery details and cart quantities.");
  const data = parsed.data;
  const account = res.locals.account;
  const coverage = process.env.DELIVERY_PIN_CODES?.trim();
  if (coverage && !coverage.split(",").some((pin) => pin.trim() === data.pin)) {
    throw new OrderError(400, "Delivery is unavailable for this PIN code.");
  }
  const hash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  const order = await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [data.key]);
    const { rows: [previous] } = await client.query<Order>("SELECT * FROM store_orders WHERE access_key = $1", [data.key]);
    if (previous) {
      if (previous.customer_id !== account.id || hash !== previous.request_hash) throw new OrderError(409, "This checkout was already used.");
      return previous;
    }
    const products = await productsFor(client, data.items);
    const items = data.items.map((item) => {
      const product = products.get(item.id);
      if (!product || product.stock < item.quantity) throw new OrderError(409, "Stock changed. Refresh your cart and try again.");
      return { ...item, name: product.name, unitPrice: Math.round(Number(product.price) * 100) };
    });
    const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const shipping = subtotal < 49900 ? 4900 : 0;
    const discount = data.coupon ? Math.round(subtotal / 1000) * 100 : 0;
    const amount = subtotal + shipping - discount;
    if (amount !== data.expectedAmount || subtotal > 2147483647) {
      throw new OrderError(409, "Prices changed. Refresh your cart and review the total.");
    }
    const id = randomUUID();
    let gatewayOrderId: string | null = null;
    if (data.payment === "online") {
      const response = z.object({ id: z.string().regex(/^order_[A-Za-z0-9]+$/) })
        .safeParse(await razorpay("orders", { amount, currency: "INR", receipt: id }));
      if (!response.success) throw new OrderError(502, "Razorpay could not start checkout. Try again.");
      gatewayOrderId = response.data.id;
    }
    await deductStock(client, items);
    const address = [...new Set([data.name, ...data.address.split(",").map((part) => part.trim()).filter(Boolean), data.city, data.state, data.pin])].join(", ");
    const { rows: [created] } = await client.query<Order>(
      `INSERT INTO store_orders (id, access_key, request_hash, phone, address, items, subtotal, shipping,
       discount, amount, status, payment_type, gateway_order_id, customer_id, stock_reserved, customer_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Pending',$11,$12,$13,true,$14) RETURNING *`,
      [id, data.key, hash, account.phone, address, JSON.stringify(items), subtotal, shipping, discount, amount,
        data.payment, gatewayOrderId, account.id, data.name],
    );
    return created!;
  });
  const checkout = order.gateway_order_id && order.status === "Pending" && !order.paid_at
    ? { key: credentials().keyId, order_id: order.gateway_order_id, amount: order.amount, currency: "INR" }
    : null;
  res.json({ success: true, order: publicOrder(order), checkout });
});

orderRouter.get("/orders/status", async (_req, res) => {
  const { rows } = await database().query<Order>(
    "SELECT * FROM store_orders WHERE customer_id = $1 ORDER BY created_at DESC, id DESC", [res.locals.account.id],
  );
  res.json({ success: true, orders: rows.map(publicOrder) });
});

orderRouter.post("/orders/resume", async (req, res) => {
  const parsed = z.object({ id: z.uuid() }).safeParse(req.body);
  if (!parsed.success) throw new OrderError(400, "Invalid order lookup.");
  const { rows: [order] } = await database().query<Order & { access_key: string }>(
    "SELECT * FROM store_orders WHERE id = $1 AND customer_id = $2", [parsed.data.id, res.locals.account.id],
  );
  if (!order?.gateway_order_id || order.status !== "Pending" || order.paid_at) throw new OrderError(409, "This order is no longer payable.");
  res.json({ success: true, order: publicOrder(order), checkout: {
    key: credentials().keyId, order_id: order.gateway_order_id, amount: order.amount, currency: "INR",
  }, accessKey: order.access_key });
});

orderRouter.post("/orders/reconcile", async (req, res) => {
  const parsed = z.object({ id: z.uuid() }).safeParse(req.body);
  if (!parsed.success) throw new OrderError(400, "Invalid order lookup.");
  const { rows: [order] } = await database().query<Order>(
    "SELECT * FROM store_orders WHERE id = $1 AND customer_id = $2", [parsed.data.id, res.locals.account.id],
  );
  if (!order) throw new OrderError(404, "Order not found.");
  if (!order.gateway_order_id || order.paid_at) {
    return res.json({ success: true, order: publicOrder(order) });
  }
  const payments = z.object({ items: z.array(gatewayPayment) })
    .safeParse(await razorpay("orders/" + order.gateway_order_id + "/payments"));
  if (!payments.success) throw new OrderError(502, "Could not check payment status.");
  const captured = payments.data.items.find((payment) =>
    payment.status === "captured" && payment.order_id === order.gateway_order_id,
  );
  const updated = captured ? await recordPayment(captured) : null;
  res.json({ success: true, order: publicOrder(updated ?? order) });
});

orderRouter.post("/orders/verify", async (req, res) => {
  const parsed = z.object({
    key: z.uuid(),
    razorpay_order_id: z.string(),
    razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
    razorpay_signature: z.string(),
  }).safeParse(req.body);
  if (!parsed.success) throw new OrderError(400, "Invalid payment response.");
  const data = parsed.data;
  const { rows: [order] } = await database().query<Order>("SELECT * FROM store_orders WHERE access_key = $1 AND customer_id = $2", [data.key, res.locals.account.id]);
  if (!order?.gateway_order_id || data.razorpay_order_id !== order.gateway_order_id ||
      !signatureMatches(credentials().secret, order.gateway_order_id + "|" + data.razorpay_payment_id, data.razorpay_signature)) {
    throw new OrderError(400, "Payment signature verification failed.");
  }
  if (order.gateway_payment_id === data.razorpay_payment_id) {
    return res.json({ success: true, order: publicOrder(order) });
  }
  const payment = gatewayPayment.safeParse(await razorpay("payments/" + data.razorpay_payment_id));
  if (!payment.success || payment.data.id !== data.razorpay_payment_id || payment.data.order_id !== order.gateway_order_id) {
    throw new OrderError(409, "Payment does not match the order.");
  }
  const updated = await recordPayment(payment.data);
  res.json({ success: true, order: publicOrder(updated ?? order) });
});

razorpayWebhook.post("/payments/razorpay/webhook", raw({ type: "application/json", limit: "100kb" }), async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new OrderError(503, "Webhook is unavailable.");
  if (!Buffer.isBuffer(req.body) || !signatureMatches(secret, req.body, req.get("x-razorpay-signature") ?? "")) {
    throw new OrderError(401, "Invalid webhook signature.");
  }
  const event = JSON.parse(req.body.toString("utf8"));
  if (event.event === "payment.captured" || event.event === "order.paid") {
    const payment = gatewayPayment.safeParse(event.payload?.payment?.entity);
    if (!payment.success) throw new OrderError(400, "Invalid webhook payload.");
    await recordPayment(payment.data);
  }
  res.json({ success: true });
});

orderRouter.use("/admin/orders", requireRole("admin"));

orderRouter.get("/admin/orders", async (_req, res) => {
  const { rows } = await database().query<Order>("SELECT * FROM store_orders ORDER BY created_at DESC, id DESC");
  res.json({ success: true, orders: rows.map(publicOrder) });
});

orderRouter.put("/admin/orders", async (req, res) => {
  const parsed = z.object({
    id: z.uuid(),
    status: z.enum(["Paid", "Shipped", "Delivered", "Cancelled"]),
  }).safeParse(req.body);
  if (!parsed.success) throw new OrderError(400, "Invalid order status.");
  const { id, status } = parsed.data;
  const order = await transaction(async (client) => {
    const { rows: [previous] } = await client.query<Order>("SELECT * FROM store_orders WHERE id = $1 FOR UPDATE", [id]);
    if (!previous) throw new OrderError(404, "Order not found.");
    if (previous.status === status) return previous;
    const allowed = status === "Cancelled" ? ["Pending", "Paid", "Shipped", "Paid · Stock review", "Processing", "Packed"].includes(previous.status)
      : status === "Paid" ? previous.status === "Pending" && previous.payment_type === "cod"
      : status === "Shipped" ? ["Paid", "Processing", "Packed"].includes(previous.status)
      : previous.status === "Shipped";
    if (!allowed) throw new OrderError(409, "This order cannot move to that status.");
    if (status === "Cancelled" && previous.stock_reserved) {
      await client.query("SELECT id FROM products WHERE id = ANY($1) ORDER BY id FOR UPDATE", [previous.items.map(({ id }) => id)]);
      for (const { id: productId, quantity } of previous.items) {
        await client.query("UPDATE products SET stock = stock + $2 WHERE id = $1", [productId, quantity]);
      }
    }
    const { rows: [updated] } = await client.query<Order>(
      `UPDATE store_orders SET status = $2, stock_reserved = stock_reserved AND $2 <> 'Cancelled',
       paid_at = CASE WHEN $2 = 'Paid' THEN now() ELSE paid_at END WHERE id = $1 RETURNING *`, [id, status],
    );
    return updated!;
  });
  res.json({ success: true, order: publicOrder(order) });
});

export function handleOrderError(error: unknown): OrderError | undefined {
  return error instanceof OrderError ? error : undefined;
}
