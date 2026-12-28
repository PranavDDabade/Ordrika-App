-- Invitation links to join a group, kept apart from the group's access code.

-- CreateTable
CREATE TABLE "public"."billing_party_invites" (
    "id" UUID NOT NULL,
    "billing_party_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_party_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "billing_party_invites_token_hash_key" ON "public"."billing_party_invites"("token_hash");

-- CreateIndex
CREATE INDEX "billing_party_invites_billing_party_id_idx" ON "public"."billing_party_invites"("billing_party_id");

-- AddForeignKey
ALTER TABLE "public"."billing_party_invites" ADD CONSTRAINT "billing_party_invites_billing_party_id_fkey" FOREIGN KEY ("billing_party_id") REFERENCES "public"."billing_parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
