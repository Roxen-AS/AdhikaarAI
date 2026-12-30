ALTER TABLE "razorpay_subscriptions" ADD COLUMN "verified_invoice_id" text;--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD COLUMN "verified_payment_id" text;--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD COLUMN "verified_period_start" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD COLUMN "verified_period_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD COLUMN "reconciled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD COLUMN "reconcile_after" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "razorpay_subscriptions" ADD COLUMN "reconcile_token" text;--> statement-breakpoint
CREATE INDEX "razorpay_subscriptions_reconcile_idx" ON "razorpay_subscriptions" USING btree ("mode","reconcile_after");