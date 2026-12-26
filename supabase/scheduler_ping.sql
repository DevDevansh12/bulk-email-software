-- ============================================================================
-- Scheduler ping: calls the BulkFlow server every minute so scheduled
-- campaigns are sent on time, even when nobody has the app open.
-- ============================================================================
-- 1. In the Supabase SQL Editor, replace PASTE_CRON_SECRET_HERE with the
--    CRON_SECRET value from Hostinger. Do not save the real value in this file.
-- 2. Run. Safe to re-run: the job with this name is replaced.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.schedule(
  'bulkflow-scheduler',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://bulkflow.in/api/v1/cron/process',
    headers := '{"Content-Type": "application/json", "X-Cron-Secret": "PASTE_CRON_SECRET_HERE"}'::jsonb,
    body := '{"source": "supabase"}'::jsonb,
    timeout_milliseconds := 30000
  );
  $$
);

-- Check after 2 minutes. Expect a new row every minute with an empty error:
--   SELECT triggered_at, source, campaigns_processed, error
--   FROM cron_job_runs ORDER BY triggered_at DESC LIMIT 5;
-- No rows? See the server's answer (401 = wrong secret):
--   SELECT created, status_code, content, error_msg
--   FROM net._http_response ORDER BY created DESC LIMIT 5;
-- Stop it:
--   SELECT cron.unschedule('bulkflow-scheduler');
