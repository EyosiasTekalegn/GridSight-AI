-- ============================================================================
-- GridSight AI — Custom Network Model RLS & Cascade Support Migration
-- Run this script in the Supabase SQL Editor after 001_initial_schema.sql.
-- ============================================================================

-- 1. Allow authenticated users to create, update, and delete their own custom feeders
--    Built-in reference feeders (IEEE-13, EEU-AA-F01) have owner_id IS NULL and remain protected.
DROP POLICY IF EXISTS "Admins can manage feeders" ON public.feeders;
DROP POLICY IF EXISTS "Users manage own custom feeders" ON public.feeders;

CREATE POLICY "Admins can manage feeders" ON public.feeders
    FOR ALL TO authenticated
    USING (public.can_manage_users(auth.uid()))
    WITH CHECK (public.can_manage_users(auth.uid()));

CREATE POLICY "Users manage own custom feeders" ON public.feeders
    FOR ALL TO authenticated
    USING (auth.uid() = owner_id AND feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01'))
    WITH CHECK (auth.uid() = owner_id AND feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01'));

-- 2. Allow authenticated users to insert/update/delete network_components for their own custom feeders
DROP POLICY IF EXISTS "Users manage custom feeder components" ON public.network_components;

CREATE POLICY "Users manage custom feeder components" ON public.network_components
    FOR ALL TO authenticated
    USING (
        public.can_manage_users(auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.feeders f
            WHERE f.id = network_components.feeder_id
              AND f.owner_id = auth.uid()
              AND f.feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01')
        )
    )
    WITH CHECK (
        public.can_manage_users(auth.uid())
        OR EXISTS (
            SELECT 1
            FROM public.feeders f
            WHERE f.id = network_components.feeder_id
              AND f.owner_id = auth.uid()
              AND f.feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01')
        )
    );

-- 3. Allow deleting fault_analyses linked to a user's custom feeder during cascade deletion
DROP POLICY IF EXISTS "Users delete fault analyses" ON public.fault_analyses;

CREATE POLICY "Users delete fault analyses" ON public.fault_analyses
    FOR DELETE TO authenticated
    USING (
        (
            (auth.uid() = created_by OR public.can_manage_users(auth.uid()))
            AND public.has_permission(auth.uid(), 'delete_fault_events')
        )
        OR (
            auth.uid() = created_by
            AND feeder_code NOT IN ('IEEE-13', 'EEU-AA-F01')
        )
    );

-- 4. Index feeders by owner_id and feeder_code for fast custom model lookups
CREATE INDEX IF NOT EXISTS idx_feeders_owner_code ON public.feeders(owner_id, feeder_code);
