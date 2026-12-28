-- Refunds for served and closed orders, GST tax invoices with their own numbers, and a record of
-- who agreed to which policy version. Only adds tables and columns; no existing row changes.

-- AlterTable
ALTER TABLE "public"."cafes" ADD COLUMN     "invoice_mode" TEXT NOT NULL DEFAULT 'off',
ADD COLUMN     "invoice_since" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."orders" ADD COLUMN     "invoice_number" TEXT;

-- CreateTable
CREATE TABLE "public"."order_refunds" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "payment_id" UUID,
    "method" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "provider_refund_id" TEXT,
    "failure_reason" TEXT NOT NULL DEFAULT '',
    "idempotency_key" TEXT NOT NULL,
    "initiated_by_id" UUID,
    "initiated_by_name" TEXT NOT NULL DEFAULT '',
    "last_checked_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."tax_invoices" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "financial_year" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "original_invoice_id" UUID,
    "refund_id" UUID,
    "amount_paise" INTEGER NOT NULL,
    "tax_paise" INTEGER NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."policy_acceptances" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "cafe_id" UUID,
    "document" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "context" TEXT NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_refunds_provider_refund_id_key" ON "public"."order_refunds"("provider_refund_id");

-- CreateIndex
CREATE INDEX "order_refunds_order_id_created_at_idx" ON "public"."order_refunds"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "order_refunds_cafe_id_created_at_idx" ON "public"."order_refunds"("cafe_id", "created_at");

-- CreateIndex
CREATE INDEX "order_refunds_status_created_at_idx" ON "public"."order_refunds"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "order_refunds_cafe_id_idempotency_key_key" ON "public"."order_refunds"("cafe_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "tax_invoices_order_id_idx" ON "public"."tax_invoices"("order_id");

-- CreateIndex
CREATE INDEX "tax_invoices_cafe_id_issued_at_idx" ON "public"."tax_invoices"("cafe_id", "issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "tax_invoices_cafe_id_number_key" ON "public"."tax_invoices"("cafe_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "tax_invoices_cafe_id_dedupe_key_key" ON "public"."tax_invoices"("cafe_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "policy_acceptances_user_id_document_version_key" ON "public"."policy_acceptances"("user_id", "document", "version");

-- AddForeignKey
ALTER TABLE "public"."order_refunds" ADD CONSTRAINT "order_refunds_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."order_refunds" ADD CONSTRAINT "order_refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."order_refunds" ADD CONSTRAINT "order_refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."order_refunds" ADD CONSTRAINT "order_refunds_initiated_by_id_fkey" FOREIGN KEY ("initiated_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."tax_invoices" ADD CONSTRAINT "tax_invoices_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."tax_invoices" ADD CONSTRAINT "tax_invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."tax_invoices" ADD CONSTRAINT "tax_invoices_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "public"."order_refunds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."tax_invoices" ADD CONSTRAINT "tax_invoices_original_invoice_id_fkey" FOREIGN KEY ("original_invoice_id") REFERENCES "public"."tax_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."policy_acceptances" ADD CONSTRAINT "policy_acceptances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."policy_acceptances" ADD CONSTRAINT "policy_acceptances_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Amounts and fixed values the database checks as well
ALTER TABLE "public"."order_refunds"
    ADD CONSTRAINT "order_refunds_amount_check" CHECK ("amount_paise" > 0),
    ADD CONSTRAINT "order_refunds_status_check" CHECK ("status" IN ('pending', 'processed', 'failed'));
ALTER TABLE "public"."tax_invoices"
    ADD CONSTRAINT "tax_invoices_kind_check" CHECK ("kind" IN ('invoice', 'credit_note'));
ALTER TABLE "public"."cafes"
    ADD CONSTRAINT "cafes_invoice_mode_check" CHECK ("invoice_mode" IN ('off', 'on_payment', 'on_completion'));
