ALTER TABLE demo_session ADD COLUMN commercial_access boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE demo_session ALTER COLUMN expires_at DROP NOT NULL,
  ALTER COLUMN idle_deadline DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE demo_session ADD CONSTRAINT demo_session_commercial_deadline_ck CHECK (
  (expires_at IS NOT NULL AND idle_deadline IS NOT NULL) OR
  (commercial_access AND NOT invitation_pending AND kind IN ('web','external')
    AND expires_at IS NULL AND idle_deadline IS NULL));
--> statement-breakpoint
CREATE VIEW demo_commercial_access AS
SELECT p.organization_id, p.id AS space_id,
  COALESCE(p.visual_identity->>'demoPolicy',
    CASE WHEN raw.conversational_policy='disabled' THEN 'disabled' ELSE 'automatic_commercial' END) AS policy,
  COALESCE(g.operational AND g.budget_micro_usd > 0 AND
    (COALESCE(p.visual_identity->>'demoPolicy','automatic_commercial')='automatic_commercial'
      OR ((s.id IS NULL OR (s.operational AND s.budget_micro_usd > 0))
          AND COALESCE(s.session_budget_micro_usd,g.session_budget_micro_usd,0)>0)),false) AS ready
FROM demo_space p
LEFT JOIN demo_limits_effective g ON g.organization_id=p.organization_id AND g.space_id IS NULL
LEFT JOIN demo_limits_effective s ON s.organization_id=p.organization_id AND s.space_id=p.id
LEFT JOIN demo_limits raw ON raw.id=g.id;
