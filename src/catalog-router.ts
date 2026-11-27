import { Router } from "express";
import { z } from "zod";
import { database } from "./db.js";

const slug = z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const integerParam = (max: number) =>
  z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(max));

const productQuery = z.object({
  search: z.string().trim().max(200).optional(),
  category: slug.optional(),
  page: integerParam(2_147_483_647).default(1),
  limit: integerParam(100).default(20),
});

export const productColumns = `p.id, p.name, p.category, p.price::double precision AS price,
  p.mrp::double precision AS mrp, p.size, p.stock, p.image, p.active, COALESCE(p.image_url, '') AS "imageUrl"`;

export const catalogRouter = Router();

catalogRouter.get("/products", async (req, res) => {
  const result = productQuery.safeParse(req.query);
  if (!result.success) {
    res.status(400).json({
      success: false,
      message: "Invalid product filters",
      errors: result.error.flatten().fieldErrors,
    });
    return;
  }

  const { search, category, page, limit } = result.data;
  const { rows: [resultPage] } = await database().query<{ data: unknown[]; total: number }>(
    `WITH matching AS (
       SELECT ${productColumns}, p.position
       FROM products p JOIN categories c ON c.id = p.category
       WHERE p.active AND c.active
         AND ($1::text IS NULL
           OR ($1 = 'offers' AND p.price < p.mrp)
           OR ($1 <> 'offers' AND p.category = $1))
         AND strpos(lower(concat_ws(' ', p.name, c.name, c.brand)), lower($2)) > 0
     ),
     page_rows AS (
       SELECT * FROM matching ORDER BY position, id LIMIT $3 OFFSET $4
     )
     SELECT (SELECT count(*)::integer FROM matching) AS total,
       COALESCE(jsonb_agg(to_jsonb(page_rows) - 'position' ORDER BY position, id), '[]') AS data
     FROM page_rows`,
    [category ?? null, search ?? "", limit, (page - 1) * limit],
  );

  // The aggregate always produces one row, including for pages past the end.
  if (!resultPage) throw new Error("Missing catalog page result");

  const { data, total } = resultPage;
  res.json({
    success: true,
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
});

catalogRouter.get("/products/:id", async (req, res) => {
  const id = slug.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ success: false, message: "Invalid product ID" });
    return;
  }

  const { rows: [product] } = await database().query(
    `SELECT ${productColumns}, p.gallery_images AS "galleryImages" FROM products p JOIN categories c ON c.id = p.category WHERE p.id = $1 AND p.active AND c.active`,
    [id.data],
  );
  if (!product) {
    res.status(404).json({ success: false, message: "Product not found" });
    return;
  }

  res.json({ success: true, data: product });
});
