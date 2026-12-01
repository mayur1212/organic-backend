DO $migration$
BEGIN
  IF to_regclass('coupons') IS NULL THEN
    CREATE TABLE coupons (
      id uuid PRIMARY KEY,
      code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{1,32}$'),
      discount_percent integer NOT NULL CHECK (discount_percent BETWEEN 1 AND 100)
    );

    INSERT INTO coupons (id, code, discount_percent) VALUES
      (gen_random_uuid(), '8JD33', 20),
      (gen_random_uuid(), 'FRESH10', 10);
  END IF;
END;
$migration$;
