-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "public"."cafes" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "public_url" TEXT NOT NULL DEFAULT '',
    "contact_email" TEXT NOT NULL,
    "phone" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "address" TEXT NOT NULL DEFAULT '',
    "timezone" TEXT NOT NULL DEFAULT 'America / New York (EST)',
    "status" TEXT NOT NULL DEFAULT 'Active',
    "suspension_reason" TEXT NOT NULL DEFAULT '',
    "suspended_at" TIMESTAMP(3),
    "business_hours" JSONB NOT NULL DEFAULT '{"weekday":"7:00 am – 8:00 pm","weekend":"8:00 am – 9:00 pm"}',
    "preferences" JSONB NOT NULL DEFAULT '{"acceptNewOrders":true,"acceptOrdersOutsideHours":false,"tableService":true,"guestCheckout":true,"requireCustomerDetails":false,"payBeforeCooking":false,"paymentMethods":"both","kitchenAutoAccept":false,"soundAlerts":true,"dailySummary":true}',
    "upi" JSONB NOT NULL DEFAULT '{"enabled":false,"vpa":"","payeeName":"","qrAssetId":null}',
    "branding" JSONB NOT NULL DEFAULT '{"logoAssetId":null,"themeId":"roastery","customColors":{"primary":"","accent":""},"defaultLanguage":"en"}',
    "loyalty" JSONB NOT NULL DEFAULT '{"enabled":false,"pointsPer100Rupees":5,"minRedeemPoints":50,"maxRedeemPercent":20}',
    "notifications" JSONB NOT NULL DEFAULT '{"whatsappEnabled":false,"smsEnabled":false}',
    "tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "wifi_name" TEXT NOT NULL DEFAULT '',
    "open_until_label" TEXT NOT NULL DEFAULT '',
    "seasonal_promo" JSONB NOT NULL DEFAULT '{"title":"","subtitle":""}',
    "subscription_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cafes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT,
    "role" TEXT NOT NULL,
    "cafe_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "shift_details" JSONB NOT NULL DEFAULT '{"floor":"","shiftHours":""}',
    "last_login_at" TIMESTAMP(3),
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "active_sessions" JSONB NOT NULL DEFAULT '[]',
    "invite_token_hash" TEXT,
    "invite_expires_at" TIMESTAMP(3),
    "invite_used_at" TIMESTAMP(3),
    "reset_token_hash" TEXT,
    "reset_expires_at" TIMESTAMP(3),
    "reset_requested_at" TIMESTAMP(3),
    "password_changed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."assets" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "uploaded_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."categories" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "visibility" TEXT NOT NULL DEFAULT 'Published',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."menu_items" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "full_description" TEXT NOT NULL DEFAULT '',
    "price_paise" INTEGER NOT NULL,
    "image_url" TEXT NOT NULL DEFAULT '',
    "availability" TEXT NOT NULL DEFAULT 'Available',
    "stock_quantity" INTEGER,
    "sold_out_reason" TEXT NOT NULL DEFAULT '',
    "is_popular" BOOLEAN NOT NULL DEFAULT false,
    "diet_type" TEXT NOT NULL DEFAULT '',
    "badges" JSONB NOT NULL DEFAULT '[]',
    "add_ons" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "menu_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."tables" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "seats" INTEGER NOT NULL,
    "area" TEXT NOT NULL DEFAULT 'Main floor',
    "status" TEXT NOT NULL DEFAULT 'Available',
    "active_order_id" UUID,
    "sitting_started_at" TIMESTAMP(3),
    "assigned_waiter_id" UUID,
    "qr_token_hash" TEXT,
    "qr_token_encrypted" TEXT,
    "qr_config" JSONB NOT NULL DEFAULT '{"destinationPath":"","printFormat":"Table tent · A6","brandColor":"#173F35","version":1,"scansToday":0,"lastGeneratedAt":null,"revokedAt":null}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."table_sessions" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "table_number" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "is_open" BOOLEAN,
    "order_count" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "close_requested_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "close_reason" TEXT NOT NULL DEFAULT '',
    "closed_by" JSONB,
    "override_reason" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "table_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."table_session_participants" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "participant_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "display_name" TEXT NOT NULL DEFAULT '',
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "table_session_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."counters" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 1000,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."orders" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "table_id" UUID NOT NULL,
    "table_number" TEXT NOT NULL,
    "table_session_id" UUID,
    "participant_id" TEXT,
    "participant_label" TEXT NOT NULL DEFAULT '',
    "customer_details" JSONB NOT NULL DEFAULT '{"name":"Guest","email":"","phone":""}',
    "notify_channel" TEXT,
    "coupon_code" TEXT NOT NULL DEFAULT '',
    "discount_paise" INTEGER NOT NULL DEFAULT 0,
    "loyalty_points_redeemed" INTEGER NOT NULL DEFAULT 0,
    "loyalty_discount_paise" INTEGER NOT NULL DEFAULT 0,
    "loyalty_points_earned" INTEGER,
    "resources_released_at" TIMESTAMP(3),
    "rejection" JSONB NOT NULL DEFAULT '{"reason":null,"outOfStockItems":[]}',
    "items" JSONB NOT NULL,
    "subtotal_paise" INTEGER NOT NULL,
    "tax_paise" INTEGER NOT NULL,
    "total_paise" INTEGER NOT NULL,
    "payment_method" TEXT NOT NULL DEFAULT 'pay_at_counter',
    "payment_status" TEXT NOT NULL DEFAULT 'Pending',
    "paid_at" TIMESTAMP(3),
    "refund_status" TEXT NOT NULL DEFAULT 'none',
    "bill_payment_id" UUID,
    "upi" JSONB NOT NULL DEFAULT '{"chosen":false,"status":"none","paymentId":null,"reference":"","rejectReason":""}',
    "latest_payment_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'new',
    "status_reason" TEXT NOT NULL DEFAULT '',
    "note_tag" TEXT,
    "note_text" TEXT NOT NULL DEFAULT '',
    "waiter_id" UUID,
    "waiter_notified_at" TIMESTAMP(3),
    "timestamps_by_status" JSONB NOT NULL DEFAULT '{}',
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ready_at" TIMESTAMP(3),
    "served_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "tracking_token_hash" TEXT NOT NULL,
    "tracking_token_encrypted" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."payments" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "table_session_id" UUID,
    "order_number" INTEGER NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "provider_order_id" TEXT,
    "provider_payment_id" TEXT,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'created',
    "method" TEXT NOT NULL DEFAULT '',
    "receipt" TEXT NOT NULL DEFAULT '',
    "failure_code" TEXT NOT NULL DEFAULT '',
    "failure_description" TEXT NOT NULL DEFAULT '',
    "signature_verified" BOOLEAN NOT NULL DEFAULT false,
    "captured_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "refund_status" TEXT NOT NULL DEFAULT 'none',
    "refunded_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "refund_state" TEXT NOT NULL DEFAULT 'none',
    "provider_refund_id" TEXT,
    "refund_reason" TEXT NOT NULL DEFAULT '',
    "refund_error" TEXT NOT NULL DEFAULT '',
    "refund_attempts" INTEGER NOT NULL DEFAULT 0,
    "refund_requested_at" TIMESTAMP(3),
    "refunded_at" TIMESTAMP(3),
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."payment_webhook_events" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."bill_payments" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "table_number" TEXT NOT NULL,
    "table_session_id" UUID,
    "order_ids" JSONB NOT NULL DEFAULT '[]',
    "order_numbers" JSONB NOT NULL DEFAULT '[]',
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "provider" TEXT NOT NULL DEFAULT 'razorpay',
    "provider_order_id" TEXT,
    "provider_payment_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'created',
    "method" TEXT NOT NULL DEFAULT '',
    "captured_at" TIMESTAMP(3),
    "refunded_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "provider_refund_id" TEXT,
    "refund_error" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bill_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."upi_payments" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "table_number" TEXT NOT NULL,
    "table_session_id" UUID,
    "scope" TEXT NOT NULL,
    "order_ids" JSONB NOT NULL DEFAULT '[]',
    "order_numbers" JSONB NOT NULL DEFAULT '[]',
    "amount_paise" INTEGER NOT NULL,
    "vpa" TEXT NOT NULL,
    "reference" TEXT NOT NULL DEFAULT '',
    "active_reference" TEXT,
    "status" TEXT NOT NULL DEFAULT 'claimed',
    "decided_at" TIMESTAMP(3),
    "decided_by" JSONB,
    "reject_reason" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "upi_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."feedbacks" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_number" INTEGER NOT NULL,
    "table_number" TEXT NOT NULL DEFAULT '',
    "rating" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feedbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."assistance_requests" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "table_id" UUID NOT NULL,
    "table_number" TEXT NOT NULL,
    "request_type" TEXT NOT NULL DEFAULT 'waiter_assistance',
    "message" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "acknowledged_by" UUID,
    "acknowledged_at" TIMESTAMP(3),
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assistance_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."coupons" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "type" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "max_discount_paise" INTEGER,
    "min_order_paise" INTEGER NOT NULL DEFAULT 0,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "usage_limit" INTEGER,
    "used_count" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "show_to_guests" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."loyalty_accounts" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "points_balance" INTEGER NOT NULL DEFAULT 0,
    "lifetime_points" INTEGER NOT NULL DEFAULT 0,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "last_visit_at" TIMESTAMP(3),
    "otp_hash" TEXT,
    "otp_expires_at" TIMESTAMP(3),
    "otp_attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."security_events" (
    "id" UUID NOT NULL,
    "event" TEXT NOT NULL,
    "user_id" UUID,
    "user_name" TEXT NOT NULL,
    "cafe_id" UUID,
    "workspace_name" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" TEXT NOT NULL DEFAULT '',
    "order_id" UUID,
    "order_number" INTEGER,
    "assistance_request_id" UUID,
    "table_number" TEXT NOT NULL DEFAULT '',
    "previous_status" TEXT NOT NULL DEFAULT '',
    "new_status" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL DEFAULT '',
    "subscription_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "security_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."billing_settings" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL DEFAULT 'billing',
    "trial_days" INTEGER NOT NULL DEFAULT 7,
    "support_email" TEXT NOT NULL DEFAULT '',
    "default_plans_seeded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."subscription_plans" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "monthly_price_paise" INTEGER NOT NULL,
    "yearly_price_paise" INTEGER,
    "tagline" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "entitlements" JSONB NOT NULL DEFAULT '[]',
    "features" JSONB NOT NULL DEFAULT '[]',
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "billing_interval_days" INTEGER NOT NULL DEFAULT 30,
    "limits" JSONB NOT NULL DEFAULT '{"maxTables":null,"maxStaff":null}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."subscriptions" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "plan_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'Active',
    "start_date" TIMESTAMP(3) NOT NULL,
    "renewal_date" TIMESTAMP(3) NOT NULL,
    "billing_cycle" TEXT,
    "source" TEXT NOT NULL DEFAULT 'admin',
    "plan_snapshot" JSONB NOT NULL DEFAULT '{"name":"","slug":"","pricePaise":0}',
    "last_payment_id" UUID,
    "trial" JSONB NOT NULL DEFAULT '{"startedAt":null,"endsAt":null}',
    "trial_owner_email" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "terminated_at" TIMESTAMP(3),
    "expired_at" TIMESTAMP(3),
    "suspended_at" TIMESTAMP(3),
    "status_before_suspension" TEXT NOT NULL DEFAULT '',
    "cancellations" JSONB NOT NULL DEFAULT '[]',
    "billing_details" JSONB NOT NULL DEFAULT '{"contactEmail":"","cardLast4":"","brand":"","autoRetry":true}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."subscription_payments" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "plan_snapshot" JSONB NOT NULL,
    "billing_cycle" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "provider_order_id" TEXT,
    "provider_payment_id" TEXT,
    "status" TEXT NOT NULL DEFAULT 'created',
    "method" TEXT NOT NULL DEFAULT '',
    "signature_verified" BOOLEAN NOT NULL DEFAULT false,
    "failure_code" TEXT NOT NULL DEFAULT '',
    "failure_description" TEXT NOT NULL DEFAULT '',
    "captured_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "refunded_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "refunded_at" TIMESTAMP(3),
    "period_start" TIMESTAMP(3),
    "period_end" TIMESTAMP(3),
    "invoice_id" UUID,
    "last_checked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."subscription_payment_webhook_events" (
    "id" UUID NOT NULL,
    "subscription_payment_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."subscription_notifications" (
    "id" UUID NOT NULL,
    "cafe_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "message" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscription_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."invoices" (
    "id" UUID NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "cafe_id" UUID NOT NULL,
    "subscription_id" UUID,
    "plan_name_snapshot" TEXT NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Paid',
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cafes_slug_key" ON "public"."cafes"("slug");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "public"."users"("email");

