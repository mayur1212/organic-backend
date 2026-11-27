import { Router, raw } from "express";
import { requireRole } from "../middleware/auth.js";
import {
  createOrder,
  listCustomerOrders,
  resumePayment,
  reconcilePayment,
  verifyPayment,
  receivePaymentWebhook,
  listAdminOrders,
  updateOrder,
} from "../controllers/order-controller.js";

export const orderRouter = Router();

export const razorpayWebhook = Router();

orderRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
orderRouter.use("/orders", requireRole("customer"));
orderRouter.post("/orders", createOrder);
orderRouter.get("/orders/status", listCustomerOrders);
orderRouter.post("/orders/resume", resumePayment);
orderRouter.post("/orders/reconcile", reconcilePayment);
orderRouter.post("/orders/verify", verifyPayment);
razorpayWebhook.post("/payments/razorpay/webhook", raw({ type: "application/json", limit: "100kb" }), receivePaymentWebhook);
orderRouter.use("/admin/orders", requireRole("admin"));
orderRouter.get("/admin/orders", listAdminOrders);
orderRouter.put("/admin/orders", updateOrder);
