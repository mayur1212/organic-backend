import type { RequestHandler } from "express";
import type { PoolClient } from "pg";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import { database } from "../db.js";
import { accountFor, bearer, hashToken, type Account } from "../middleware/auth.js";
import { OrderError } from "../middleware/error-handler.js";

const sessionAge = 60 * 60 * 24 * 7;

const email = z.email().max(254).transform((value) => value.toLowerCase());

const phone = z.string().regex(/^[6-9]\d{9}$/);

const password = z.string().min(10).refine((value) => Buffer.byteLength(value) <= 72);

const invalidSignIn = { success: false, message: "Email or password is incorrect for this sign-in." };

type AccountCredentials = Account & { password_hash: string };
type StaffAccount = Account & { role: "admin" | "sales" };
type StaffCredentials = StaffAccount & { password_hash: string };

const staffColumns = "id, name, email, phone, role";
const staffDetails = z.object({
  currentPassword: password,
  name: z.string().trim().min(1).max(100),
  email,
  phone: z.string().trim().max(40),
  role: z.enum(["admin", "sales"]),
});
const existingStaff = z.object({
  accountId: z.uuid().transform((id) => id.toLowerCase()),
  currentPassword: password,
});
const staffChange = z.discriminatedUnion("operation", [
  staffDetails.extend({ operation: z.literal("create"), newPassword: password }),
  staffDetails.extend({ operation: z.literal("update"), accountId: existingStaff.shape.accountId }),
  existingStaff.extend({ operation: z.literal("delete") }),
  existingStaff.extend({ operation: z.literal("password"), newPassword: password }),
]);
type StaffChange = z.infer<typeof staffChange>;

async function createSession(account: AccountCredentials) {
  const token = randomBytes(32).toString("hex");
  // Staff access changes lock this row until they have revoked the account's old sessions.
  const { rowCount } = await database().query(
    `INSERT INTO account_sessions (token_hash, account_id, expires_at)
     SELECT $1, id, now() + $3 * interval '1 second' FROM accounts
     WHERE id = $2 AND password_hash = $4 AND email = $5 AND role = $6 AND archived_at IS NULL FOR SHARE`,
    [hashToken(token), account.id, sessionAge, account.password_hash, account.email, account.role],
  );
  if (!rowCount) return null;
  const { id, name, email, phone, role } = account;
  return { success: true, account: { id, name, email, phone, role }, token, sessionAge };
}

export const register: RequestHandler = async (req, res) => {
  const input = z.object({ email, password, phone, name: z.string().trim().min(1).max(100) }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ success: false, message: "Enter a name, email, Indian mobile number and password of at least 10 characters." });
  const data = input.data;
  const { rows: [account] } = await database().query<AccountCredentials>(
    `INSERT INTO accounts (id, name, email, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,'customer')
     ON CONFLICT (email) DO NOTHING RETURNING id,name,email,phone,role,password_hash`,
    [randomUUID(), data.name, data.email, data.phone, await bcrypt.hash(data.password, 12)],
  );
  if (!account) return res.status(409).json({ success: false, message: "This email already has an account." });
  const session = await createSession(account);
  if (!session) return res.status(409).json({ success: false, message: "Account created. Please sign in." });
  res.status(201).json(session);
};

export const login: RequestHandler = async (req, res) => {
  const input = z.object({ email, password, staff: z.boolean().optional(), portal: z.literal("all").optional() }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ success: false, message: "Check your email and password." });
  const { rows: [account] } = await database().query<AccountCredentials>(
    "SELECT id, name, email, phone, role, password_hash FROM accounts WHERE email = $1 AND archived_at IS NULL", [input.data.email],
  );
  const valid = await bcrypt.compare(input.data.password, account?.password_hash ?? "$2b$12$EbyWWPLqTMzHtgGum7G3yO.qE1F6rHCUYBAO38ZKBexUrw3yTev4m");
  if (!account || !valid) {
    return res.status(401).json(invalidSignIn);
  }
  if (!input.data.portal && input.data.staff && account.role === "customer") {
    return res.status(403).json({ success: false, message: "This is a customer account. Sign in from the storefront or use an Admin or Sales Executive account here." });
  }
  if (!input.data.portal && !input.data.staff && account.role !== "customer") {
    return res.status(403).json({ success: false, message: "This is a staff account. Use the staff sign-in page." });
  }
  const session = await createSession(account);
  if (!session) return res.status(401).json(invalidSignIn);
  res.json(session);
};

