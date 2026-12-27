-- Add optional GSTIN field to cafes for GST-compliant customer bills & receipts
ALTER TABLE "cafes" ADD COLUMN IF NOT EXISTS "gstin" TEXT NOT NULL DEFAULT '';
