import type { RequestHandler } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import { database } from "../db.js";
import { accountFor, bearer, hashToken, type Account } from "../middleware/auth.js";

const sessionAge = 60 * 60 * 24 * 7;

const email = z.email().max(254).transform((value) => value.toLowerCase());

const phone = z.string().regex(/^[6-9]\d{9}$/);

const password = z.string().min(10).refine((value) => Buffer.byteLength(value) <= 72);

async function createSession(account: Account) {
  const token = randomBytes(32).toString("hex");
  await database().query(
    "INSERT INTO account_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + $3 * interval '1 second')",
    [hashToken(token), account.id, sessionAge],
  );
  const { id, name, email, phone, role } = account;
  return { success: true, account: { id, name, email, phone, role }, token, sessionAge };
}

export const register: RequestHandler = async (req, res) => {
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
};

export const login: RequestHandler = async (req, res) => {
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
};

export const getSession: RequestHandler = async (req, res) => {
  res.json({ success: true, account: await accountFor(req) });
};

export const logout: RequestHandler = async (req, res) => {
  const token = bearer(req);
  if (token) await database().query("DELETE FROM account_sessions WHERE token_hash = $1", [hashToken(token)]);
  res.json({ success: true });
};
