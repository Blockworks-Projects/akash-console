-- Create gpu_price_history table for historical GPU pricing analytics
CREATE TABLE IF NOT EXISTS "gpu_price_history" (
  "id" uuid PRIMARY KEY NOT NULL DEFAULT gen_random_uuid(),
  "date" date NOT NULL,
  "vendor" varchar(255) NOT NULL,
  "model" varchar(255) NOT NULL,
  "interface" varchar(255),
  "ram" varchar(255),
  "min_price_usd" double precision,
  "max_price_usd" double precision,
  "avg_price_usd" double precision,
  "median_price_usd" double precision,
  "min_price_uakt" double precision,
  "max_price_uakt" double precision,
  "avg_price_uakt" double precision,
  "median_price_uakt" double precision,
  "bid_count" integer NOT NULL DEFAULT 0,
  "provider_count" integer NOT NULL DEFAULT 0,
  "total_supply" integer NOT NULL DEFAULT 0,
  "total_leased" integer NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS "gpu_price_history_date_vendor_model_interface_ram"
  ON "gpu_price_history" ("date", "vendor", "model", COALESCE("interface", ''), COALESCE("ram", ''));
CREATE INDEX IF NOT EXISTS "gpu_price_history_vendor_model"
  ON "gpu_price_history" ("vendor", "model");
