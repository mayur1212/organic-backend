CREATE TABLE IF NOT EXISTS homepage_product_sections (
  id text PRIMARY KEY CHECK (id IN ('popular-picks', 'top-deals')),
  mode text NOT NULL DEFAULT 'automatic' CHECK (mode IN ('automatic', 'manual')),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

INSERT INTO homepage_product_sections (id) VALUES ('popular-picks'), ('top-deals')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS homepage_section_products (
  section_id text NOT NULL REFERENCES homepage_product_sections(id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position > 0),
  PRIMARY KEY (section_id, product_id),
  UNIQUE (section_id, position)
);
