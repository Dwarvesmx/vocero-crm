ALTER TABLE demo_limits ADD COLUMN conversational_policy text
  CHECK (conversational_policy IS NULL OR (conversational_policy IN ('disabled', 'supervised', 'automatic', 'automatic_commercial') AND space_id IS NULL));
--> statement-breakpoint
CREATE VIEW demo_space_access AS
SELECT p.organization_id, p.id AS space_id,
  COALESCE(p.visual_identity->>'demoPolicy', raw.conversational_policy, 'supervised') AS policy,
  g.operational AND g.budget_micro_usd > 0
    AND (s.id IS NULL OR (s.operational AND s.budget_micro_usd > 0))
    AND COALESCE(s.session_budget_micro_usd, g.session_budget_micro_usd, 0) > 0 AS ready
FROM demo_space p
LEFT JOIN demo_limits_effective g ON g.organization_id=p.organization_id AND g.space_id IS NULL
LEFT JOIN demo_limits_effective s ON s.organization_id=p.organization_id AND s.space_id=p.id
LEFT JOIN demo_limits raw ON raw.id=g.id;
--> statement-breakpoint
ALTER TABLE demo_session ADD COLUMN invitation_pending boolean NOT NULL DEFAULT false,
  ADD COLUMN visitor_lookup text,
  ADD CONSTRAINT demo_session_web_invitation_ck CHECK (kind='web' OR (NOT invitation_pending AND visitor_lookup IS NULL));
--> statement-breakpoint
CREATE INDEX demo_session_web_visitor_idx ON demo_session(organization_id,visitor_lookup,space_id,started_at)
  WHERE visitor_lookup IS NOT NULL;
