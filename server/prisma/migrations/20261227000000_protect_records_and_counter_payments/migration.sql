-- Tables are retired, not deleted, and orders or payments now block deleting a table.
-- Counter payments and refunds are recorded per order.

-- DropForeignKey
ALTER TABLE "public"."bill_payments" DROP CONSTRAINT "bill_payments_table_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."orders" DROP CONSTRAINT "orders_table_id_fkey";

-- DropForeignKey
ALTER TABLE "public"."upi_payments" DROP CONSTRAINT "upi_payments_table_id_fkey";

-- AlterTable
ALTER TABLE "public"."tables" ADD COLUMN     "retired_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "public"."counter_payments" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "table_number" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'unspecified',
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "upi_payment_id" UUID,
    "note" TEXT NOT NULL DEFAULT '',
    "recorded_by_id" UUID,
    "recorded_by_name" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "counter_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "counter_payments_cafe_id_created_at_idx" ON "public"."counter_payments"("cafe_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "counter_payments_order_id_kind_key" ON "public"."counter_payments"("order_id", "kind");

-- CreateIndex
CREATE INDEX "tables_cafe_id_retired_at_idx" ON "public"."tables"("cafe_id", "retired_at");

-- AddForeignKey
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."bill_payments" ADD CONSTRAINT "bill_payments_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."upi_payments" ADD CONSTRAINT "upi_payments_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."counter_payments" ADD CONSTRAINT "counter_payments_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."counter_payments" ADD CONSTRAINT "counter_payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."counter_payments" ADD CONSTRAINT "counter_payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."counter_payments"
    ADD CONSTRAINT "counter_payments_kind_check" CHECK ("kind" IN ('payment', 'refund')),
    ADD CONSTRAINT "counter_payments_amount_check" CHECK ("amount_paise" >= 0);
