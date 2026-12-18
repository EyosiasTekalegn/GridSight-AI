-- ============================================================================
-- GridSight AI — Fault Analyses, Events & Reports Consistency Fix
-- Migration: 006_fault_events_rls_fix.sql
-- Run in Supabase SQL Editor AFTER 001–005. Non-destructive.
-- ============================================================================

-- 1. Allow authenticated users to persist fault analyses from BOTH
--    manual Fault Analysis (run_fault_analysis) AND Measurement File Upload (upload_data_sources).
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

-- 2. Ensure users can read & insert their own fault_events cleanly, and admins can read all
DROP POLICY IF EXISTS "Users read own fault events or admin" ON public.fault_events;
CREATE POLICY "Users read own fault events or admin" ON public.fault_events
    FOR SELECT TO authenticated
    USING (
        auth.uid() = created_by
        OR public.is_admin(auth.uid())
        OR public.has_permission(auth.uid(), 'view_events')
    );

DROP POLICY IF EXISTS "Users read own fault analyses or admin" ON public.fault_analyses;
CREATE POLICY "Users read own fault analyses or admin" ON public.fault_analyses
    FOR SELECT TO authenticated
    USING (
        auth.uid() = created_by
        OR public.is_admin(auth.uid())
    );

-- 3. Backfill any fault_analyses rows that lack a matching fault_events row
INSERT INTO public.fault_events (
    event_code,
    analysis_id,
    feeder_code,
    branch_name,
    fault_type,
    severity,
    created_by,
    occurred_at
)
SELECT
    'EVT-' || substring(fa.analysis_code from 5),
    fa.id,
    fa.feeder_code,
    fa.suspected_branch,
    fa.fault_type,
    CASE WHEN fa.fault_detected THEN 'Critical' ELSE 'Normal' END,
    fa.created_by,
    fa.created_at
FROM public.fault_analyses fa
WHERE NOT EXISTS (
    SELECT 1
    FROM public.fault_events fe
    WHERE fe.analysis_id = fa.id
)
ON CONFLICT (event_code) DO NOTHING;

-- 4. Backfill any fault_analyses rows that lack a matching reports row
INSERT INTO public.reports (
    report_code,
    analysis_id,
    title,
    feeder_code,
    suspected_branch,
    estimated_distance_km,
    generated_by,
    created_at
)
SELECT
    'RPT-' || substring(fa.analysis_code from 5),
    fa.id,
    fa.feeder_code || ' — ' || fa.fault_type,
    fa.feeder_code,
    fa.suspected_branch,
    fa.estimated_distance_km,
    fa.created_by,
    fa.created_at
FROM public.fault_analyses fa
WHERE NOT EXISTS (
    SELECT 1
    FROM public.reports r
    WHERE r.analysis_id = fa.id
)
ON CONFLICT (report_code) DO NOTHING;
