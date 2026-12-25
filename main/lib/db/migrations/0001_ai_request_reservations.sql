CREATE TABLE "ai_request_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" integer NOT NULL,
	"period_start" date NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_request_reservations" ADD CONSTRAINT "ai_request_reservations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_request_reservations_user_period_idx" ON "ai_request_reservations" USING btree ("user_id","period_start");--> statement-breakpoint
CREATE INDEX "ai_request_reservations_expiry_idx" ON "ai_request_reservations" USING btree ("expires_at");