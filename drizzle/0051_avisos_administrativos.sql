ALTER TABLE "message" DROP CONSTRAINT "message_demo_scope_ck",
  ADD CONSTRAINT "message_demo_scope_ck" CHECK (
    ("scope_kind" = 'demo' AND "demo_session_id" IS NOT NULL AND "route_generation" > 0)
    OR ("scope_kind" IN ('commercial', 'blocked') AND "demo_session_id" IS NULL)
    OR ("scope_kind" = 'admin' AND "direction" = 'out' AND "demo_session_id" IS NULL)
  );
