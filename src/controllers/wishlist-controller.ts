import type { RequestHandler } from "express";
import { z } from "zod";
import { database } from "../db.js";
import type { Account } from "../middleware/auth.js";
import { OrderError } from "../middleware/error-handler.js";
import { productColumns } from "./catalog-controller.js";

const productId = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const wishlistChange = z.object({
  accountId: z.uuid(),
  productIds: z.array(productId).min(1),
  saved: z.boolean(),
});

async function readWishlist(accountId: string) {
  const { rows: products } = await database().query(
    `SELECT ${productColumns}
     FROM wishlist_items w
     JOIN products p ON p.id = w.product_id
     JOIN categories c ON c.id = p.category
     WHERE w.account_id = $1 AND p.active AND NOT p.archived AND c.active
     ORDER BY w.created_at DESC, p.id`,
    [accountId],
  );
  return { success: true, accountId, products };
}

export const getWishlist: RequestHandler = async (_req, res) => {
  const { id } = res.locals.account as Account;
  res.json(await readWishlist(id));
};

export const updateWishlist: RequestHandler = async (req, res) => {
  const change = wishlistChange.safeParse(req.body);
  if (!change.success) throw new OrderError(400, "Choose valid products to update your wishlist.");

  const { id } = res.locals.account as Account;
  const { accountId, productIds, saved } = change.data;
  if (accountId !== id) throw new OrderError(409, "Your sign-in changed. Reload the page to use your wishlist.");

  if (saved) {
    await database().query(
      `INSERT INTO wishlist_items (account_id, product_id)
       SELECT $1, p.id
       FROM products p JOIN categories c ON c.id = p.category
       WHERE p.id = ANY($2::text[]) AND p.active AND NOT p.archived AND c.active
       ORDER BY p.id
       ON CONFLICT (account_id, product_id) DO NOTHING`,
      [id, productIds],
    );
  } else {
    await database().query(
      "DELETE FROM wishlist_items WHERE account_id = $1 AND product_id = ANY($2::text[])",
      [id, productIds],
    );
  }

  res.json(await readWishlist(id));
};
