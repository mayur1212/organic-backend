import type { RequestHandler } from "express";
import { z } from "zod";
import { database } from "../db.js";
import { OrderError } from "../middleware/error-handler.js";
import { productColumns } from "./catalog-controller.js";

const sectionIds = ["popular-picks", "top-deals"] as const;
const sectionId = z.enum(sectionIds);
const automaticDealLimit = 12;
const productId = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const sectionInput = z.object({
  mode: z.enum(["automatic", "manual"]),
  revision: z.number().int().min(0).max(2_147_483_646),
  productIds: z.array(productId).refine((ids) => new Set(ids).size === ids.length),
});

export const listHomepageProducts: RequestHandler = async (_req, res) => {
  try {
    const db = database();
    const sections = await Promise.all(sectionIds.map(async (id) => {
      const { rows } = await db.query(
        `SELECT ${productColumns}
         FROM homepage_product_sections h CROSS JOIN products p
         JOIN categories c ON c.id = p.category
         LEFT JOIN homepage_section_products placement ON placement.section_id = h.id AND placement.product_id = p.id
         WHERE h.id = $1 AND p.active AND c.active AND NOT p.archived
           AND ($1 <> 'top-deals' OR (p.stock > 0 AND p.price < p.mrp))
           AND ((h.mode = 'manual' AND placement.product_id IS NOT NULL)
             OR (h.mode = 'automatic' AND ($1 <> 'popular-picks' OR p.popular)))
         ORDER BY CASE WHEN h.mode = 'manual' THEN placement.position ELSE p.position END, p.id
         LIMIT (SELECT CASE WHEN id = 'top-deals' AND mode = 'automatic' THEN $2::int END
                FROM homepage_product_sections WHERE id = $1)`,
        [id, automaticDealLimit],
      );
      return [id, rows];
    }));
    res.set("Cache-Control", "no-store");
    res.json({ success: true, data: Object.fromEntries(sections) });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "42P01") {
      res.status(404).json({ success: false, message: "Homepage product settings have not been set up." });
      return;
    }
    throw error;
  }
};

export const listHomepageProductSettings: RequestHandler = async (_req, res) => {
  const { rows: [editor] } = await database().query(
    `WITH sections AS (
       SELECT h.id, h.mode, h.revision,
         COALESCE(array_agg(placement.product_id ORDER BY placement.position)
           FILTER (WHERE p.id IS NOT NULL), ARRAY[]::text[]) AS "productIds"
       FROM homepage_product_sections h
       LEFT JOIN homepage_section_products placement ON placement.section_id = h.id
       LEFT JOIN products p ON p.id = placement.product_id AND NOT p.archived
       GROUP BY h.id
     ), catalog AS (
       SELECT p.id, p.name, p.size, c.name AS category, p.price::double precision AS price,
         p.mrp::double precision AS mrp, p.stock, p.active AND c.active AS published, p.popular, p.position
       FROM products p JOIN categories c ON c.id = p.category WHERE NOT p.archived
     )
     SELECT
       (SELECT jsonb_object_agg(id, to_jsonb(sections) - 'id') FROM sections) AS sections,
       (SELECT COALESCE(jsonb_agg(to_jsonb(catalog) - ARRAY['position', 'popular'] ORDER BY position, id), '[]')
          FROM catalog) AS products,
       jsonb_build_object(
         'popular-picks', ARRAY(SELECT id FROM catalog WHERE published AND popular ORDER BY position, id),
         'top-deals', ARRAY(SELECT id FROM catalog WHERE published AND stock > 0 AND price < mrp ORDER BY position, id LIMIT $1)
       ) AS "automaticIds",
       EXISTS(SELECT 1 FROM categories WHERE id = 'offers' AND active) AS "dealsCategoryActive"`,
    [automaticDealLimit],
  );
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: editor });
};

export const saveHomepageProductSection: RequestHandler = async (req, res) => {
  const section = sectionId.safeParse(req.params.section);
  const input = sectionInput.safeParse(req.body);
  if (!section.success || !input.success) {
    throw new OrderError(400, "Choose a valid homepage section and list each product once.");
  }

  const { mode, revision, productIds } = input.data;
  const client = await database().connect();
  try {
    await client.query("BEGIN");
    const { rows: [updated] } = await client.query<{ revision: number }>(
      `UPDATE homepage_product_sections SET mode = $2, revision = revision + 1
       WHERE id = $1 AND revision = $3 RETURNING revision`,
      [section.data, mode, revision],
    );
    if (!updated) throw new OrderError(409, "This section has changed. Reload its saved settings before saving again.");

    await client.query("DELETE FROM homepage_section_products WHERE section_id = $1", [section.data]);
    const placed = await client.query(
      `INSERT INTO homepage_section_products (section_id, product_id, position)
       SELECT $1, p.id, choice.position::int
       FROM unnest($2::text[]) WITH ORDINALITY AS choice(id, position)
       JOIN products p ON p.id = choice.id AND NOT p.archived`,
      [section.data, productIds],
    );
    if (placed.rowCount !== productIds.length) {
      throw new OrderError(409, "A selected product has been removed. Reload the catalog before saving again.");
    }
    await client.query("COMMIT");
    res.json({ success: true, data: { mode, revision: updated.revision, productIds } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};
