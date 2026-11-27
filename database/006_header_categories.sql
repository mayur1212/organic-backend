ALTER TABLE categories ADD COLUMN IF NOT EXISTS show_in_header boolean NOT NULL DEFAULT true;
ALTER TABLE categories ALTER COLUMN show_in_header SET DEFAULT false;

CREATE TABLE IF NOT EXISTS storefront_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  header_category_limit integer CHECK (header_category_limit BETWEEN 0 AND 999)
);
INSERT INTO storefront_settings (id) VALUES (true) ON CONFLICT DO NOTHING;
