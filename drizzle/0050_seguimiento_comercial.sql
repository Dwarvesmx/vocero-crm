ALTER TABLE "agent_profile" ADD COLUMN "commercial_followup" jsonb;
--> statement-breakpoint
ALTER TABLE "dispatch" DROP CONSTRAINT "dispatch_demo_scope_ck";
--> statement-breakpoint
ALTER TABLE "dispatch" ADD CONSTRAINT "dispatch_demo_scope_ck" CHECK (
  (scope_kind = 'demo' AND demo_session_id IS NOT NULL AND route_generation > 0)
  OR (scope_kind IN ('commercial', 'commercial_followup') AND demo_session_id IS NULL)
);
