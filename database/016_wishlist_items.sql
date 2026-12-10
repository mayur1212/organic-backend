CREATE TABLE IF NOT EXISTS wishlist_items (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  product_id text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, product_id)
);
