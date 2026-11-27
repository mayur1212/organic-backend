import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { RequestHandler, Response } from "express";
import { z } from "zod";
import { database } from "../db.js";

const webPath = (value: string) =>
  (/^\/(?![\/\\])/.test(value) && !value.includes("\\")) ||
  (/^https?:\/\//i.test(value) && URL.canParse(value));

const image = z.string().max(2_797_000).refine((value) => !value ||
  (value.length <= 2048 && webPath(value)) ||
  /^data:image\/(?:jpeg|png|webp|avif|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value));

const color = z.string().regex(/^#[a-f0-9]{6}$/i);

const entrySchema = z.object({
  section: z.enum(["announcement", "main", "side"]),
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(200),
  description: z.string().trim().max(1000),
  desktopImage: image,
  mobileImage: image,
  buttonText: z.string().trim().max(100),
  redirectUrl: z.string().max(2048).refine((value) => !value || webPath(value)),
  backgroundColor: color,
  textColor: color,
  displayOrder: z.number().int().min(0).max(999_999),
  active: z.boolean(),
}).refine((value) => !value.buttonText || Boolean(value.redirectUrl))
  .refine((value) => value.section !== "announcement" ||
    !(value.subtitle || value.description || value.desktopImage || value.mobileImage));

const idSchema = z.uuid();

async function sendWebsiteEntries(res: Response, rows: { entry: unknown }[]) {
  // Banners can include embedded images, so send the JSON incrementally.
  function* chunks() {
    yield '{"success":true,"data":[';
    for (const [index, { entry }] of rows.entries()) {
      if (index) yield ",";
      yield JSON.stringify(entry);
    }
    yield "]}";
  }

  res.type("json");
  await pipeline(Readable.from(chunks()), res);
}

export const getLogo: RequestHandler = async (_req, res) => {
  const { rows } = await database().query<{ image: string }>("SELECT image FROM website_logo WHERE singleton");
  res.json({ success: true, data: rows[0]?.image ?? null });
};

export const saveLogo: RequestHandler = async (req, res) => {
  const logo = image.safeParse(req.body?.image);
  if (!logo.success || !logo.data) {
    res.status(400).json({ success: false, message: "Add a valid logo image or image URL." });
    return;
  }
  await database().query(
    `INSERT INTO website_logo (singleton, image) VALUES (TRUE, $1)
     ON CONFLICT (singleton) DO UPDATE SET image = EXCLUDED.image`,
    [logo.data],
  );
  res.json({ success: true, data: logo.data });
};

export const deleteLogo: RequestHandler = async (_req, res) => {
  await database().query("DELETE FROM website_logo WHERE singleton");
  res.json({ success: true, data: null });
};

export const listWebsiteContent: RequestHandler = async (_req, res) => {
  const { rows } = await database().query(
    `SELECT content || jsonb_build_object('id', id) AS entry
     FROM website_content WHERE content->'active' = 'true'::jsonb
     ORDER BY (content->>'displayOrder')::int, id`,
  );
  await sendWebsiteEntries(res, rows);
};

export const listAdminWebsiteContent: RequestHandler = async (_req, res) => {
  const { rows } = await database().query(
    `SELECT content || jsonb_build_object('id', id) AS entry
     FROM website_content ORDER BY (content->>'displayOrder')::int, id`,
  );
  await sendWebsiteEntries(res, rows);
};

export const createWebsiteEntry: RequestHandler = async (req, res) => {
  const entry = entrySchema.safeParse(req.body);
  if (!entry.success) {
    res.status(400).json({ success: false, message: "Check the entry fields and image sizes." });
    return;
  }
  await database().query("INSERT INTO website_content (content) VALUES ($1::jsonb)", [JSON.stringify(entry.data)]);
  res.status(201).json({ success: true });
};

export const updateWebsiteEntry: RequestHandler = async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  const entry = entrySchema.safeParse(req.body);
  if (!id.success || !entry.success) {
    res.status(400).json({ success: false, message: "Check the entry fields and image sizes." });
    return;
  }
  const result = await database().query("UPDATE website_content SET content = $1::jsonb WHERE id = $2", [JSON.stringify(entry.data), id.data]);
  res.status(result.rowCount ? 200 : 404).json({ success: Boolean(result.rowCount), message: result.rowCount ? undefined : "Entry no longer exists." });
};

export const deleteWebsiteEntry: RequestHandler = async (req, res) => {
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ success: false, message: "Invalid entry." });
    return;
  }
  const result = await database().query("DELETE FROM website_content WHERE id = $1", [id.data]);
  res.status(result.rowCount ? 200 : 404).json({ success: Boolean(result.rowCount), message: result.rowCount ? undefined : "Entry no longer exists." });
};
