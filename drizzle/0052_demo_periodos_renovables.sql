ALTER TABLE "demo_limits" ADD COLUMN "renewal_period" text;--> statement-breakpoint
ALTER TABLE "demo_limits" ADD COLUMN "visitor_period" text;--> statement-breakpoint
ALTER TABLE "demo_limits" ADD COLUMN "visitor_max_sessions" integer;--> statement-breakpoint
ALTER TABLE "demo_limits" ADD COLUMN "visitor_budget_micro_usd" bigint;--> statement-breakpoint
ALTER TABLE "demo_pilot_participant" ADD COLUMN "expires_at" timestamptz;--> statement-breakpoint
ALTER TABLE "demo_limits" ADD CONSTRAINT "demo_limits_periods_ck" CHECK (
  (renewal_period IS NULL OR renewal_period IN ('day','week','month'))
  AND (visitor_period IS NULL OR visitor_period IN ('day','week','month'))
  AND (visitor_max_sessions IS NULL OR visitor_max_sessions >= 0)
  AND (visitor_budget_micro_usd IS NULL OR visitor_budget_micro_usd >= 0)
);
--> statement-breakpoint
-- Conservar la primera ventana de las políticas vigentes. Una vencida requiere reactivación explícita.
UPDATE demo_limits SET enabled = false, version = version + 1
WHERE enabled AND window_end <= statement_timestamp();
--> statement-breakpoint
UPDATE demo_limits SET renewal_period = 'month' WHERE enabled;
--> statement-breakpoint
CREATE FUNCTION demo_calendar_start(period text, instant timestamptz) RETURNS timestamptz
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT date_trunc(period, instant AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
$$;
--> statement-breakpoint
CREATE VIEW demo_limits_effective AS
SELECT p.*,
  p.enabled AND p.window_start <= statement_timestamp()
    AND (p.renewal_period IS NOT NULL OR p.window_end > statement_timestamp()) AS operational,
  CASE WHEN p.renewal_period IS NULL OR statement_timestamp() < p.window_end THEN p.window_start
       ELSE greatest(p.window_end, demo_calendar_start(p.renewal_period, statement_timestamp())) END AS period_start,
  CASE WHEN p.renewal_period IS NULL OR statement_timestamp() < p.window_end THEN p.window_end
       ELSE ((demo_calendar_start(p.renewal_period, statement_timestamp()) AT TIME ZONE 'UTC')
         + ('1 ' || p.renewal_period)::interval) AT TIME ZONE 'UTC' END AS period_end,
  CASE WHEN p.visitor_period IS NULL THEN
    CASE WHEN p.renewal_period IS NULL OR statement_timestamp() < p.window_end THEN p.window_start
         ELSE greatest(p.window_end, demo_calendar_start(p.renewal_period, statement_timestamp())) END
    ELSE demo_calendar_start(p.visitor_period, statement_timestamp())
  END AS visitor_period_start
FROM demo_limits p;
