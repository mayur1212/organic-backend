CREATE TABLE IF NOT EXISTS store_orders (
  id uuid PRIMARY KEY,
  access_key uuid NOT NULL UNIQUE,
  request_hash text NOT NULL,
  phone text NOT NULL,
  address text NOT NULL,
  items jsonb NOT NULL,
  subtotal integer NOT NULL,
  shipping integer NOT NULL,
  discount integer NOT NULL,
  amount integer NOT NULL CHECK (amount >= 0),
  status text NOT NULL,
  payment_type text NOT NULL CHECK (payment_type IN ('online', 'cod')),
  gateway_order_id text UNIQUE,
  gateway_payment_id text UNIQUE,
  gateway_method text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
