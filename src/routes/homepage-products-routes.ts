import { Router } from "express";
import {
  listHomepageProducts, listHomepageProductSettings, saveHomepageProductSection,
} from "../controllers/homepage-products-controller.js";
import { requireRole } from "../middleware/auth.js";

export const homepageProductsRouter = Router();

homepageProductsRouter.get("/homepage-products", listHomepageProducts);
homepageProductsRouter.use("/admin/homepage-products", requireRole("admin"));
homepageProductsRouter.get("/admin/homepage-products", listHomepageProductSettings);
homepageProductsRouter.put("/admin/homepage-products/:section", saveHomepageProductSection);
