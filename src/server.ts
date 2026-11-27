import "dotenv/config";
import express from "express";
import type { ErrorRequestHandler } from "express";
import cors from "cors";
import { categoryRouter } from "./category-router.js";
import { catalogRouter } from "./catalog-router.js";
import { productAdminRouter } from "./product-admin-router.js";
import { database } from "./db.js";
import { deliveryLocationRouter } from "./delivery-location-router.js";

import { websiteRouter } from "./website-router.js";

import { handleOrderError, orderRouter, razorpayWebhook } from "./order-router.js";

import { accountRouter } from "./account-router.js";
import { leadRouter } from "./lead-router.js";

const app = express();

app.use(cors({
  origin: [process.env.FRONTEND_ORIGIN || "http://localhost:3000"],
  credentials: true,
}));

app.use("/api", websiteRouter);
app.use("/api", categoryRouter);
app.use("/api", productAdminRouter);
app.use("/api", razorpayWebhook);
app.use(express.json());
app.use("/api", accountRouter);
app.use("/api", leadRouter);
app.use("/api", orderRouter);
app.use("/api", deliveryLocationRouter);

app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "Ecommerce Backend API is running!",
  });
});

app.get("/api/health", (_req, res) => {
  res.json({ success: true, message: "Ecommerce Backend API is running!" });
});

app.use("/api", catalogRouter);
app.use("/api", (_req, res) => {
  res.status(404).json({ success: false, message: "Route not found" });
});

const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const orderError = handleOrderError(error);
  if (orderError) {
    res.status(orderError.status).json({ success: false, message: orderError.message });
    return;
  }

  const status = error.status;
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    res.status(status).json({ success: false, message: expressErrorMessage(status) });
    return;
  }

  console.error(error);
  res.status(500).json({ success: false, message: "Internal server error" });
};

function expressErrorMessage(status: number) {
  return status === 413 ? "Request body too large" : "Invalid request";
}

app.use(handleError);

const port = Number(process.env.PORT || 5000);
app.listen(port, async () => {
  console.log(`Server running on http://localhost:${port}`);

  try {
    const { rows } = await database().query<{ name: string }>(
      "SELECT current_database() AS name",
    );
    console.log(`PostgreSQL connected to ${rows[0]!.name}`);
  } catch {
    console.error("PostgreSQL connection failed. Check DATABASE_URL and whether PostgreSQL is running.");
  }
});
