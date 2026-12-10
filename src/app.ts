import express from "express";
import cors from "cors";
import { categoryRouter } from "./routes/category-routes.js";
import { catalogRouter } from "./routes/catalog-routes.js";
import { productAdminRouter } from "./routes/product-admin-routes.js";
import { deliveryLocationRouter } from "./routes/delivery-location-routes.js";
import { websiteRouter } from "./routes/website-routes.js";
import { orderRouter, razorpayWebhook } from "./routes/order-routes.js";
import { accountRouter } from "./routes/account-routes.js";
import { couponRouter } from "./routes/coupon-routes.js";
import { homepageProductsRouter } from "./routes/homepage-products-routes.js";
import { leadRouter } from "./routes/lead-routes.js";
import { reviewRouter } from "./routes/review-routes.js";
import { wishlistRouter } from "./routes/wishlist-routes.js";
import { handleError } from "./middleware/error-handler.js";

export const app = express();

if (process.env.VERCEL === "1") app.set("trust proxy", 1);

const frontendOrigins = (process.env.FRONTEND_ORIGIN || "http://localhost:3000")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

app.use(cors({
  origin: frontendOrigins,
  credentials: true,
}));

app.use("/api", websiteRouter);
app.use("/api", categoryRouter);
app.use("/api", productAdminRouter);
// Razorpay verifies the signature against the raw body before JSON parsing.
app.use("/api", razorpayWebhook);
app.use(express.json());
app.use("/api", accountRouter);
app.use("/api", couponRouter);
app.use("/api", homepageProductsRouter);
app.use("/api", leadRouter);
app.use("/api", orderRouter);
app.use("/api", reviewRouter);
app.use("/api", wishlistRouter);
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

app.use(handleError);

export default app;
