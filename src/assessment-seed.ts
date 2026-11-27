import bcrypt from "bcrypt";
import type { PoolClient } from "pg";

const staff = [
  { id: "af000000-0000-4000-8000-000000000001", name: "Store Admin", email: "admin@virarorganics.test", phone: "9890000001", variable: "DEMO_ADMIN_PASSWORD", role: "admin" },
  { id: "af000000-0000-4000-8000-000000000002", name: "Sales Executive", email: "sales@virarorganics.test", phone: "9890000002", variable: "DEMO_SALES_PASSWORD", role: "sales" },
  { id: "af000000-0000-4000-8000-000000000003", name: "Demo Customer", email: "customer@virarorganics.test", phone: "9890000003", variable: "DEMO_CUSTOMER_PASSWORD", role: "customer" },
] as const;

export async function seedAssessment(client: PoolClient) {
  const passwords = staff.map(({ variable }) => process.env[variable]);
  if (passwords.every((password) => !password)) {
    console.log("Assessment accounts and fixtures skipped. Set all three DEMO_*_PASSWORD variables to seed them.");
    return;
  }
  if (!passwords.every((password) => password && password.length >= 10 && Buffer.byteLength(password) <= 72)) {
    throw new Error("All three demo passwords must have at least 10 characters and at most 72 bytes.");
  }
  for (const [index, account] of staff.entries()) {
    await client.query(
      `INSERT INTO accounts (id,name,email,phone,password_hash,role) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET password_hash=EXCLUDED.password_hash`,
      [account.id, account.name, account.email, account.phone, await bcrypt.hash(passwords[index]!, 12), account.role],
    );
  }
  const { rows: products } = await client.query<{ id: string; name: string; price: string }>(
    `SELECT p.id,p.name,p.price FROM products p JOIN categories c ON c.id=p.category
     WHERE p.active AND c.active AND p.stock > 0 ORDER BY (p.id IN ('organic-basmati-rice','organic-rolled-oats','organic-green-moong')) DESC,p.position,p.id LIMIT 5 FOR UPDATE OF p`,
  );
  if (products.length < 5) throw new Error("At least five published, in-stock products are required for the assessment seed.");

  const contacts = [
    ["Meera Joshi", "New", "today", "Pricing for a recurring cafeteria order."],
    ["Nikhil Shah", "Contacted", "today", "Needs a quote and a delivery estimate."],
    ["Anita Patil", "Converted", null, "Requested a monthly supply plan."],
    ["Rahul Desai", "Lost", null, "Enquired for a one-off community event."],
    ["Leena Kulkarni", "New", "tomorrow", "Checking bulk pack sizes for a café."],
  ] as const;
  for (const [index, [name, status, followUp, message]] of contacts.entries()) {
    const product = products[index]!;
    await client.query(
      `INSERT INTO leads (id,name,phone,email,product_id,product_name,quantity,message,status,follow_up_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE $10::text
         WHEN 'today' THEN (now() AT TIME ZONE 'Asia/Kolkata')::date
         WHEN 'tomorrow' THEN (now() AT TIME ZONE 'Asia/Kolkata')::date + 1 END)
       ON CONFLICT (id) DO NOTHING`,
      [`be000000-0000-4000-8000-00000000000${index + 1}`, name, `989001001${index}`,
        `lead${index + 1}@virarorganics.test`, product.id, product.name, (index + 1) * 10, message, status, followUp],
    );
  }

  for (const [index, status] of ["Pending", "Shipped", "Delivered"].entries()) {
    const product = products[index]!;
    const subtotal = Math.round(Number(product.price) * 100);
    const shipping = subtotal < 49900 ? 4900 : 0;
    const sampleCustomer = staff[2];
    const created = await client.query(
      `INSERT INTO store_orders (id,access_key,request_hash,phone,address,items,subtotal,shipping,discount,amount,
        status,payment_type,customer_id,stock_reserved,paid_at)
       VALUES ($1,$2,'demo-seed',$3,'Demo Customer, Virar West, Maharashtra, 401303',$4,$5,$6,0,$7,$8,'cod',$9,true,
        CASE WHEN $8 = 'Pending' THEN NULL ELSE now() END)
       ON CONFLICT (id) DO NOTHING`,
      [`ce000000-0000-4000-8000-00000000000${index + 1}`, `de000000-0000-4000-8000-00000000000${index + 1}`,
        sampleCustomer.phone, JSON.stringify([{ id: product.id, name: product.name, unitPrice: subtotal, quantity: 1 }]),
        subtotal, shipping, subtotal + shipping, status, sampleCustomer.id],
    );
    if (created.rowCount) await client.query("UPDATE products SET stock=stock-1 WHERE id=$1", [product.id]);
  }
}
