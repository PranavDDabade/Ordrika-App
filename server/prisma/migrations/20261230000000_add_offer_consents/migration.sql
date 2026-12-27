-- Remembers which guests agreed to receive offers, when, and the exact words they agreed to.

-- CreateTable
CREATE TABLE "public"."offer_consents" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "wording" TEXT NOT NULL,
    "order_number" INTEGER NOT NULL,
    "agreed_at" TIMESTAMP(3) NOT NULL,
    "withdrawn_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "offer_consents_cafe_id_phone_key" ON "public"."offer_consents"("cafe_id", "phone");

-- AddForeignKey
ALTER TABLE "public"."offer_consents" ADD CONSTRAINT "offer_consents_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
