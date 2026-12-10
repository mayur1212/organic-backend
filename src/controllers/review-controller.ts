import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { z } from "zod";
import { database } from "../db.js";
import { accountFor } from "../middleware/auth.js";
import { OrderError } from "../middleware/error-handler.js";

const productIdSchema = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const reviewIdSchema = z.object({ reviewId: z.uuid() });
const moderationStatuses = {
  approve: "approved",
  reject: "rejected",
  hide: "hidden",
  report: "reported",
} as const;
const newest = '"createdAt" DESC, id DESC';
const reviewOrder = {
  relevant: `featured DESC, "verifiedPurchase" DESC, "helpfulCount" DESC, ${newest}`,
  recent: newest,
  highest: `rating DESC, ${newest}`,
  lowest: `rating ASC, ${newest}`,
  helpful: `"helpfulCount" DESC, ${newest}`,
  verified: `"verifiedPurchase" DESC, ${newest}`,
};
const pageParam = z.string().regex(/^[1-9][0-9]*$/).transform(Number)
  .pipe(z.number().int().max(2_147_483_647)).default(1);
const publicQuery = z.object({
  sort: z.enum(Object.keys(reviewOrder) as (keyof typeof reviewOrder)[]).default("relevant"),
  page: pageParam,
});
const adminQuery = z.object({
  product: productIdSchema.optional(),
  status: z.enum(["pending", "approved", "rejected", "hidden", "reported"]).optional(),
  page: pageParam,
});
const reviewInput = z.object({
  rating: z.number().int().min(1).max(5),
  body: z.string().trim().min(1).max(1000).refine((body) => !body.includes("\u0000")),
});
const helpfulInput = reviewIdSchema.extend({ helpful: z.boolean() });
const moderationInput = reviewIdSchema.extend({
  action: z.enum(["approve", "reject", "hide", "report", "pin", "unpin"]),
});

const publishedProducts = `
  SELECT p.id FROM products p JOIN categories c ON c.id = p.category
  WHERE p.id = $1 AND p.active AND c.active AND NOT p.archived
`;

export const listProductReviews: RequestHandler = async (req, res) => {
  const product = productIdSchema.safeParse(req.params.productId);
  const query = publicQuery.safeParse(req.query);
  if (!product.success || !query.success) throw new OrderError(400, "Invalid product review filters.");

  const account = await accountFor(req);
  const viewerId = account?.role === "customer" ? account.id : null;
  const { sort, page } = query.data;
  const limit = 6;
  const { rows: [data] } = await database().query(
    `WITH product AS (${publishedProducts}),
     approved AS (
       SELECT r.* FROM product_reviews r JOIN product p ON p.id = r.product_id WHERE r.status = 'approved'
     ), scored AS (
       SELECT r.id, r.rating, r.body, r.featured, r.created_at AS "createdAt", r.verified_purchase AS "verifiedPurchase",
         split_part(a.name, ' ', 1) AS "reviewerName", COALESCE(r.account_id = $2, false) AS mine,
         votes.total AS "helpfulCount", votes.selected AS "viewerHelpful"
       FROM approved r JOIN accounts a ON a.id = r.account_id
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS total, COALESCE(bool_or(v.account_id = $2), false) AS selected
         FROM product_review_helpful_votes v WHERE v.review_id = r.id
       ) votes
     ), page_rows AS (
       SELECT scored.*, row_number() OVER (ORDER BY ${reviewOrder[sort]}) AS position
       FROM scored ORDER BY position LIMIT $3 OFFSET $4
     )
     SELECT
       (SELECT jsonb_build_object(
          'total', count(*)::int, 'average', COALESCE(round(avg(rating), 1), 0),
          'ratings', ARRAY[count(*) FILTER (WHERE rating = 1), count(*) FILTER (WHERE rating = 2),
            count(*) FILTER (WHERE rating = 3), count(*) FILTER (WHERE rating = 4), count(*) FILTER (WHERE rating = 5)]
        ) FROM approved) AS summary,
       (SELECT COALESCE(jsonb_agg(to_jsonb(page_rows) - 'position' ORDER BY position), '[]') FROM page_rows) AS reviews,
       (SELECT status FROM product_reviews WHERE product_id = p.id AND account_id = $2) AS "viewerReviewStatus"
     FROM product p`,
    [product.data, viewerId, limit, (page - 1) * limit],
  );
  if (!data) throw new OrderError(404, "Product not found.");
  res.set("Cache-Control", "no-store").json({ success: true, data: { ...data, pageSize: limit } });
};

export const submitProductReview: RequestHandler = async (req, res) => {
  const product = productIdSchema.safeParse(req.params.productId);
  const input = reviewInput.safeParse(req.body);
  if (!product.success || !input.success) {
    throw new OrderError(400, "Choose a rating from 1 to 5 and enter a review of up to 1,000 characters.");
  }

  const { rating, body } = input.data;
  const { rows: [result] } = await database().query<{ status: string | null }>(
    `WITH product AS (${publishedProducts}),
     inserted AS (
       INSERT INTO product_reviews (id, product_id, account_id, rating, body, verified_purchase)
       SELECT $2, p.id, $3, $4, $5, EXISTS (
         SELECT 1 FROM store_orders o WHERE o.customer_id = $3 AND o.status = 'Delivered'
           AND o.items @> jsonb_build_array(jsonb_build_object('id', p.id))
       ) FROM product p
       ON CONFLICT (product_id, account_id) DO NOTHING
       RETURNING status
     )
     SELECT (SELECT status FROM inserted) AS status FROM product`,
    [product.data, randomUUID(), res.locals.account.id, rating, body],
  );
  if (!result) throw new OrderError(404, "Product not found.");
  if (!result.status) throw new OrderError(409, "You have already reviewed this product.");
  res.status(201).json({ success: true });
};

