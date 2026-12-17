-- ============================================================================
-- GridSight AI — Security Hardening, Role-Escalation Fix & Persistent Jobs
-- Migration: 003_security_persistence_hardening.sql
-- Execute in Supabase SQL Editor AFTER 001_initial_schema.sql and
-- 002_custom_network_models.sql. Non-destructive and preserves existing data.
-- ============================================================================

-- 1. Strict Admin Role Helper (does NOT trust self-modifiable JSONB flags alone)
CREATE OR REPLACE FUNCTION public.is_admin(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = uid
          AND p.role = 'admin'
    );
$$;

-- Update can_manage_users so only admins or admins-delegated managers qualify,
-- while preventing non-admins from escalating roles.
CREATE OR REPLACE FUNCTION public.can_manage_users(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT public.is_admin(uid)
        OR EXISTS (
            SELECT 1
            FROM public.user_permissions up
            WHERE up.user_id = uid
              AND COALESCE((up.permissions->>'manage_users_permissions')::boolean, false) = true
        );
$$;

-- 2. Close Self-Promotion Vulnerability on public.profiles
--    Non-admin users updating their own profile CANNOT change their `role`.
CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
    caller_id UUID := auth.uid();
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF jwt_role <> 'service_role' AND (caller_id IS NULL OR NOT public.is_admin(caller_id)) THEN
            NEW.role := 'engineer';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            IF jwt_role <> 'service_role' AND (caller_id IS NULL OR NOT public.is_admin(caller_id)) THEN
                RAISE EXCEPTION 'Only an administrator can change user roles.';
            END IF;
        END IF;
        NEW.updated_at := NOW();
        RETURN NEW;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_profile_role_escalation ON public.profiles;
CREATE TRIGGER trg_prevent_profile_role_escalation
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_profile_role_escalation();

-- Tighten profiles policies (users can update own non-role fields; admins can manage profiles)
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles
    FOR UPDATE TO authenticated
    USING (auth.uid() = id OR public.is_admin(auth.uid()))
    WITH CHECK (auth.uid() = id OR public.is_admin(auth.uid()));

-- 3. Harden user_permissions RLS (only true admins can grant or modify permissions)
DROP POLICY IF EXISTS "Managers can update user permissions" ON public.user_permissions;
CREATE POLICY "Admins manage user permissions" ON public.user_permissions
    FOR ALL TO authenticated
    USING (public.is_admin(auth.uid()))
    WITH CHECK (public.is_admin(auth.uid()));

-- 4. Tighten Ownership & Read/Write RLS on Operational Tables
--    Engineers access their own records; admins retain full administrative oversight.
DROP POLICY IF EXISTS "Users read fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users update fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users delete fault analyses" ON public.fault_analyses;

CREATE POLICY "Users read own fault analyses or admin" ON public.fault_analyses
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));

CREATE POLICY "Users update own fault analyses or admin" ON public.fault_analyses
    FOR UPDATE TO authenticated
    USING (
        (auth.uid() = created_by AND public.has_permission(auth.uid(), 'edit_fault_events'))
        OR public.is_admin(auth.uid())
    )
    WITH CHECK (
        (auth.uid() = created_by AND public.has_permission(auth.uid(), 'edit_fault_events'))
        OR public.is_admin(auth.uid())
    );

CREATE POLICY "Users delete own fault analyses or admin" ON public.fault_analyses
    FOR DELETE TO authenticated
    USING (
        (
            auth.uid() = created_by
            AND (
                public.has_permission(auth.uid(), 'delete_fault_events')
                OR feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01')
            )
        )
        OR public.is_admin(auth.uid())
    );

DROP POLICY IF EXISTS "Users read fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users update fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users delete fault events" ON public.fault_events;

CREATE POLICY "Users read own fault events or admin" ON public.fault_events
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));

CREATE POLICY "Users update own fault events or admin" ON public.fault_events
    FOR UPDATE TO authenticated
    USING (
        (auth.uid() = created_by AND public.has_permission(auth.uid(), 'edit_fault_events'))
        OR public.is_admin(auth.uid())
    )
    WITH CHECK (
        (auth.uid() = created_by AND public.has_permission(auth.uid(), 'edit_fault_events'))
        OR public.is_admin(auth.uid())
    );

CREATE POLICY "Users delete own fault events or admin" ON public.fault_events
    FOR DELETE TO authenticated
    USING (
        (auth.uid() = created_by AND public.has_permission(auth.uid(), 'delete_fault_events'))
        OR public.is_admin(auth.uid())
    );

DROP POLICY IF EXISTS "Users manage own measurements" ON public.measurements;
CREATE POLICY "Users manage own measurements" ON public.measurements
    FOR ALL TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()))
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

DROP POLICY IF EXISTS "Authenticated users read audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Authenticated users insert own audit logs" ON public.audit_logs;

CREATE POLICY "Users read own audit logs or admin" ON public.audit_logs
    FOR SELECT TO authenticated
    USING (auth.uid() = actor_id OR public.is_admin(auth.uid()));

CREATE POLICY "Authenticated users insert own audit logs" ON public.audit_logs
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = actor_id);

-- Custom feeder ownership: restrict deletion/mutation to owner_id or true admin
DROP POLICY IF EXISTS "Admins can manage feeders" ON public.feeders;
DROP POLICY IF EXISTS "Users manage own custom feeders" ON public.feeders;

CREATE POLICY "Admins can manage feeders" ON public.feeders
    FOR ALL TO authenticated
    USING (public.is_admin(auth.uid()))
    WITH CHECK (public.is_admin(auth.uid()));

CREATE POLICY "Users manage own custom feeders" ON public.feeders
    FOR ALL TO authenticated
    USING (auth.uid() = owner_id AND feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01'))
    WITH CHECK (auth.uid() = owner_id AND feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01'));

DROP POLICY IF EXISTS "Users manage custom feeder components" ON public.network_components;
CREATE POLICY "Users manage custom feeder components" ON public.network_components
    FOR ALL TO authenticated
    USING (
        public.is_admin(auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.feeders f
            WHERE f.id = network_components.feeder_id
              AND f.owner_id = auth.uid()
              AND f.feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01')
        )
    )
    WITH CHECK (
        public.is_admin(auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.feeders f
            WHERE f.id = network_components.feeder_id
              AND f.owner_id = auth.uid()
              AND f.feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01')
        )
    );

-- 5. Persistent Analysis Jobs Table (replaces volatile RAM-only job tracking)
CREATE TABLE IF NOT EXISTS public.analysis_jobs (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    job_code TEXT NOT NULL UNIQUE,
    feeder_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
    current_stage INT NOT NULL DEFAULT 0,
    stages JSONB NOT NULL DEFAULT '[]'::jsonb,
    result_analysis_code TEXT,
    result_payload JSONB,
    error_message TEXT,
    created_by UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analysis_jobs_user ON public.analysis_jobs(created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_analysis_jobs_code ON public.analysis_jobs(job_code);
CREATE INDEX IF NOT EXISTS idx_fault_analyses_code ON public.fault_analyses(analysis_code);
CREATE INDEX IF NOT EXISTS idx_data_sources_feeder ON public.data_sources(feeder_code);

ALTER TABLE public.analysis_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own analysis jobs" ON public.analysis_jobs;
CREATE POLICY "Users manage own analysis jobs" ON public.analysis_jobs
    FOR ALL TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()))
    WITH CHECK (auth.uid() = created_by);
