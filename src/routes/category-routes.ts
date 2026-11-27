import { requireRole } from "../middleware/auth.js";
import { Router, json } from "express";
import {
  listCategories,
  listHomeCategories,
  listAdminCategories,
  updateHeaderSettings,
  createCategory,
  updateCategory,
  deleteCategory,
} from "../controllers/category-controller.js";

export const categoryRouter = Router();

categoryRouter.get("/categories", listCategories);
categoryRouter.get("/categories/home", listHomeCategories);
categoryRouter.use("/admin/categories", requireRole("admin"), json({ limit: "3mb" }));
categoryRouter.get("/admin/categories", listAdminCategories);
categoryRouter.put("/admin/categories/header-settings", updateHeaderSettings);
categoryRouter.post("/admin/categories", createCategory);
categoryRouter.put("/admin/categories/:id", updateCategory);
categoryRouter.delete("/admin/categories/:id", deleteCategory);
