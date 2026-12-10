import { Router } from "express";
import {
  deleteReview, listAdminReviews, listProductReviews, moderateReview, setReviewHelpful, submitProductReview,
} from "../controllers/review-controller.js";
import { requireRole } from "../middleware/auth.js";

export const reviewRouter = Router();

reviewRouter.get("/products/:productId/reviews", listProductReviews);
reviewRouter.post("/products/:productId/reviews", requireRole("customer"), submitProductReview);
reviewRouter.put("/products/:productId/reviews/helpful", requireRole("customer"), setReviewHelpful);
reviewRouter.get("/admin/reviews", requireRole("admin"), listAdminReviews);
reviewRouter.put("/admin/reviews", requireRole("admin"), moderateReview);
reviewRouter.delete("/admin/reviews", requireRole("admin"), deleteReview);