-- CreateIndex
CREATE INDEX "users_cafe_id_idx" ON "public"."users"("cafe_id");

-- CreateIndex
CREATE INDEX "users_invite_token_hash_idx" ON "public"."users"("invite_token_hash");

-- CreateIndex
CREATE INDEX "users_reset_token_hash_idx" ON "public"."users"("reset_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_cafe_id_key" ON "public"."users"("email", "cafe_id");

-- CreateIndex
CREATE INDEX "assets_cafe_id_idx" ON "public"."assets"("cafe_id");

-- CreateIndex
CREATE INDEX "assets_cafe_id_sha256_kind_idx" ON "public"."assets"("cafe_id", "sha256", "kind");

-- CreateIndex
CREATE INDEX "categories_cafe_id_display_order_idx" ON "public"."categories"("cafe_id", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "categories_cafe_id_slug_key" ON "public"."categories"("cafe_id", "slug");

-- CreateIndex
CREATE INDEX "menu_items_cafe_id_category_id_idx" ON "public"."menu_items"("cafe_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "menu_items_cafe_id_slug_key" ON "public"."menu_items"("cafe_id", "slug");

-- CreateIndex
CREATE INDEX "tables_qr_token_hash_idx" ON "public"."tables"("qr_token_hash");

-- CreateIndex
CREATE INDEX "tables_cafe_id_assigned_waiter_id_idx" ON "public"."tables"("cafe_id", "assigned_waiter_id");

-- CreateIndex
CREATE UNIQUE INDEX "tables_cafe_id_number_key" ON "public"."tables"("cafe_id", "number");

-- CreateIndex
CREATE INDEX "table_sessions_cafe_id_table_id_started_at_idx" ON "public"."table_sessions"("cafe_id", "table_id", "started_at");

-- CreateIndex
CREATE INDEX "table_sessions_cafe_id_status_last_activity_at_idx" ON "public"."table_sessions"("cafe_id", "status", "last_activity_at");

-- CreateIndex
CREATE INDEX "table_session_participants_cafe_id_token_hash_idx" ON "public"."table_session_participants"("cafe_id", "token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "table_session_participants_session_id_participant_id_key" ON "public"."table_session_participants"("session_id", "participant_id");

-- CreateIndex
CREATE UNIQUE INDEX "counters_cafe_id_name_key" ON "public"."counters"("cafe_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "orders_tracking_token_hash_key" ON "public"."orders"("tracking_token_hash");

-- CreateIndex
CREATE INDEX "orders_cafe_id_status_created_at_idx" ON "public"."orders"("cafe_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "orders_cafe_id_table_id_status_idx" ON "public"."orders"("cafe_id", "table_id", "status");

-- CreateIndex
CREATE INDEX "orders_cafe_id_table_session_id_created_at_idx" ON "public"."orders"("cafe_id", "table_session_id", "created_at");

-- CreateIndex
CREATE INDEX "orders_payment_method_status_created_at_idx" ON "public"."orders"("payment_method", "status", "created_at");

-- CreateIndex
CREATE INDEX "orders_cafe_id_ready_at_idx" ON "public"."orders"("cafe_id", "ready_at");

-- CreateIndex
CREATE INDEX "orders_cafe_id_created_at_order_number_idx" ON "public"."orders"("cafe_id", "created_at", "order_number");

-- CreateIndex
CREATE INDEX "orders_created_at_idx" ON "public"."orders"("created_at");

-- CreateIndex
CREATE INDEX "orders_cafe_id_payment_status_idx" ON "public"."orders"("cafe_id", "payment_status");

-- CreateIndex
CREATE INDEX "orders_cafe_id_status_served_at_idx" ON "public"."orders"("cafe_id", "status", "served_at");

-- CreateIndex
CREATE INDEX "orders_cafe_id_status_completed_at_idx" ON "public"."orders"("cafe_id", "status", "completed_at");

-- CreateIndex
CREATE UNIQUE INDEX "orders_cafe_id_order_number_key" ON "public"."orders"("cafe_id", "order_number");

-- CreateIndex
CREATE UNIQUE INDEX "orders_cafe_id_idempotency_key_key" ON "public"."orders"("cafe_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "payments_cafe_id_order_id_created_at_idx" ON "public"."payments"("cafe_id", "order_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_refund_state_refund_requested_at_idx" ON "public"."payments"("refund_state", "refund_requested_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_event_id_key" ON "public"."payment_webhook_events"("event_id");

-- CreateIndex
CREATE INDEX "payment_webhook_events_payment_id_idx" ON "public"."payment_webhook_events"("payment_id");

-- CreateIndex
CREATE INDEX "bill_payments_cafe_id_table_id_status_created_at_idx" ON "public"."bill_payments"("cafe_id", "table_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "upi_payments_cafe_id_status_created_at_idx" ON "public"."upi_payments"("cafe_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "feedbacks_order_id_key" ON "public"."feedbacks"("order_id");

-- CreateIndex
CREATE INDEX "feedbacks_cafe_id_created_at_idx" ON "public"."feedbacks"("cafe_id", "created_at");

-- CreateIndex
CREATE INDEX "assistance_requests_cafe_id_status_idx" ON "public"."assistance_requests"("cafe_id", "status");

-- CreateIndex
CREATE INDEX "assistance_requests_cafe_id_table_id_request_type_status_idx" ON "public"."assistance_requests"("cafe_id", "table_id", "request_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "coupons_cafe_id_code_key" ON "public"."coupons"("cafe_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_accounts_cafe_id_phone_key" ON "public"."loyalty_accounts"("cafe_id", "phone");

-- CreateIndex
CREATE INDEX "security_events_cafe_id_occurred_at_idx" ON "public"."security_events"("cafe_id", "occurred_at");

-- CreateIndex
CREATE INDEX "security_events_cafe_id_order_id_occurred_at_idx" ON "public"."security_events"("cafe_id", "order_id", "occurred_at");

-- CreateIndex
CREATE INDEX "security_events_occurred_at_idx" ON "public"."security_events"("occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_settings_key_key" ON "public"."billing_settings"("key");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_name_key" ON "public"."subscription_plans"("name");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_plans_slug_key" ON "public"."subscription_plans"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_cafe_id_key" ON "public"."subscriptions"("cafe_id");

-- CreateIndex
CREATE INDEX "subscriptions_status_renewal_date_idx" ON "public"."subscriptions"("status", "renewal_date");

-- CreateIndex
CREATE INDEX "subscription_payments_cafe_id_created_at_idx" ON "public"."subscription_payments"("cafe_id", "created_at");

-- CreateIndex
CREATE INDEX "subscription_payments_status_created_at_idx" ON "public"."subscription_payments"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_payment_webhook_events_event_id_key" ON "public"."subscription_payment_webhook_events"("event_id");

-- CreateIndex
CREATE INDEX "subscription_payment_webhook_events_subscription_payment_id_idx" ON "public"."subscription_payment_webhook_events"("subscription_payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscription_notifications_dedupe_key_key" ON "public"."subscription_notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "subscription_notifications_cafe_id_created_at_idx" ON "public"."subscription_notifications"("cafe_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_invoice_number_key" ON "public"."invoices"("invoice_number");

-- CreateIndex
CREATE INDEX "invoices_cafe_id_issued_at_idx" ON "public"."invoices"("cafe_id", "issued_at");

-- AddForeignKey
ALTER TABLE "public"."users" ADD CONSTRAINT "users_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."assets" ADD CONSTRAINT "assets_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."assets" ADD CONSTRAINT "assets_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."categories" ADD CONSTRAINT "categories_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."menu_items" ADD CONSTRAINT "menu_items_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."menu_items" ADD CONSTRAINT "menu_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."tables" ADD CONSTRAINT "tables_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."tables" ADD CONSTRAINT "tables_assigned_waiter_id_fkey" FOREIGN KEY ("assigned_waiter_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."table_sessions" ADD CONSTRAINT "table_sessions_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."table_sessions" ADD CONSTRAINT "table_sessions_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."table_session_participants" ADD CONSTRAINT "table_session_participants_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."table_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."counters" ADD CONSTRAINT "counters_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_table_session_id_fkey" FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_waiter_id_fkey" FOREIGN KEY ("waiter_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."payments" ADD CONSTRAINT "payments_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."payments" ADD CONSTRAINT "payments_table_session_id_fkey" FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."bill_payments" ADD CONSTRAINT "bill_payments_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."bill_payments" ADD CONSTRAINT "bill_payments_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."bill_payments" ADD CONSTRAINT "bill_payments_table_session_id_fkey" FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."upi_payments" ADD CONSTRAINT "upi_payments_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."upi_payments" ADD CONSTRAINT "upi_payments_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."upi_payments" ADD CONSTRAINT "upi_payments_table_session_id_fkey" FOREIGN KEY ("table_session_id") REFERENCES "public"."table_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."feedbacks" ADD CONSTRAINT "feedbacks_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."feedbacks" ADD CONSTRAINT "feedbacks_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."assistance_requests" ADD CONSTRAINT "assistance_requests_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."assistance_requests" ADD CONSTRAINT "assistance_requests_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "public"."tables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."assistance_requests" ADD CONSTRAINT "assistance_requests_acknowledged_by_fkey" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."coupons" ADD CONSTRAINT "coupons_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."loyalty_accounts" ADD CONSTRAINT "loyalty_accounts_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."security_events" ADD CONSTRAINT "security_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."security_events" ADD CONSTRAINT "security_events_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."security_events" ADD CONSTRAINT "security_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."security_events" ADD CONSTRAINT "security_events_assistance_request_id_fkey" FOREIGN KEY ("assistance_request_id") REFERENCES "public"."assistance_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."security_events" ADD CONSTRAINT "security_events_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscriptions" ADD CONSTRAINT "subscriptions_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_payments" ADD CONSTRAINT "subscription_payments_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_payments" ADD CONSTRAINT "subscription_payments_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_payments" ADD CONSTRAINT "subscription_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_payments" ADD CONSTRAINT "subscription_payments_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_payment_webhook_events" ADD CONSTRAINT "subscription_payment_webhook_events_subscription_payment_i_fkey" FOREIGN KEY ("subscription_payment_id") REFERENCES "public"."subscription_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_notifications" ADD CONSTRAINT "subscription_notifications_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."subscription_notifications" ADD CONSTRAINT "subscription_notifications_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."invoices" ADD CONSTRAINT "invoices_cafe_id_fkey" FOREIGN KEY ("cafe_id") REFERENCES "public"."cafes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."invoices" ADD CONSTRAINT "invoices_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Partial unique indexes matching CafeFlow invariants
CREATE UNIQUE INDEX "users_platform_email_unique" ON "public"."users"("email") WHERE "cafe_id" IS NULL;

CREATE UNIQUE INDEX "table_sessions_open_unique" ON "public"."table_sessions"("cafe_id", "table_id") WHERE "is_open" = true;

CREATE UNIQUE INDEX "upi_payments_cafe_active_ref_unique" ON "public"."upi_payments"("cafe_id", "active_reference") WHERE "active_reference" IS NOT NULL;

CREATE UNIQUE INDEX "bill_payments_provider_order_id_unique" ON "public"."bill_payments"("provider_order_id") WHERE "provider_order_id" IS NOT NULL;

CREATE UNIQUE INDEX "payments_provider_order_id_unique" ON "public"."payments"("provider_order_id") WHERE "provider_order_id" IS NOT NULL;

CREATE UNIQUE INDEX "payments_provider_payment_id_unique" ON "public"."payments"("provider_payment_id") WHERE "provider_payment_id" IS NOT NULL;

CREATE UNIQUE INDEX "payments_settled_order_unique" ON "public"."payments"("order_id") WHERE "status" IN ('captured', 'refunded', 'partially_refunded');

CREATE UNIQUE INDEX "payments_active_checkout_unique" ON "public"."payments"("order_id", "provider") WHERE "status" IN ('created', 'pending', 'authorized');

CREATE UNIQUE INDEX "subscriptions_trial_owner_email_unique" ON "public"."subscriptions"("trial_owner_email") WHERE "trial_owner_email" IS NOT NULL;

CREATE UNIQUE INDEX "subscription_payments_provider_order_id_unique" ON "public"."subscription_payments"("provider_order_id") WHERE "provider_order_id" IS NOT NULL;

CREATE UNIQUE INDEX "subscription_payments_provider_payment_id_unique" ON "public"."subscription_payments"("provider_payment_id") WHERE "provider_payment_id" IS NOT NULL;
