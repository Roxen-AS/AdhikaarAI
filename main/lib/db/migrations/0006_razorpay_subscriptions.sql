CREATE TABLE "razorpay_subscriptions" (
	"subscription_id" text PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"mode" text NOT NULL,
	"role" text NOT NULL,
	"tier" text NOT NULL,
	"plan_id" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "razorpay_subscriptions_mode_check" CHECK ("razorpay_subscriptions"."mode" in ('test', 'live')),
	CONSTRAINT "razorpay_subscriptions_role_check" CHECK ("razorpay_subscriptions"."role" in ('citizen', 'lawyer')),
	CONSTRAINT "razorpay_subscriptions_tier_check" CHECK ("razorpay_subscriptions"."tier" in ('pro', 'max')),
	CONSTRAINT "razorpay_subscriptions_amount_check" CHECK ("razorpay_subscriptions"."amount_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD CONSTRAINT "razorpay_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "razorpay_subscriptions_user_idx" ON "razorpay_subscriptions" USING btree ("user_id");