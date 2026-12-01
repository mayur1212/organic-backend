import { Router } from "express";
import { createCoupon, deleteCoupon, listCoupons, updateCoupon } from "../controllers/coupon-controller.js";
import { requireRole } from "../middleware/auth.js";

export const couponRouter = Router();

couponRouter.get("/coupons", listCoupons);
couponRouter.use("/admin/coupons", requireRole("admin"));
couponRouter.get("/admin/coupons", listCoupons);
couponRouter.post("/admin/coupons", createCoupon);
couponRouter.put("/admin/coupons/:id", updateCoupon);
couponRouter.delete("/admin/coupons/:id", deleteCoupon);
