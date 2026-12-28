-- Remembers which group at a table called the waiter, so only that group's phones see the answer.

-- AlterTable
ALTER TABLE "public"."assistance_requests" ADD COLUMN "billing_party_id" UUID;

-- AddForeignKey
ALTER TABLE "public"."assistance_requests" ADD CONSTRAINT "assistance_requests_billing_party_id_fkey" FOREIGN KEY ("billing_party_id") REFERENCES "public"."billing_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
