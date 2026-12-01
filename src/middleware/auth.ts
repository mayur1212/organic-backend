import { createHash } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { database } from "../db.js";

export type Role = "customer" | "admin" | "sales";

export type Account = { id: string; name: string; email: string; phone: string; role: Role };

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function bearer(request: Request) {
  return /^Bearer ([a-f0-9]{64})$/.exec(request.get("authorization") ?? "")?.[1];
}

export async function accountFor(request: Request) {
  const token = bearer(request);
  if (!token) return null;
  const { rows: [account] } = await database().query<Account>(
    `SELECT a.id, a.name, a.email, a.phone, a.role FROM account_sessions s
     JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND a.archived_at IS NULL`,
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
