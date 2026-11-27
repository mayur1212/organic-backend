import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { register, login, getSession, logout } from "../controllers/account-controller.js";

export const accountRouter = Router();

const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 50,
  message: { success: false, message: "Too many sign-in attempts. Try again later." },
});

accountRouter.post("/account/register", authLimit, register);
accountRouter.post("/account/login", authLimit, login);
accountRouter.get("/account/session", getSession);
accountRouter.post("/account/logout", logout);
