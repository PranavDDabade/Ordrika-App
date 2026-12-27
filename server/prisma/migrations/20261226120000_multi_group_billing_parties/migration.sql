-- Multi-Group Table Sessions with Independent Billing (BillingParty)

CREATE TABLE "public"."billing_parties" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "table_session_id" UUID NOT NULL,
    "party_number" INTEGER NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'group',
    "join_code_hash" TEXT NOT NULL,
    "join_code_encrypted" TEXT,
    "payment_status" TEXT NOT NULL DEFAULT 'unpaid',
    "is_paid_locked" BOOLEAN NOT NULL DEFAULT false,
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_parties_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "public"."table_session_participants"
    ADD COLUMN "billing_party_id" UUID;

ALTER TABLE "public"."orders"
    ADD COLUMN "billing_party_id" UUID,
    ADD COLUMN "billing_party_label" TEXT NOT NULL DEFAULT '';

ALTER TABLE "public"."bill_payments"
    ADD COLUMN "billing_party_id" UUID;

ALTER TABLE "public"."upi_payments"
    ADD COLUMN "billing_party_id" UUID;

CREATE UNIQUE INDEX "billing_parties_table_session_id_party_number_key"
    ON "public"."billing_parties"("table_session_id", "party_number");

CREATE UNIQUE INDEX "billing_parties_table_session_id_join_code_hash_key"
    ON "public"."billing_parties"("table_session_id", "join_code_hash");

CREATE INDEX "billing_parties_cafe_id_table_session_id_idx"
    ON "public"."billing_parties"("cafe_id", "table_session_id");

CREATE INDEX "table_session_participants_billing_party_id_idx"
    ON "public"."table_session_participants"("billing_party_id");

CREATE INDEX "orders_cafe_id_billing_party_id_created_at_idx"
    ON "public"."orders"("cafe_id", "billing_party_id", "created_at");

ALTER TABLE "public"."billing_parties"
    ADD CONSTRAINT "billing_parties_cafe_id_fkey"
    FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."billing_parties"
    ADD CONSTRAINT "billing_parties_table_id_fkey"
    FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."billing_parties"
    ADD CONSTRAINT "billing_parties_table_session_id_fkey"
    FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "public"."table_session_participants"
    ADD CONSTRAINT "table_session_participants_billing_party_id_fkey"
    FOREIGN KEY ("billing_party_id") REFERENCES "public"."billing_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."orders"
    ADD CONSTRAINT "orders_billing_party_id_fkey"
    FOREIGN KEY ("billing_party_id") REFERENCES "public"."billing_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."bill_payments"
    ADD CONSTRAINT "bill_payments_billing_party_id_fkey"
    FOREIGN KEY ("billing_party_id") REFERENCES "public"."billing_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "public"."upi_payments"
    ADD CONSTRAINT "upi_payments_billing_party_id_fkey"
    FOREIGN KEY ("billing_party_id") REFERENCES "public"."billing_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
