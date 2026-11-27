import { requireRole } from "../middleware/auth.js";
import { Router, json } from "express";
import {
  getLogo,
  saveLogo,
  deleteLogo,
  listWebsiteContent,
  listAdminWebsiteContent,
  createWebsiteEntry,
  updateWebsiteEntry,
  deleteWebsiteEntry,
} from "../controllers/website-controller.js";

export const websiteRouter = Router();

websiteRouter.get("/website-logo", getLogo);
websiteRouter.use("/admin/website-logo", requireRole("admin"), json({ limit: "3mb" }));
websiteRouter.get("/admin/website-logo", getLogo);
websiteRouter.put("/admin/website-logo", saveLogo);
websiteRouter.delete("/admin/website-logo", deleteLogo);
websiteRouter.get("/website-content", listWebsiteContent);
websiteRouter.use("/admin/website-content", requireRole("admin"), json({ limit: "6mb" }));
websiteRouter.get("/admin/website-content", listAdminWebsiteContent);
websiteRouter.post("/admin/website-content", createWebsiteEntry);
websiteRouter.put("/admin/website-content/:id", updateWebsiteEntry);
websiteRouter.delete("/admin/website-content/:id", deleteWebsiteEntry);
