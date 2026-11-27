import { randomUUID } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { database } from "./db.js";
import { requireRole } from "./account-router.js";

export const leadRouter = Router();

leadRouter.post("/enquiries", rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30,
  message: { success: false, message: "Too many enquiries. Try again later." },
}), async (req, res) => {
  const input = z.object({
    name: z.string().trim().min(1).max(100), phone: z.string().regex(/^[6-9]\d{9}$/),
    email: z.email().max(254), productId: z.string().min(1).max(100),
    quantity: z.number().int().min(1).max(100000), message: z.string().trim().max(2000),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ success: false, message: "Check your contact details, product and quantity." });
  const data = input.data;
  const result = await database().query(
    `INSERT INTO leads (id,name,phone,email,product_id,product_name,quantity,message)
     SELECT $1,$2,$3,$4,p.id,p.name,$6,$7 FROM products p JOIN categories c ON c.id=p.category
     WHERE p.id=$5 AND p.active AND c.active`,
    [randomUUID(), data.name, data.phone, data.email.toLowerCase(), data.productId, data.quantity, data.message],
  );
  if (!result.rowCount) return res.status(400).json({ success: false, message: "Choose a published product." });
  res.status(201).json({ success: true });
});

leadRouter.use("/admin/leads", requireRole("admin", "sales"));
leadRouter.get("/admin/leads", async (_req, res) => {
  const { rows } = await database().query(
    `SELECT l.id,l.name,l.phone,l.email,l.product_name AS "product",l.quantity,l.message,l.status,
            l.follow_up_date::text AS "followUpDate",l.created_at AS "createdAt",
            COALESCE(l.follow_up_date = (now() AT TIME ZONE 'Asia/Kolkata')::date AND l.status IN ('New','Contacted'),false) AS "dueToday",
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id',n.id,'body',n.body,'author',a.name,'createdAt',n.created_at)
              ORDER BY n.created_at,n.id) FROM lead_notes n JOIN accounts a ON a.id=n.author_id WHERE n.lead_id=l.id),'[]') AS notes
     FROM leads l ORDER BY l.created_at DESC,l.id`,
  );
  res.json({ success: true, leads: rows });
});

leadRouter.put("/admin/leads", async (req, res) => {
  const input = z.object({
    id: z.uuid(), status: z.enum(["New", "Contacted", "Converted", "Lost"]),
    followUpDate: z.iso.date().nullable(), note: z.string().trim().max(2000),
  }).safeParse(req.body);
  if (!input.success) return res.status(400).json({ success: false, message: "Check the lead status, date and note." });
  const { id, status, followUpDate, note } = input.data;
  const result = await database().query(
    `WITH changed AS (
       UPDATE leads SET status=$2,follow_up_date=$3 WHERE id=$1
       AND (status=$2 OR (status='New' AND $2='Contacted') OR (status='Contacted' AND $2 IN ('Converted','Lost')))
       RETURNING id
     ), appended AS (
       INSERT INTO lead_notes (id,lead_id,author_id,body)
       SELECT $4,id,$5,$6 FROM changed WHERE $6 <> '' RETURNING id
     )
     SELECT id FROM changed`,
    [id, status, followUpDate, randomUUID(), res.locals.account.id, note],
  );
  if (!result.rowCount) return res.status(409).json({ success: false, message: "This lead changed or cannot move to that status. Reload the leads list." });
  res.json({ success: true });
});

leadRouter.get("/admin/summary", requireRole("admin"), async (_req, res) => {
  const { rows: [summary] } = await database().query(
    `SELECT
      (SELECT count(*)::int FROM store_orders WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date) AS "ordersToday",
      (SELECT COALESCE(sum(amount),0)::float8 / 100 FROM store_orders WHERE paid_at IS NOT NULL AND status <> 'Cancelled'
        AND date_trunc('month',paid_at AT TIME ZONE 'Asia/Kolkata')=date_trunc('month',now() AT TIME ZONE 'Asia/Kolkata')) AS "revenueThisMonth",
      (SELECT count(*)::int FROM leads WHERE status='New') AS "newLeads",
      (SELECT count(*)::int FROM products p JOIN categories c ON c.id=p.category WHERE p.active AND c.active) AS "publishedProducts"`,
  );
  res.json({ success: true, summary });
});
