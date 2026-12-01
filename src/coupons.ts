import type { PoolClient } from "pg";
import { z } from "zod";
import { OrderError } from "./middleware/error-handler.js";

export const couponCode = z.string().trim().regex(/^[A-Za-z0-9_-]{1,32}$/).transform((code) => code.toUpperCase());

export type Coupon = { id: string; code: string; discountPercent: number };

export const couponColumns = 'id, code, discount_percent AS "discountPercent"';

export async function discountForCoupon(client: PoolClient, code: string, subtotal: number) {
  const { rows: [coupon] } = await client.query<Coupon>(
    `SELECT ${couponColumns} FROM coupons WHERE code = $1 FOR SHARE`, [code],
  );
  if (!coupon) throw new OrderError(409, "This coupon is no longer available. Choose another offer or remove it.");

  // Preserve the original whole-rupee rounding for the existing FRESH10 offer.
  if (coupon.code === "FRESH10" && coupon.discountPercent === 10) return Math.round(subtotal / 1000) * 100;
  return Math.round(subtotal * coupon.discountPercent / 100);
}
