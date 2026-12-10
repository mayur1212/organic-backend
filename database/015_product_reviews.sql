CREATE TABLE IF NOT EXISTS product_reviews (
  id uuid PRIMARY KEY,
  product_id text NOT NULL REFERENCES products(id),
  account_id uuid NOT NULL REFERENCES accounts(id),
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'hidden', 'reported')),
  verified_purchase boolean NOT NULL DEFAULT false,
  featured boolean NOT NULL DEFAULT false CHECK (NOT featured OR status = 'approved'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, account_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS product_reviews_featured_idx
  ON product_reviews (product_id) WHERE featured;
CREATE INDEX IF NOT EXISTS product_reviews_approved_idx
  ON product_reviews (product_id, created_at DESC, id DESC) WHERE status = 'approved';
CREATE INDEX IF NOT EXISTS product_reviews_created_at_idx ON product_reviews (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS product_review_helpful_votes (
  review_id uuid NOT NULL REFERENCES product_reviews(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id),
  PRIMARY KEY (review_id, account_id)
);
