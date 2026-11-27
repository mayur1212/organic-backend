import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { Router, type Request, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { database } from "./db.js";

export type Role = "customer" | "admin" | "sales";
type Account = { id: string; name: string; email: string; phone: string; role: Role };
export const accountRouter = Router();
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const sessionAge = 60 * 60 * 24 * 7;
const email = z.email().max(254).transform((value) => value.toLowerCase());
const phone = z.string().regex(/^[6-9]\d{9}$/);
const password = z.string().min(10).refine((value) => Buffer.byteLength(value) <= 72);

function bearer(request: Request) {
  return /^Bearer ([a-f0-9]{64})$/.exec(request.get("authorization") ?? "")?.[1];
}

export async function accountFor(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  const { rows: [account] } = await database().query<Account>(
    `SELECT a.id, a.name, a.email, a.phone, a.role FROM account_sessions s
     JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashToken(token)],
  );
  return account ?? null;
}

export function requireRole(...roles: Role[]): RequestHandler {
  return async (req, res, next) => {
    const account = await accountFor(req);
    if (!account) { res.status(401).json({ success: false, message: "Please sign in." }); return; }
    if (!roles.includes(account.role)) { res.status(403).json({ success: false, message: "You do not have access to this section." }); return; }
    res.locals.account = account;
    next();
  };
}

async function createSession(account: Account) {
  const token = randomBytes(32).toString("hex");
  await database().query(
    "INSERT INTO account_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 second')",
    [hashToken(token), account.id, sessionAge],
  );
  const { id, name, email, phone, role } = account;
  return { success: true, account: { id, name, email, phone, role }, token, sessionAge };
}

const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 50,
  message: { success: false, message: "Too many sign-in attempts. Try again later." },
});

accountRouter.post("/account/register", authLimit, async (req, res) => {
  const input = z.object({ email, password, phone, name: z.string().trim().min(1).max(100) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ success: false, message: "Enter a name, email, Indian mobile number and password of at least 10 characters." });
  const data = input.data;
  const { rows: [account] } = await database().query<Account>(
    `INSERT INTO accounts (id, name, email, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,'customer')
     ON CONFLICT (email) DO NOTHING RETURNING id,name,email,phone,role`,
    [randomUUID(), data.name, data.email, data.phone, await bcrypt.hash(data.password, 12)],
  );
  if (!account) return res.status(409).json({ success: false, message: "This email already has an account." });
  res.status(201).json(await createSession(account));
});

accountRouter.post("/account/login", authLimit, async (req, res) => {
  const input = z.object({ email, password, staff: z.boolean().optional(), portal: z.literal("all").optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ success: false, message: "Check your email and password." });
  const { rows: [account] } = await database().query<Account & { password_hash: string }>(
    "SELECT * FROM accounts WHERE email = $1", [input.data.email],
  );
  const valid = await bcrypt.compare(input.data.password, account?.password_hash ?? "$2b$12$EbyWWPLqTMzHtgGum7G3yO.qE1F6rHCUYBAO38ZKBexUrw3yTev4m");
  if (!account || !valid) {
    return res.status(401).json({ success: false, message: "Email or password is incorrect for this sign-in." });
  }
  if (!input.data.portal && input.data.staff && account.role === "customer") {
    return res.status(403).json({ success: false, message: "This is a customer account. Sign in from the storefront or use an Admin or Sales Executive account here." });
  }
  if (!input.data.portal && !input.data.staff && account.role !== "customer") {
    return res.status(403).json({ success: false, message: "This is a staff account. Use the staff sign-in page." });
  }
  res.json(await createSession(account));
});

accountRouter.get("/account/session", async (req, res) => {
  res.json({ success: true, account: await accountFor(req) });
});

accountRouter.post("/account/logout", async (req, res) => {
  const token = bearer(req);
  if (token) await database().query("DELETE FROM account_sessions WHERE token_hash = $1", [hashToken(token)]);
  res.json({ success: true });
});
