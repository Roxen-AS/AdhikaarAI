CREATE TABLE "razorpay_checkout_attempts" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"attempt_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"tier" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"checkout_url" text,
	"subscription_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "razorpay_checkout_attempts_attempt_id_unique" UNIQUE("attempt_id")
);
--> statement-breakpoint
ALTER TABLE "razorpay_checkout_attempts" ADD CONSTRAINT "razorpay_checkout_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;