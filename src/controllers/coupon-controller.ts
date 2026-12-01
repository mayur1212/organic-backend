import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { z } from "zod";
import { couponCode, couponColumns, type Coupon } from "../coupons.js";
import { database } from "../db.js";
import { OrderError } from "../middleware/error-handler.js";

const couponInput = z.object({ code: couponCode, discountPercent: z.number().int().min(1).max(100) });
const couponId = z.uuid();

export const listCoupons: RequestHandler = async (_req, res) => {
  const { rows } = await database().query<Coupon>(
    `SELECT ${couponColumns} FROM coupons ORDER BY discount_percent DESC, code`,
  );
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: rows });
};

async function saveCoupon(body: unknown, id?: string) {
  const result = couponInput.safeParse(body);
  if (!result.success) {
    throw new OrderError(400, "Enter a valid coupon code and a whole discount percentage from 1 to 100.");
  }
  const { code, discountPercent } = result.data;
  const query = id
    ? `UPDATE coupons SET code = $2, discount_percent = $3 WHERE id = $1 RETURNING ${couponColumns}`
    : `INSERT INTO coupons (id, code, discount_percent) VALUES ($1, $2, $3) RETURNING ${couponColumns}`;
  try {
    const { rows: [coupon] } = await database().query<Coupon>(query, [id ?? randomUUID(), code, discountPercent]);
    if (!coupon) throw new OrderError(404, "Coupon no longer exists.");
    return coupon;
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "23505") {
      throw new OrderError(409, "This coupon code is already in use.");
    }
    throw error;
  }
}

export const createCoupon: RequestHandler = async (req, res) => {
  const coupon = await saveCoupon(req.body);
  res.status(201).json({ success: true, data: coupon });
};

export const updateCoupon: RequestHandler = async (req, res) => {
  const id = couponId.safeParse(req.params.id);
  if (!id.success) throw new OrderError(400, "Invalid coupon.");
  const coupon = await saveCoupon(req.body, id.data);
  res.json({ success: true, data: coupon });
};

export const deleteCoupon: RequestHandler = async (req, res) => {
  const id = couponId.safeParse(req.params.id);
  if (!id.success) throw new OrderError(400, "Invalid coupon.");
  const result = await database().query("DELETE FROM coupons WHERE id = $1", [id.data]);
  if (!result.rowCount) throw new OrderError(404, "Coupon no longer exists.");
  res.json({ success: true });
};