export const listStaffAccounts: RequestHandler = async (_req, res) => {
  const { rows } = await database().query<StaffAccount>(
    `SELECT ${staffColumns} FROM accounts
     WHERE archived_at IS NULL AND role IN ('admin', 'sales') ORDER BY role, lower(name), email`,
  );
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: rows });
};

async function revokeSessions(client: PoolClient, accountId: string) {
  await client.query("DELETE FROM account_sessions WHERE account_id = $1", [accountId]);
}

async function applyStaffChange(client: PoolClient, input: StaffChange, adminId: string, target?: StaffCredentials) {
  if (input.operation === "create") {
    const { rows: [account] } = await client.query<StaffAccount>(
      `INSERT INTO accounts (id, name, email, phone, role, password_hash)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${staffColumns}`,
      [randomUUID(), input.name, input.email, input.phone, input.role, await bcrypt.hash(input.newPassword, 12)],
    );
    return { data: account };
  }
  if (!target) throw new OrderError(404, "This staff account is no longer available.");

  const isOwnAccount = target.id === adminId;
  if (input.operation === "delete") {
    if (isOwnAccount) throw new OrderError(400, "Choose another staff account to remove.");
    const disabledHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
    await client.query("UPDATE accounts SET archived_at = now(), password_hash = $2 WHERE id = $1", [target.id, disabledHash]);
    await revokeSessions(client, target.id);
    return { deleted: target.id };
  }

  if (input.operation === "password") {
    if (await bcrypt.compare(input.newPassword, target.password_hash)) {
      throw new OrderError(400, "Choose a password different from the account's current password.");
    }
    await client.query("UPDATE accounts SET password_hash = $2 WHERE id = $1", [target.id, await bcrypt.hash(input.newPassword, 12)]);
    await revokeSessions(client, target.id);
    return { signInRequired: isOwnAccount };
  }

  if (isOwnAccount && input.role !== "admin") throw new OrderError(400, "Keep the Admin role on your own account.");
  const { rows: [account] } = await client.query<StaffAccount>(
    `UPDATE accounts SET name = $2, email = $3, phone = $4, role = $5 WHERE id = $1 RETURNING ${staffColumns}`,
    [target.id, input.name, input.email, input.phone, input.role],
  );
  const accessChanged = target.role !== input.role || target.email !== input.email;
  if (accessChanged) await revokeSessions(client, target.id);
  return { data: account, signInRequired: isOwnAccount && accessChanged };
}

async function transactStaffChange(adminId: string, input: StaffChange) {
  const targetId = input.operation === "create" ? null : input.accountId;
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<StaffCredentials>(
      `SELECT ${staffColumns}, password_hash FROM accounts
       WHERE id IN ($1, $2) AND archived_at IS NULL AND role IN ('admin', 'sales')
       ORDER BY id FOR UPDATE`,
      [adminId, targetId],
    );
    const admin = rows.find(({ id, role }) => id === adminId && role === "admin");
    if (!admin) throw new OrderError(403, "An active Admin account is required.");
    if (!await bcrypt.compare(input.currentPassword, admin.password_hash)) {
      throw new OrderError(403, "Current Admin password is incorrect.");
    }
    const result = await applyStaffChange(client, input, admin.id, rows.find(({ id }) => id === targetId));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    if (typeof error === "object" && error && "code" in error && error.code === "23505") {
      throw new OrderError(409, "This email is already assigned to an account.");
    }
    throw error;
  } finally {
    client.release();
  }
}

export function manageStaffAccount(operation: StaffChange["operation"]): RequestHandler {
  return async (req, res) => {
    const input = staffChange.safeParse({ ...req.body, operation });
    if (!input.success) {
      throw new OrderError(400, "Check the staff details and passwords. Passwords must be at least 10 characters and at most 72 bytes.");
    }
    const { id: adminId } = res.locals.account as Account;
    const result = await transactStaffChange(adminId, input.data);
    res.set("Cache-Control", "no-store");
    res.status(operation === "create" ? 201 : 200).json({ success: true, ...result });
  };
}

export const getSession: RequestHandler = async (req, res) => {
  res.json({ success: true, account: await accountFor(req) });
};

export const logout: RequestHandler = async (req, res) => {
  const token = bearer(req);
  if (token) await database().query("DELETE FROM account_sessions WHERE token_hash = $1", [hashToken(token)]);
  res.json({ success: true });
};
