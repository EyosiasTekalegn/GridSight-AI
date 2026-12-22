-- ============================================================================
-- GridSight AI — Table Privileges (GRANT), Profile Backfill & RLS Consistency Fix
-- Migration: 007_table_grants_and_rls_fix.sql
-- Run in Supabase SQL Editor AFTER 001–006. Safe and idempotent.
-- Fixes: "permission denied for table fault_analyses / data_sources / audit_logs"
-- ============================================================================

-- 1. Ensure schema & role privileges exist for authenticated users and backend service_role
--    (Without explicit SQL GRANTs on tables, PostgreSQL raises "permission denied for table ..."
--     before RLS policies are even evaluated.)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Revoke anonymous access from operational tables so unauthenticated callers cannot touch user data
REVOKE ALL ON TABLE
    public.profiles,
    public.user_permissions,
    public.feeders,
    public.network_components,
    public.fault_analyses,
    public.fault_events,
    public.measurements,
    public.data_sources,
    public.reports,
    public.audit_logs,
    public.analysis_jobs,
    public.opendss_simulations
FROM PUBLIC, anon;

-- Grant standard CRUD privileges to signed-in authenticated users (enforced row-by-row by RLS)
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.profiles,
    public.user_permissions,
    public.feeders,
    public.network_components,
    public.fault_analyses,
    public.fault_events,
    public.measurements,
    public.data_sources,
    public.reports,
    public.audit_logs,
    public.analysis_jobs,
    public.opendss_simulations
TO authenticated;

GRANT ALL PRIVILEGES ON TABLE
    public.profiles,
    public.user_permissions,
    public.feeders,
    public.network_components,
    public.fault_analyses,
    public.fault_events,
    public.measurements,
    public.data_sources,
    public.reports,
    public.audit_logs,
    public.analysis_jobs,
    public.opendss_simulations
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- Ensure helper permission functions are executable by authenticated callers
GRANT EXECUTE ON FUNCTION
    public.is_admin(UUID),
    public.has_permission(UUID, TEXT),
    public.can_manage_users(UUID)
TO authenticated, service_role;

-- 2. Backfill profiles & default user_permissions for any auth.users created before triggers ran
INSERT INTO public.profiles (id, email, full_name)
SELECT
    u.id,
    u.email,
    COALESCE(u.raw_user_meta_data->>'full_name', split_part(COALESCE(u.email, 'EEU Engineer'), '@', 1))
FROM auth.users u
WHERE NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = u.id
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_permissions (user_id)
SELECT u.id
FROM auth.users u
WHERE NOT EXISTS (
    SELECT 1 FROM public.user_permissions up WHERE up.user_id = u.id
)
ON CONFLICT (user_id) DO NOTHING;

-- 3. Ensure consistent ownership + admin RLS policies across all operational modules
DROP POLICY IF EXISTS "Users read own fault analyses or admin" ON public.fault_analyses;
CREATE POLICY "Users read own fault analyses or admin" ON public.fault_analyses
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Users insert fault analyses" ON public.fault_analyses;
CREATE POLICY "Users insert fault analyses" ON public.fault_analyses
    FOR INSERT TO authenticated
    WITH CHECK (
        auth.uid() = created_by
        AND (
            public.has_permission(auth.uid(), 'run_fault_analysis')
            OR public.has_permission(auth.uid(), 'upload_data_sources')
            OR public.is_admin(auth.uid())
        )
    );

DROP POLICY IF EXISTS "Users read own fault events or admin" ON public.fault_events;
CREATE POLICY "Users read own fault events or admin" ON public.fault_events
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Users insert fault events" ON public.fault_events;
CREATE POLICY "Users insert fault events" ON public.fault_events
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = created_by);

DROP POLICY IF EXISTS "Users manage own data sources" ON public.data_sources;
CREATE POLICY "Users manage own data sources" ON public.data_sources
    FOR ALL TO authenticated
    USING (auth.uid() = uploaded_by OR public.is_admin(auth.uid()))
    WITH CHECK (auth.uid() = uploaded_by);

DROP POLICY IF EXISTS "Users manage own reports" ON public.reports;
CREATE POLICY "Users manage own reports" ON public.reports
    FOR ALL TO authenticated
    USING (auth.uid() = generated_by OR public.is_admin(auth.uid()))
    WITH CHECK (auth.uid() = generated_by);

DROP POLICY IF EXISTS "Users read own audit logs or admin" ON public.audit_logs;
CREATE POLICY "Users read own audit logs or admin" ON public.audit_logs
    FOR SELECT TO authenticated
    USING (auth.uid() = actor_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Authenticated users insert own audit logs" ON public.audit_logs;
CREATE POLICY "Authenticated users insert own audit logs" ON public.audit_logs
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = actor_id);

-- 4. Optional First-Admin Bootstrap (Run ONCE manually in Supabase SQL Editor if no admin exists yet):
--    Replace 'your-admin-email@example.com' with your Supabase Auth user email:
--    SELECT * FROM public.bootstrap_first_admin(
--        (SELECT id FROM auth.users WHERE email = 'your-admin-email@example.com' LIMIT 1)
--    );
