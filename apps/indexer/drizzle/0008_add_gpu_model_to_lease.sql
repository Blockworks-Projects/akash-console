-- Add GPU vendor and model columns to lease table for per-model GPU market queries
ALTER TABLE "lease" ADD COLUMN IF NOT EXISTS "gpuVendor" varchar(255);
ALTER TABLE "lease" ADD COLUMN IF NOT EXISTS "gpuModel" varchar(255);
