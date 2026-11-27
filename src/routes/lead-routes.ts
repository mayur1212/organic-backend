import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireRole } from "../middleware/auth.js";
import {
  createEnquiry,
  listLeads,
  updateLead,
  getDashboardSummary,
} from "../controllers/lead-controller.js";

export const leadRouter = Router();

leadRouter.post("/enquiries", rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30,
  message: { success: false, message: "Too many enquiries. Try again later." },
}), createEnquiry);
leadRouter.use("/admin/leads", requireRole("admin", "sales"));
leadRouter.get("/admin/leads", listLeads);
leadRouter.put("/admin/leads", updateLead);
leadRouter.get("/admin/summary", requireRole("admin"), getDashboardSummary);
