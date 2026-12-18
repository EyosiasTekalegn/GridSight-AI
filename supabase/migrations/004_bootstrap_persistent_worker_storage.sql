-- ============================================================================
-- GridSight AI — First-Admin Safe Bootstrap, Trigger Fix, Storage RLS & Worker Queue
-- Migration: 004_bootstrap_persistent_worker_storage.sql
-- Run in Supabase SQL Editor AFTER 001, 002, and 003. Non-destructive.
-- ============================================================================

-- 1. Enforce strict administrator check (cannot be bypassed by JSONB flags alone)
CREATE OR REPLACE FUNCTION public.can_manage_users(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
    SELECT public.is_admin(uid);
$$;

-- 2. Fix profile role-protection trigger so:
--    - Trusted SQL Editor / DB owner ('postgres', 'supabase_admin') or service_role can assign roles
--    - Existing authenticated admins can manage other users' roles
--    - Normal authenticated users CANNOT insert or update their own role to 'admin'
CREATE OR REPLACE FUNCTION public.prevent_profile_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
    caller_id UUID := auth.uid();
    is_trusted_db_session BOOLEAN := (
        current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin')
        OR session_user IN ('postgres', 'supabase_admin')
        OR jwt_role = 'service_role'
    );
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NOT is_trusted_db_session AND (caller_id IS NULL OR NOT public.is_admin(caller_id)) THEN
            NEW.role := 'engineer';
        END IF;
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            IF NOT is_trusted_db_session AND (caller_id IS NULL OR NOT public.is_admin(caller_id)) THEN
                RAISE EXCEPTION 'Unauthorized role change: only an administrator can assign or modify user roles.';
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
ALTER TABLE public.profiles ENABLE TRIGGER trg_prevent_profile_role_escalation;

-- 3. Safe One-Time First-Administrator Bootstrap Function
--    Only executable by project DB owner (SQL Editor) or backend service_role — NEVER by anon/authenticated users.
CREATE OR REPLACE FUNCTION public.bootstrap_first_admin(target_user_id UUID)
RETURNS TABLE(user_id UUID, email TEXT, assigned_role TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    existing_admin_count INT;
    auth_email TEXT;
    auth_name TEXT;
BEGIN
    SELECT COUNT(*) INTO existing_admin_count
    FROM public.profiles
    WHERE role = 'admin';

    IF existing_admin_count > 0 THEN
        RAISE EXCEPTION 'An administrator already exists (%). Use the admin portal to manage additional accounts.', existing_admin_count;
    END IF;

    SELECT u.email, COALESCE(u.raw_user_meta_data->>'full_name', split_part(COALESCE(u.email, 'GridSight Admin'), '@', 1))
    INTO auth_email, auth_name
    FROM auth.users u
    WHERE u.id = target_user_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Verified auth.users record not found for UUID %.', target_user_id;
    END IF;

    INSERT INTO public.profiles (id, email, full_name, role)
    VALUES (target_user_id, auth_email, auth_name, 'admin')
    ON CONFLICT (id) DO UPDATE
        SET role = 'admin',
            email = COALESCE(public.profiles.email, EXCLUDED.email),
            updated_at = NOW();

    INSERT INTO public.user_permissions (user_id, permissions, updated_by, updated_at)
    VALUES (
        target_user_id,
        jsonb_build_object(
            'view_dashboard', true,
            'view_network', true,
            'view_analysis', true,
            'view_events', true,
            'view_sources', true,
            'view_reports', true,
            'view_audit_log', true,
            'view_settings', true,
            'view_kpi_health', true,
            'view_kpi_feeders', true,
            'view_kpi_analyses', true,
            'view_kpi_faults', true,
            'view_kpi_latency', true,
            'run_fault_analysis', true,
            'run_opendss_sim', true,
            'upload_data_sources', true,
            'edit_fault_events', true,
            'delete_fault_events', true,
            'export_reports_pdf', true,
            'export_reports_csv', true,
            'manage_users_permissions', true
        ),
        target_user_id,
        NOW()
    )
    ON CONFLICT (user_id) DO UPDATE
        SET permissions = public.user_permissions.permissions
                || jsonb_build_object('manage_users_permissions', true, 'delete_fault_events', true),
            updated_by = target_user_id,
            updated_at = NOW();

    INSERT INTO public.audit_logs (actor_id, actor_email, actor_name, module, action, target_id, details)
    VALUES (
        target_user_id,
        COALESCE(auth_email, 'admin'),
        auth_name,
        'Settings',
        'FIRST_ADMIN_BOOTSTRAPPED',
        target_user_id::text,
        'First administrator account securely assigned via trusted bootstrap procedure.'
    );

    RETURN QUERY SELECT target_user_id, auth_email, 'admin'::text;
END;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_first_admin(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin(UUID) TO service_role;

-- 4. Durable Background Job Queue Columns, Locks, Retries & Idempotency
ALTER TABLE public.analysis_jobs
    ADD COLUMN IF NOT EXISTS request_payload JSONB,
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
    ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS max_attempts INT NOT NULL DEFAULT 3,
    ADD COLUMN IF NOT EXISTS locked_by TEXT,
    ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS heartbeat_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS failed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_analysis_jobs_queue
    ON public.analysis_jobs (status, locked_at, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_analysis_jobs_idempotency
    ON public.analysis_jobs (created_by, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Ensure users cannot claim/lock arbitrary columns or forge other users' jobs via direct client RLS
DROP POLICY IF EXISTS "Users manage own analysis jobs" ON public.analysis_jobs;
DROP POLICY IF EXISTS "Users read own analysis jobs or admin" ON public.analysis_jobs;
DROP POLICY IF EXISTS "Users enqueue own analysis jobs" ON public.analysis_jobs;
DROP POLICY IF EXISTS "Users update own analysis jobs or admin" ON public.analysis_jobs;

CREATE POLICY "Users read own analysis jobs or admin" ON public.analysis_jobs
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));

CREATE POLICY "Users enqueue own analysis jobs" ON public.analysis_jobs
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = created_by AND public.has_permission(auth.uid(), 'run_fault_analysis'));

CREATE POLICY "Users update own analysis jobs or admin" ON public.analysis_jobs
    FOR UPDATE TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()))
    WITH CHECK (auth.uid() = created_by OR public.is_admin(auth.uid()));

