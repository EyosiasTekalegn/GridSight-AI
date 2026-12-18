-- ============================================================================
-- GridSight AI — Dynamic OpenDSS Power Flow Simulation Persistence & RLS
-- Migration: 005_opendss_simulations_persistence.sql
-- Run in Supabase SQL Editor AFTER 001–004. Non-destructive.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.opendss_simulations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    simulation_code TEXT UNIQUE NOT NULL,
    feeder_code TEXT NOT NULL,
    circuit_id TEXT NOT NULL,
    fault_bus TEXT NOT NULL,
    fault_line TEXT,
    fault_location_pu DOUBLE PRECISION,
    fault_type TEXT NOT NULL,
    fault_spec TEXT,
    fault_resistance_ohm DOUBLE PRECISION NOT NULL,
    measurement_bus TEXT,
    measurement_element TEXT,
    converged BOOLEAN NOT NULL DEFAULT false,
    pre_fault_min_pu DOUBLE PRECISION,
    post_fault_min_pu DOUBLE PRECISION,
    fault_current_amps JSONB,
    feeder_head_current_amps JSONB,
    measured_bus_pu JSONB,
    bus_voltages JSONB NOT NULL DEFAULT '[]'::jsonb,
    error_message TEXT,
    data_origin TEXT NOT NULL DEFAULT 'Power Flow Simulation',
    created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opendss_simulations_created_by
    ON public.opendss_simulations (created_by, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_opendss_simulations_feeder_code
    ON public.opendss_simulations (feeder_code, created_at DESC);

ALTER TABLE public.opendss_simulations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own opendss simulations or admin" ON public.opendss_simulations;
DROP POLICY IF EXISTS "Users insert own opendss simulations" ON public.opendss_simulations;
DROP POLICY IF EXISTS "Users delete own opendss simulations or admin" ON public.opendss_simulations;

CREATE POLICY "Users read own opendss simulations or admin" ON public.opendss_simulations
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));

CREATE POLICY "Users insert own opendss simulations" ON public.opendss_simulations
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = created_by AND public.has_permission(auth.uid(), 'run_opendss_sim'));

CREATE POLICY "Users delete own opendss simulations or admin" ON public.opendss_simulations
    FOR DELETE TO authenticated
    USING (auth.uid() = created_by OR public.is_admin(auth.uid()));
