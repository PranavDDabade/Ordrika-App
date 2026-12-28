-- Every guest at the table can rate an order, instead of one rating per order.
-- Ratings saved before this keep an empty participant.

-- AlterTable
ALTER TABLE "public"."feedbacks" ADD COLUMN "participant_id" TEXT NOT NULL DEFAULT '';

-- DropIndex
DROP INDEX "public"."feedbacks_order_id_key";

-- CreateIndex
CREATE UNIQUE INDEX "feedbacks_order_id_participant_id_key" ON "public"."feedbacks"("order_id", "participant_id");
