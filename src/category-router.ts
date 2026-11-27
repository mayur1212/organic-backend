import { requireRole } from "./account-router.js";
import { Router, json } from "express";
import { z } from "zod";
import { database } from "./db.js";

const slug = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const webImage = (value: string) =>
  (/^\/(?![\/\\])/.test(value) && !value.includes("\\")) ||
  (/^https?:\/\//i.test(value) && URL.canParse(value));
const image = z.string().max(1_398_200).refine((value) => !value ||
  (value.length <= 2048 && webImage(value)) ||
  /^data:image\/(?:jpeg|png|webp|avif|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
const fields = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  imageUrl: image,
  bannerUrl: image,
  brand: z.string().trim().max(120),
  position: z.number().int().min(0).max(999999),
  showOnHome: z.boolean(),
  active: z.boolean(),
});
const columns = `id, name, image, brand, position, description, active,
  COALESCE(image_url, '/store/tile-' || image || '.jpg') AS "imageUrl",
  banner_url AS "bannerUrl", show_on_home AS "showOnHome", show_in_header AS "showInHeader"`;

export const categoryRouter = Router();

categoryRouter.get("/categories", async (_req, res) => {
  const { rows } = await database().query(
    `SELECT ${columns}, id IN (
       SELECT id FROM categories WHERE active AND show_in_header
       ORDER BY position, id LIMIT (SELECT header_category_limit FROM storefront_settings WHERE id)
     ) AS "headerVisible"
     FROM categories WHERE active ORDER BY position, id`,
  );
  res.json({ success: true, data: rows });
});

categoryRouter.get("/categories/home", async (_req, res) => {
  const { rows } = await database().query(
    `SELECT ${columns} FROM categories WHERE active AND show_on_home ORDER BY position, id`,
  );
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: rows });
});

categoryRouter.use("/admin/categories", requireRole("admin"), json({ limit: "3mb" }));

categoryRouter.get("/admin/categories", async (_req, res) => {
  const db = database();
  const [categories, settings] = await Promise.all([
    db.query(`SELECT ${columns} FROM categories WHERE NOT archived ORDER BY position, id`),
    db.query<{ headerLimit: number | null }>('SELECT header_category_limit AS "headerLimit" FROM storefront_settings WHERE id'),
  ]);
  res.json({ success: true, data: categories.rows, headerLimit: settings.rows[0]?.headerLimit ?? null });
});

const headerSettings = z.object({
  limit: z.number().int().min(0).max(999).nullable(),
  categoryIds: z.array(slug).max(10000),
});

categoryRouter.put("/admin/categories/header-settings", async (req, res) => {
  const result = headerSettings.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ success: false, message: "Check the header link limit and selected categories." });
    return;
  }

  const client = await database().connect();
  try {
    await client.query("BEGIN");
    // Update the singleton first so concurrent settings saves are serialized.
    await client.query("UPDATE storefront_settings SET header_category_limit=$1 WHERE id", [result.data.limit]);
    const { rows } = await client.query<{ id: string; show_in_header: boolean }>(
      `UPDATE categories SET show_in_header = id = ANY($1::text[]) WHERE NOT archived
       RETURNING id, show_in_header`,
      [result.data.categoryIds],
    );
    await client.query("COMMIT");
    const categoryIds = rows.filter((row) => row.show_in_header).map((row) => row.id);
    res.json({ success: true, data: { limit: result.data.limit, categoryIds } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

categoryRouter.post("/admin/categories", async (req, res) => {
  const entry = fields.extend({ id: slug }).safeParse(req.body);
  if (!entry.success) {
    res.status(400).json({ success: false, message: "Check the category fields. The slug must use lowercase letters, numbers and hyphens." });
    return;
  }
  const { id, name, description, imageUrl, bannerUrl, brand, position, showOnHome, active } = entry.data;
  const { rows } = await database().query(
    `INSERT INTO categories (id,name,description,image_url,banner_url,brand,position,show_on_home,active,image)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0) ON CONFLICT (id) DO NOTHING RETURNING ${columns}`,
    [id, name, description, imageUrl, bannerUrl, brand, position, showOnHome, active],
  );
  if (!rows[0]) {
    res.status(409).json({ success: false, message: "This category slug is already in use." });
    return;
  }
  res.status(201).json({ success: true, data: rows[0] });
});

categoryRouter.put("/admin/categories/:id", async (req, res) => {
  const id = slug.safeParse(req.params.id);
  const entry = fields.safeParse(req.body);
  if (!id.success || !entry.success) {
    res.status(400).json({ success: false, message: "Check the category fields and image URLs." });
    return;
  }
  const { name, description, imageUrl, bannerUrl, brand, position, showOnHome, active } = entry.data;
  const { rows } = await database().query(
    `UPDATE categories SET name=$2, description=$3, image_url=$4, banner_url=$5, brand=$6,
      position=$7, show_on_home=$8, active=$9 WHERE id=$1 AND NOT archived RETURNING ${columns}`,
    [id.data, name, description, imageUrl, bannerUrl, brand, position, showOnHome, active],
  );
  if (!rows[0]) {
    res.status(404).json({ success: false, message: "Category no longer exists." });
    return;
  }
  res.json({ success: true, data: rows[0] });
});

categoryRouter.delete("/admin/categories/:id", async (req, res) => {
  const id = slug.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ success: false, message: "Invalid category." });
    return;
  }
  try {
    const result = await database().query("DELETE FROM categories WHERE id=$1 AND NOT archived", [id.data]);
    res.status(result.rowCount ? 200 : 404).json({ success: Boolean(result.rowCount), message: result.rowCount ? undefined : "Category no longer exists." });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "23503") {
      const result = await database().query(
        "UPDATE categories SET archived=true, active=false, show_on_home=false WHERE id=$1 AND NOT archived",
        [id.data],
      );
      if (!result.rowCount) {
        res.status(404).json({ success: false, message: "Category no longer exists." });
        return;
      }
      res.json({ success: true });
      return;
    }
    throw error;
  }
});
