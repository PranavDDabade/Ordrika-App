-- Each cafe can connect its own WhatsApp Business number. Only adds a table; no existing row changes.

-- CreateTable
CREATE TABLE "public"."whatsapp_connections" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "business_account_id" TEXT NOT NULL,
    "phone_number_id" TEXT NOT NULL,
    "access_token_encrypted" TEXT NOT NULL,
    "display_phone" TEXT NOT NULL DEFAULT '',
    "verified_name" TEXT NOT NULL DEFAULT '',
    "templates" JSONB NOT NULL DEFAULT '{}',
    "problem" TEXT NOT NULL DEFAULT '',
    "checked_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_connections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_connections_cafe_id_key" ON "public"."whatsapp_connections"("cafe_id");

-- AddForeignKey
ALTER TABLE "public"."whatsapp_connections" ADD CONSTRAINT "whatsapp_connections_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
