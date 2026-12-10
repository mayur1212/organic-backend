import { readFile } from "node:fs/promises";
import { seedAssessment } from "./assessment-seed.js";
import { database } from "./db.js";

const task = process.argv[2];
if (task !== "migrate" && task !== "seed") {
  throw new Error("Expected migrate or seed");
}

const pool = database();
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize catalog setup across concurrent script runs.
    await client.query("SELECT pg_advisory_xact_lock(5000, 1)");

    if (task === "migrate") {
      const migration = await readFile(new URL("../database/001_catalog.sql", import.meta.url), "utf8");
      await client.query(migration);
      const websiteMigration = await readFile(new URL("../database/002_website_content.sql", import.meta.url), "utf8");
      await client.query(websiteMigration);
      const categoryMigration = await readFile(new URL("../database/003_categories.sql", import.meta.url), "utf8");
      await client.query(categoryMigration);
      const archiveMigration = await readFile(new URL("../database/004_category_archive.sql", import.meta.url), "utf8");
      await client.query(archiveMigration);
      const popularMigration = await readFile(new URL("../database/005_popular_products.sql", import.meta.url), "utf8");
      await client.query(popularMigration);
      const headerMigration = await readFile(new URL("../database/006_header_categories.sql", import.meta.url), "utf8");
      await client.query(headerMigration);
      const galleryMigration = await readFile(new URL("../database/007_product_gallery.sql", import.meta.url), "utf8");
      await client.query(galleryMigration);
      const orderMigration = await readFile(new URL("../database/008_orders.sql", import.meta.url), "utf8");
      await client.query(orderMigration);
      const accountMigration = await readFile(new URL("../database/009_accounts_and_leads.sql", import.meta.url), "utf8");
      await client.query(accountMigration);
      const customerNameMigration = await readFile(new URL("../database/010_order_customer_name.sql", import.meta.url), "utf8");
      await client.query(customerNameMigration);
      const logoMigration = await readFile(new URL("../database/011_website_logo.sql", import.meta.url), "utf8");
      await client.query(logoMigration);
      const couponMigration = await readFile(new URL("../database/012_coupons.sql", import.meta.url), "utf8");
      await client.query(couponMigration);
      const homepageProductMigration = await readFile(new URL("../database/013_homepage_products.sql", import.meta.url), "utf8");
      await client.query(homepageProductMigration);
      const staffAccountMigration = await readFile(new URL("../database/014_staff_accounts.sql", import.meta.url), "utf8");
      await client.query(staffAccountMigration);
      const reviewMigration = await readFile(new URL("../database/015_product_reviews.sql", import.meta.url), "utf8");
      await client.query(reviewMigration);
      const wishlistMigration = await readFile(new URL("../database/016_wishlist_items.sql", import.meta.url), "utf8");
      await client.query(wishlistMigration);
    } else {
      const fixture = await readFile(new URL("../database/demo-catalog.json", import.meta.url), "utf8");
      await client.query(
        `INSERT INTO categories (id, name, image, brand, position)
         SELECT id, name, image, brand, position
         FROM jsonb_to_recordset($1::jsonb -> 'categories')
           AS demo(id text, name text, image integer, brand text, position integer)
         ON CONFLICT (id) DO NOTHING`,
        [fixture],
      );
      await client.query(
        `INSERT INTO products (id, name, category, price, mrp, size, stock, image, active, position, popular)
         SELECT id, name, category, price, mrp, size, stock, image, active, position, active AND position < 5
         FROM jsonb_to_recordset($1::jsonb -> 'products')
           AS demo(id text, name text, category text, price numeric, mrp numeric,
                   size text, stock integer, image integer, active boolean, position integer)
         ON CONFLICT (id) DO NOTHING`,
        [fixture],
      );
      await seedAssessment(client);
    }

    await client.query("COMMIT");
    console.log(task === "migrate" ? "Catalog migration applied" : "Demo catalog seeded");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
} finally {
  await pool.end();
}
