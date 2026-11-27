CREATE TABLE IF NOT EXISTS categories (
  id text PRIMARY KEY,
  name text NOT NULL,
  image integer NOT NULL CHECK (image >= 0),
  brand text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS products (
  id text PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL REFERENCES categories (id),
  price numeric(12, 2) NOT NULL CHECK (price >= 0),
  mrp numeric(12, 2) NOT NULL CHECK (mrp >= price),
  size text NOT NULL,
  stock integer NOT NULL CHECK (stock >= 0),
  image integer NOT NULL CHECK (image >= 0),
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS products_category_idx ON products (category);
CREATE INDEX IF NOT EXISTS products_active_position_idx ON products (position, id) WHERE active;
