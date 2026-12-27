-- Records whether a guest or a staff member placed each order, and which staff member.
-- Existing orders were all placed by guests.

-- AlterTable
ALTER TABLE "public"."orders" ADD COLUMN     "placed_by_id" UUID,
ADD COLUMN     "placed_by_name" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'guest';

-- AddForeignKey
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_placed_by_id_fkey" FOREIGN KEY ("placed_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."orders"
    ADD CONSTRAINT "orders_source_check" CHECK ("source" IN ('guest', 'staff'));
