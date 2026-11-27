CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('customer', 'admin', 'sales'))
);

CREATE TABLE IF NOT EXISTS account_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS account_sessions_account_idx ON account_sessions(account_id);

ALTER TABLE products ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES accounts(id);
ALTER TABLE store_orders ADD COLUMN IF NOT EXISTS stock_reserved boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS store_orders_customer_idx ON store_orders(customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS leads (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL,
  product_id text NOT NULL REFERENCES products(id),
  product_name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  message text NOT NULL,
  status text NOT NULL DEFAULT 'New' CHECK (status IN ('New', 'Contacted', 'Converted', 'Lost')),
  follow_up_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS leads_follow_up_idx ON leads(follow_up_date) WHERE status IN ('New', 'Contacted');

CREATE TABLE IF NOT EXISTS lead_notes (
  id uuid PRIMARY KEY,
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES accounts(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lead_notes_lead_idx ON lead_notes(lead_id, created_at);

UPDATE store_orders SET stock_reserved = true
WHERE customer_id IS NULL AND status NOT IN ('Cancelled','Awaiting payment','Paid · Stock review')
AND (payment_type = 'cod' OR paid_at IS NOT NULL);
UPDATE store_orders SET status = 'Pending' WHERE status = 'Awaiting payment' OR (status = 'Confirmed' AND paid_at IS NULL);
UPDATE store_orders SET status = 'Paid' WHERE status IN ('Confirmed','Processing','Packed') AND paid_at IS NOT NULL;
UPDATE store_orders SET status = 'Shipped' WHERE status = 'Out for Delivery';
