import { requireRole } from "../middleware/auth.js";
import { Router, json } from "express";
import {
  listPopularProducts,
  listAdminProducts,
  createProduct,
  updateProduct,
  deleteProduct,
} from "../controllers/product-admin-controller.js";

export const productAdminRouter = Router();

productAdminRouter.get("/products/popular", listPopularProducts);
productAdminRouter.use("/admin/products", requireRole("admin"), json({ limit: "17mb" }));
productAdminRouter.get("/admin/products", listAdminProducts);
productAdminRouter.post("/admin/products", createProduct);
productAdminRouter.put("/admin/products/:id", updateProduct);
productAdminRouter.delete("/admin/products/:id", deleteProduct);
