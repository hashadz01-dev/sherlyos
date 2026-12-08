-- Scheduled attendance sync.
-- pg_cron posts to the attendance-sync Edge Function every 3 minutes, so punches keep flowing
-- without the office bridge running. Run history is in cron.job_run_details.
--
-- The function URL and the shared cron secret are NOT stored in this file. Add them to Vault
-- once, in the SQL editor, before the first run (the job reads them at run time):
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/attendance-sync', 'attendance_sync_url');
--   select vault.create_secret('<ATTENDANCE_CRON_SECRET value>', 'attendance_cron_secret');
-- Update a value later with vault.update_secret(id, new_value) if it ever changes.

-- Scheduler and HTTP client. Supabase keeps pg_net in the extensions schema.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Re-running this migration updates the existing job (same name) instead of adding a second one.
select cron.schedule(
  'attendance-sync',
  '*/3 * * * *',
  $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'attendance_sync_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'attendance_cron_secret')
    ),
    body := '{}'::jsonb,
    -- A sync cycle covers both devices and can take a few seconds, so allow a generous timeout.
    timeout_milliseconds := 60000
  );
  $job$
);
