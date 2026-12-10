import { Router } from "express";
import { getWishlist, updateWishlist } from "../controllers/wishlist-controller.js";
import { requireRole } from "../middleware/auth.js";

export const wishlistRouter = Router();

wishlistRouter.route("/wishlist")
  .all((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  }, requireRole("customer"))
  .get(getWishlist)
  .put(updateWishlist);