-- 5. Atomic Worker Queue Recovery & Claim Functions (SKIP LOCKED prevents duplicate execution)
CREATE OR REPLACE FUNCTION public.requeue_stale_analysis_jobs(p_stale_after_seconds INT DEFAULT 180)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    recovered_count INT := 0;
    failed_count INT := 0;
    cutoff TIMESTAMPTZ := NOW() - make_interval(secs => GREATEST(30, p_stale_after_seconds));
BEGIN
    UPDATE public.analysis_jobs
    SET status = 'queued',
        locked_by = NULL,
        locked_at = NULL,
        heartbeat_at = NULL,
        error_message = 'Recovered abandoned job after worker timeout; re-queued automatically.',
        updated_at = NOW()
    WHERE status = 'running'
      AND COALESCE(heartbeat_at, locked_at, updated_at) < cutoff
      AND attempts < max_attempts;
    GET DIAGNOSTICS recovered_count = ROW_COUNT;

    UPDATE public.analysis_jobs
    SET status = 'failed',
        locked_by = NULL,
        locked_at = NULL,
        failed_at = NOW(),
        error_message = 'Job exceeded maximum worker retry attempts after interruption.',
        updated_at = NOW()
    WHERE status = 'running'
      AND COALESCE(heartbeat_at, locked_at, updated_at) < cutoff
      AND attempts >= max_attempts;
    GET DIAGNOSTICS failed_count = ROW_COUNT;

    RETURN recovered_count + failed_count;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_stale_analysis_jobs(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_stale_analysis_jobs(INT) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_next_analysis_job(
    p_worker_id TEXT,
    p_stale_after_seconds INT DEFAULT 180
)
RETURNS SETOF public.analysis_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    claimed_row public.analysis_jobs%ROWTYPE;
BEGIN
    PERFORM public.requeue_stale_analysis_jobs(p_stale_after_seconds);

    WITH next_job AS (
        SELECT id
        FROM public.analysis_jobs
        WHERE status = 'queued'
          AND attempts < max_attempts
          AND request_payload IS NOT NULL
        ORDER BY created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
    )
    UPDATE public.analysis_jobs j
    SET status = 'running',
        attempts = j.attempts + 1,
        locked_by = p_worker_id,
        locked_at = NOW(),
        heartbeat_at = NOW(),
        started_at = COALESCE(j.started_at, NOW()),
        updated_at = NOW()
    FROM next_job
    WHERE j.id = next_job.id
    RETURNING j.* INTO claimed_row;

    IF claimed_row.id IS NOT NULL THEN
        RETURN NEXT claimed_row;
    END IF;
    RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_analysis_job(TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_analysis_job(TEXT, INT) TO service_role;

-- 6. Storage Bucket & Folder-Ownership RLS for Uploaded Measurement Files
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        INSERT INTO storage.buckets (id, name, public)
        VALUES ('measurement-uploads', 'measurement-uploads', false)
        ON CONFLICT (id) DO UPDATE SET public = false;
    END IF;

    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
        DROP POLICY IF EXISTS "Users upload own measurement files" ON storage.objects;
        DROP POLICY IF EXISTS "Users read own measurement files or admin" ON storage.objects;
        DROP POLICY IF EXISTS "Users delete own measurement files or admin" ON storage.objects;

        CREATE POLICY "Users upload own measurement files" ON storage.objects
            FOR INSERT TO authenticated
            WITH CHECK (
                bucket_id = 'measurement-uploads'
                AND (storage.foldername(name))[1] = auth.uid()::text
            );

        CREATE POLICY "Users read own measurement files or admin" ON storage.objects
            FOR SELECT TO authenticated
            USING (
                bucket_id = 'measurement-uploads'
                AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin(auth.uid()))
            );

        CREATE POLICY "Users delete own measurement files or admin" ON storage.objects
            FOR DELETE TO authenticated
            USING (
                bucket_id = 'measurement-uploads'
                AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin(auth.uid()))
            );
    END IF;
EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping storage.objects policy setup (run as Supabase storage owner if needed).';
END $$;
