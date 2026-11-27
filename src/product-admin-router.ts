import { requireRole } from "./account-router.js";
import { randomUUID } from "node:crypto";
import { Router, json } from "express";
import { z } from "zod";
import { database } from "./db.js";
import { productColumns } from "./catalog-router.js";

const slug = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const money = z.number().min(0).max(9_999_999_999.99);
const image = z.string().max(1_398_200).refine((value) => !value ||
  (value.length <= 2048 && ((/^\/(?![\/\\])/.test(value) && !value.includes("\\")) ||
  (/^https?:\/\//i.test(value) && URL.canParse(value)))) ||
  /^data:image\/(?:jpeg|png|webp|avif|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value));
const fields = z.object({
  name: z.string().trim().min(1).max(160), category: slug,
  size: z.string().trim().min(1).max(100), price: money, mrp: money,
  stock: z.number().int().min(0).max(2_147_483_647),
  expectedStock: z.number().int().min(0).max(2_147_483_647).optional(),
  position: z.number().int().min(0).max(999999), imageUrl: image,
  galleryImages: z.array(image.min(1)).max(11).optional(),
  active: z.boolean(), popular: z.boolean(),
}).refine((value) => value.price <= value.mrp);

export const productAdminRouter = Router();

productAdminRouter.get("/products/popular", async (_req, res) => {
  const { rows } = await database().query(
    `SELECT ${productColumns} FROM products p JOIN categories c ON c.id=p.category
     WHERE p.active AND p.popular AND c.active ORDER BY p.position, p.id`,
  );
  res.set("Cache-Control", "no-store");
  res.json({ success: true, data: rows });
});

productAdminRouter.use("/admin/products", requireRole("admin"), json({ limit: "17mb" }));

productAdminRouter.get("/admin/products", async (_req, res) => {
  const { rows } = await database().query(
    `SELECT ${productColumns}, p.gallery_images AS "galleryImages", p.popular, p.position FROM products p WHERE NOT p.archived ORDER BY p.position, p.id`,
  );
  res.json({ success: true, data: rows });
});

productAdminRouter.post("/admin/products", async (req, res) => {
  const result = fields.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ success: false, message: "Check the product fields. Price must be at or below MRP." });
    return;
  }
  const { name, category, size, price, mrp, stock, position, imageUrl, active, popular, galleryImages } = result.data;
  const id = randomUUID();
  const { rows } = await database().query(
    `INSERT INTO products AS p (id,name,category,size,price,mrp,stock,position,image,image_url,active,popular,gallery_images)
     SELECT $1,$2,c.id,$4,$5,$6,$7,$8,c.image,NULLIF($9,''),$10,$11,COALESCE($12::text[], '{}') FROM categories c
     WHERE c.id=$3 AND c.active AND c.id <> 'offers'
     RETURNING ${productColumns}, p.gallery_images AS "galleryImages", p.popular, p.position`,
    [id,name,category,size,price,mrp,stock,position,imageUrl,active,popular,galleryImages],
  );
  if (!rows[0]) {
    res.status(400).json({ success: false, message: "Choose an active product category." });
    return;
  }
  res.status(201).json({ success: true, data: rows[0] });
});

productAdminRouter.put("/admin/products/:id", async (req, res) => {
  const id = slug.safeParse(req.params.id);
  const result = fields.safeParse(req.body);
  if (!id.success || !result.success) {
    res.status(400).json({ success: false, message: "Check the product fields. Price must be at or below MRP." });
    return;
  }
  const { name, category, size, price, mrp, stock, position, imageUrl, active, popular, galleryImages, expectedStock } = result.data;
  const { rows } = await database().query(
    `UPDATE products p SET name=$2,category=c.id,size=$4,price=$5,mrp=$6,stock=CASE WHEN $13::int IS NULL THEN p.stock ELSE $7 END,position=$8,
     image=CASE WHEN p.category=c.id THEN p.image ELSE c.image END, image_url=NULLIF($9,''),active=$10,popular=$11,gallery_images=COALESCE($12::text[], p.gallery_images)
     FROM categories c WHERE p.id=$1 AND NOT p.archived AND c.id=$3 AND c.active AND c.id <> 'offers' AND ($13::int IS NULL OR p.stock=$13)
     RETURNING ${productColumns}, p.gallery_images AS "galleryImages", p.popular, p.position`,
    [id.data,name,category,size,price,mrp,stock,position,imageUrl,active,popular,galleryImages,expectedStock ?? null],
  );
  if (!rows[0]) {
    res.status(409).json({ success: false, message: "The product, category or stock changed. Reload inventory before saving again." });
    return;
  }
  res.json({ success: true, data: rows[0] });
});

productAdminRouter.delete("/admin/products/:id", async (req, res) => {
  const id = slug.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ success: false, message: "Invalid product ID." });
    return;
  }
  const result = await database().query("UPDATE products SET archived=true,active=false WHERE id=$1 AND NOT archived", [id.data]);
  res.status(result.rowCount ? 200 : 404).json({ success: Boolean(result.rowCount), message: result.rowCount ? undefined : "Product no longer exists." });
});
