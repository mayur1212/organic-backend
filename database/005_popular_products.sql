DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute WHERE attrelid = 'products'::regclass
      AND attname = 'popular' AND NOT attisdropped
  ) THEN
    ALTER TABLE products ADD COLUMN popular boolean NOT NULL DEFAULT false;
    UPDATE products SET popular = true WHERE id IN (
      SELECT p.id FROM products p JOIN categories c ON c.id=p.category
      WHERE p.active AND c.active ORDER BY p.position, p.id LIMIT 5
    );
  END IF;
END
$migration$;

ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url text;