export const setReviewHelpful: RequestHandler = async (req, res) => {
  const product = productIdSchema.safeParse(req.params.productId);
  const input = helpfulInput.safeParse(req.body);
  if (!product.success || !input.success) throw new OrderError(400, "Invalid helpful vote.");

  const { reviewId, helpful } = input.data;
  const change = helpful
    ? `INSERT INTO product_review_helpful_votes (review_id, account_id)
       SELECT id, $3 FROM eligible ON CONFLICT DO NOTHING`
    : `DELETE FROM product_review_helpful_votes v USING eligible
       WHERE v.review_id = eligible.id AND v.account_id = $3`;
  const { rowCount } = await database().query(
    `WITH product AS (${publishedProducts}),
     eligible AS (
       SELECT r.id FROM product_reviews r JOIN product p ON p.id = r.product_id
       WHERE r.id = $2 AND r.status = 'approved' AND r.account_id <> $3
       FOR UPDATE OF r
     ), changed AS (${change} RETURNING review_id)
     SELECT id FROM eligible`,
    [product.data, reviewId, res.locals.account.id],
  );
  if (!rowCount) throw new OrderError(404, "This review is unavailable for voting.");
  res.json({ success: true });
};

export const listAdminReviews: RequestHandler = async (req, res) => {
  const query = adminQuery.safeParse(req.query);
  if (!query.success) throw new OrderError(400, "Invalid review filters.");

  const { product, status, page } = query.data;
  const limit = 12;
  const { rows: [data] } = await database().query(
    `WITH matching_product AS (
       SELECT r.* FROM product_reviews r WHERE ($1::text IS NULL OR r.product_id = $1)
     ), matching_status AS (
       SELECT * FROM matching_product WHERE ($2::text IS NULL OR status = $2)
     ), page_rows AS (
       SELECT r.id, r.status, r.rating, r.body, r.featured, r.created_at AS "createdAt",
         r.verified_purchase AS "verifiedPurchase", p.id AS "productId", p.name AS "productName",
         a.name AS "reviewerName"
       FROM matching_status r
       JOIN products p ON p.id = r.product_id
       JOIN accounts a ON a.id = r.account_id
       ORDER BY r.created_at DESC, r.id DESC LIMIT $3 OFFSET $4
     )
     SELECT
       (SELECT jsonb_build_object(
          'total', count(*)::int, 'pending', count(*) FILTER (WHERE status = 'pending'),
          'approved', count(*) FILTER (WHERE status = 'approved'), 'rejected', count(*) FILTER (WHERE status = 'rejected')
        ) FROM matching_product) AS counts,
       (SELECT count(*)::int FROM matching_status) AS total,
       (SELECT COALESCE(jsonb_agg(page_rows ORDER BY "createdAt" DESC, id DESC), '[]') FROM page_rows) AS reviews,
       (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name, p.id), '[]')
        FROM products p WHERE EXISTS (SELECT 1 FROM product_reviews r WHERE r.product_id = p.id)) AS products`,
    [product ?? null, status ?? null, limit, (page - 1) * limit],
  );
  res.set("Cache-Control", "no-store").json({ success: true, data: { ...data, pageSize: limit } });
};

async function featureReview(reviewId: string) {
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const { rows: [product] } = await client.query<{ id: string }>(
      `SELECT p.id FROM products p JOIN product_reviews r ON r.product_id = p.id
       WHERE r.id = $1 FOR NO KEY UPDATE OF p`,
      [reviewId],
    );
    if (!product) throw new OrderError(404, "Review not found.");
    const approved = await client.query(
      "SELECT id FROM product_reviews WHERE id = $1 AND status = 'approved' FOR UPDATE",
      [reviewId],
    );
    if (!approved.rowCount) throw new OrderError(409, "Approve this review before pinning it.");
    await client.query("UPDATE product_reviews SET featured = false WHERE product_id = $1 AND featured AND id <> $2",
      [product.id, reviewId]);
    await client.query("UPDATE product_reviews SET featured = true WHERE id = $1", [reviewId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export const moderateReview: RequestHandler = async (req, res) => {
  const input = moderationInput.safeParse(req.body);
  if (!input.success) throw new OrderError(400, "Choose a valid review action.");

  const { reviewId, action } = input.data;
  if (action === "pin") {
    await featureReview(reviewId);
  } else {
    const updated = action === "unpin"
      ? await database().query("UPDATE product_reviews SET featured = false WHERE id = $1", [reviewId])
      : await database().query(
        "UPDATE product_reviews SET status = $2, featured = featured AND $2 = 'approved' WHERE id = $1",
        [reviewId, moderationStatuses[action]],
      );
    if (!updated.rowCount) throw new OrderError(404, "Review not found.");
  }
  res.json({ success: true });
};

export const deleteReview: RequestHandler = async (req, res) => {
  const input = reviewIdSchema.safeParse(req.body);
  if (!input.success) throw new OrderError(400, "Invalid review.");
  await database().query("DELETE FROM product_reviews WHERE id = $1", [input.data.reviewId]);
  res.json({ success: true });
};
