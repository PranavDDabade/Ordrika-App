-- Takeaway and counter orders have no table. Every existing order was placed at a table.

-- AlterTable
ALTER TABLE "public"."orders" ADD COLUMN     "order_type" TEXT NOT NULL DEFAULT 'dine_in',
ALTER COLUMN "table_id" DROP NOT NULL,
ALTER COLUMN "table_number" SET DEFAULT '';

ALTER TABLE "public"."orders"
    ADD CONSTRAINT "orders_order_type_check" CHECK ("order_type" IN ('dine_in', 'takeaway', 'counter')),
    ADD CONSTRAINT "orders_type_table_check" CHECK (("order_type" = 'dine_in') = ("table_id" IS NOT NULL));
