import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { getSession, listStaffAccounts, login, logout, manageStaffAccount, register } from "../controllers/account-controller.js";
import { requireRole, type Account } from "../middleware/auth.js";

export const accountRouter = Router();

const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 50,
  message: { success: false, message: "Too many sign-in attempts. Try again later." },
});

const staffChangeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true,
  keyGenerator: (_req, res) => (res.locals.account as Account).id,
  message: { success: false, message: "Too many staff account change attempts. Try again later." },
});

accountRouter.post("/account/register", authLimit, register);
accountRouter.post("/account/login", authLimit, login);
accountRouter.get("/account/session", getSession);
accountRouter.post("/account/logout", logout);
accountRouter.route("/admin/staff-accounts")
  .all(requireRole("admin"))
  .get(listStaffAccounts)
  .post(staffChangeLimit, manageStaffAccount("create"))
  .put(staffChangeLimit, manageStaffAccount("update"))
  .delete(staffChangeLimit, manageStaffAccount("delete"));
accountRouter.post("/admin/staff-password", requireRole("admin"), staffChangeLimit, manageStaffAccount("password"));
