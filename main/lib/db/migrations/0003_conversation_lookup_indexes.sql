CREATE INDEX "connections_citizen_created_idx" ON "connections" USING btree ("citizen_id","created_at","id");--> statement-breakpoint
CREATE INDEX "connections_lawyer_created_idx" ON "connections" USING btree ("lawyer_id","created_at","id");--> statement-breakpoint
CREATE INDEX "platform_messages_connection_created_idx" ON "platform_messages" USING btree ("connection_id","created_at","id");--> statement-breakpoint
CREATE INDEX "messages_conversation_created_idx" ON "messages" USING btree ("conversation_id","created_at","id");