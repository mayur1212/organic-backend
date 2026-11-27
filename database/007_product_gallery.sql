ALTER TABLE products ADD COLUMN IF NOT EXISTS gallery_images text[] NOT NULL DEFAULT '{}';
