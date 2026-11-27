CREATE TABLE IF NOT EXISTS website_logo (
  singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  image text NOT NULL CHECK (length(image) BETWEEN 1 AND 2797000)
);
