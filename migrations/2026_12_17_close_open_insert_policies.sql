-- Close INSERT policies that were WITH CHECK (true).
--
-- They let anyone holding the public anon key (i.e. any website visitor) insert
-- rows: fake admin notifications, audit log entries, delivery logs and
-- platform fee records.
--
-- Only the server writes these tables, and it uses the service-role key, which
-- bypasses RLS, so removing these policies does not affect the app.
--
-- Applied to production (bitzen Supabase) on 2026-12-17.

BEGIN;
DROP POLICY IF EXISTS "admin_notifications_insert_policy" ON public.admin_notifications;
DROP POLICY IF EXISTS "Service can insert audit logs"     ON public.audit_logs;
DROP POLICY IF EXISTS "System can create delivery logs"   ON public.broadcast_delivery_logs;
DROP POLICY IF EXISTS "platform_fees_insert_policy"       ON public.platform_fees;
COMMIT;
