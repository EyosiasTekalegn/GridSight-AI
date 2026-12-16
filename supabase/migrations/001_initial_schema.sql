-- ============================================================================
-- GridSight AI — Complete Supabase PostgreSQL Schema, Triggers, RLS & Seed SQL
-- Target Organization: Ethiopian Electric Utility (EEU)
-- Paste this entire script into the Supabase SQL Editor and click RUN.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. User Profiles Table
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
    email TEXT,
    full_name TEXT NOT NULL DEFAULT 'EEU Engineer',
    role TEXT NOT NULL DEFAULT 'engineer' CHECK (role IN ('engineer', 'senior_engineer', 'admin')),
    organization TEXT NOT NULL DEFAULT 'Ethiopian Electric Utility (EEU)',
    reduced_motion BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Granular User Permissions Table (Modules, KPIs, Edit, Delete, Export, Admin)
CREATE TABLE IF NOT EXISTS public.user_permissions (
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE PRIMARY KEY,
    permissions JSONB NOT NULL DEFAULT '{
        "view_dashboard": true,
        "view_network": true,
        "view_analysis": true,
        "view_events": true,
        "view_sources": true,
        "view_reports": true,
        "view_audit_log": true,
        "view_settings": true,
        "view_kpi_health": true,
        "view_kpi_feeders": true,
        "view_kpi_analyses": true,
        "view_kpi_faults": true,
        "view_kpi_latency": true,
        "run_fault_analysis": true,
        "run_opendss_sim": true,
        "upload_data_sources": true,
        "edit_fault_events": true,
        "delete_fault_events": false,
        "export_reports_pdf": true,
        "export_reports_csv": true,
        "manage_users_permissions": false
    }'::jsonb,
    updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Automatically create profile and default permissions when a new user is added
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, 'EEU Engineer'), '@', 1))
    )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.user_permissions (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 3. Feeders Table
CREATE TABLE IF NOT EXISTS public.feeders (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    feeder_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    substation TEXT NOT NULL,
    voltage_kv DECIMAL(8,3) NOT NULL DEFAULT 15.0,
    total_length_km DECIMAL(8,3) NOT NULL DEFAULT 0.0,
    model_source TEXT NOT NULL DEFAULT 'Standard Circuit Model',
    is_demonstration BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'Operational',
    owner_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Network Components Table
CREATE TABLE IF NOT EXISTS public.network_components (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    feeder_id UUID REFERENCES public.feeders(id) ON DELETE CASCADE NOT NULL,
    component_code TEXT NOT NULL,
    component_type TEXT NOT NULL CHECK (component_type IN ('substation', 'regulator', 'bus', 'line', 'load', 'junction', 'transformer')),
    from_node TEXT,
    to_node TEXT,
    voltage_kv DECIMAL(8,3),
    length_km DECIMAL(8,3),
    r1_ohm DECIMAL(10,5),
    x1_ohm DECIMAL(10,5),
    phases INT DEFAULT 3,
    line_code TEXT,
    pos_x DECIMAL(8,2) DEFAULT 0,
    pos_y DECIMAL(8,2) DEFAULT 0,
    cumulative_distance_km DECIMAL(8,3) DEFAULT 0,
    cumulative_x1_ohm DECIMAL(10,5) DEFAULT 0,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (feeder_id, component_code)
);

-- 5. Fault Analyses Table
CREATE TABLE IF NOT EXISTS public.fault_analyses (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    analysis_code TEXT NOT NULL UNIQUE,
    feeder_id UUID REFERENCES public.feeders(id) ON DELETE SET NULL,
    feeder_code TEXT NOT NULL,
    fault_detected BOOLEAN NOT NULL,
    fault_type TEXT NOT NULL,
    suspected_branch TEXT NOT NULL,
    estimated_distance_km DECIMAL(8,3),
    distance_method TEXT NOT NULL,
    ranking_score_note TEXT NOT NULL DEFAULT '',
    candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
    electrical_evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    cwt_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    engine_statuses JSONB NOT NULL DEFAULT '[]'::jsonb,
    measurement_quality JSONB NOT NULL DEFAULT '{"valid": true, "completeness_pct": 100}'::jsonb,
    duration_ms INT NOT NULL DEFAULT 0,
    data_origin TEXT NOT NULL DEFAULT 'MEASURED INPUT + ANALYTICAL ENGINE',
    created_by UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Fault Events Table
CREATE TABLE IF NOT EXISTS public.fault_events (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    event_code TEXT NOT NULL UNIQUE,
    analysis_id UUID REFERENCES public.fault_analyses(id) ON DELETE CASCADE NOT NULL,
    feeder_code TEXT NOT NULL,
    branch_name TEXT NOT NULL,
    fault_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'Critical' CHECK (severity IN ('Critical', 'Inspecting', 'Resolved', 'Normal')),
    notes TEXT,
    created_by UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Measurements Table
CREATE TABLE IF NOT EXISTS public.measurements (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    analysis_id UUID REFERENCES public.fault_analyses(id) ON DELETE CASCADE NOT NULL,
    sampling_rate_hz DECIMAL(10,2) NOT NULL DEFAULT 10000.0,
    sample_count INT NOT NULL DEFAULT 1,
    v_rms_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    i_rms_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    raw_preview JSONB NOT NULL DEFAULT '[]'::jsonb,
    quality_valid BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Data Sources Table
CREATE TABLE IF NOT EXISTS public.data_sources (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    file_name TEXT NOT NULL,
    file_type TEXT NOT NULL,
    feeder_code TEXT NOT NULL,
    rows_count INT NOT NULL DEFAULT 0,
    validation_status TEXT NOT NULL DEFAULT 'Validated',
    source_kind TEXT NOT NULL DEFAULT 'MEASURED UPLOAD',
    uploaded_by UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Reports Table
CREATE TABLE IF NOT EXISTS public.reports (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    report_code TEXT NOT NULL UNIQUE,
    analysis_id UUID REFERENCES public.fault_analyses(id) ON DELETE CASCADE NOT NULL,
    title TEXT NOT NULL,
    feeder_code TEXT NOT NULL,
    suspected_branch TEXT NOT NULL,
    estimated_distance_km DECIMAL(8,3),
    report_format TEXT NOT NULL DEFAULT 'PDF',
    summary TEXT,
    generated_by UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Audit Logs Table (Records all platform activities dynamically)
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
    actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    actor_email TEXT NOT NULL DEFAULT 'system',
    actor_name TEXT NOT NULL DEFAULT 'System',
    module TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT,
    details TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_network_components_feeder ON public.network_components(feeder_id);
CREATE INDEX IF NOT EXISTS idx_fault_analyses_user ON public.fault_analyses(created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fault_events_user ON public.fault_events(created_by, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_measurements_analysis ON public.measurements(analysis_id);
CREATE INDEX IF NOT EXISTS idx_data_sources_user ON public.data_sources(uploaded_by, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_user ON public.reports(generated_by, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs(created_at DESC);

-- Enable Row Level Security
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feeders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.network_components ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fault_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fault_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.data_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Helper check for granular JSONB user permissions
CREATE OR REPLACE FUNCTION public.has_permission(uid UUID, perm_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles p WHERE p.id = uid AND p.role = 'admin'
    ) OR EXISTS (
        SELECT 1 FROM public.user_permissions up
        WHERE up.user_id = uid AND COALESCE((up.permissions->>perm_key)::boolean, false) = true
    );
$$;

-- Helper check for users allowed to manage users & permissions
CREATE OR REPLACE FUNCTION public.can_manage_users(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.has_permission(uid, 'manage_users_permissions');
$$;

-- Drop existing policies safely before recreating
DROP POLICY IF EXISTS "Users can read own profile or managers read all" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users read own permissions or managers read all" ON public.user_permissions;
DROP POLICY IF EXISTS "Managers can update user permissions" ON public.user_permissions;
DROP POLICY IF EXISTS "Authenticated users can read feeders" ON public.feeders;
DROP POLICY IF EXISTS "Admins can manage feeders" ON public.feeders;
DROP POLICY IF EXISTS "Authenticated users can read network components" ON public.network_components;
DROP POLICY IF EXISTS "Users manage own fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users read fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users insert fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users update fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users delete fault analyses" ON public.fault_analyses;
DROP POLICY IF EXISTS "Users manage own fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users read fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users insert fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users update fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users delete fault events" ON public.fault_events;
DROP POLICY IF EXISTS "Users manage own measurements" ON public.measurements;
DROP POLICY IF EXISTS "Users manage own data sources" ON public.data_sources;
DROP POLICY IF EXISTS "Users manage own reports" ON public.reports;
DROP POLICY IF EXISTS "Authenticated users read audit logs" ON public.audit_logs;
DROP POLICY IF EXISTS "Authenticated users insert own audit logs" ON public.audit_logs;

CREATE POLICY "Users can read own profile or managers read all" ON public.profiles
    FOR SELECT TO authenticated
    USING (auth.uid() = id OR public.can_manage_users(auth.uid()));

CREATE POLICY "Users can insert own profile" ON public.profiles
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON public.profiles
    FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE POLICY "Users read own permissions or managers read all" ON public.user_permissions
    FOR SELECT TO authenticated
    USING (auth.uid() = user_id OR public.can_manage_users(auth.uid()));

CREATE POLICY "Managers can update user permissions" ON public.user_permissions
    FOR ALL TO authenticated
    USING (public.can_manage_users(auth.uid()))
    WITH CHECK (public.can_manage_users(auth.uid()));

CREATE POLICY "Authenticated users can read feeders" ON public.feeders
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Admins can manage feeders" ON public.feeders
    FOR ALL TO authenticated
    USING (public.can_manage_users(auth.uid()))
    WITH CHECK (public.can_manage_users(auth.uid()));

CREATE POLICY "Authenticated users can read network components" ON public.network_components
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Users read fault analyses" ON public.fault_analyses
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.has_permission(auth.uid(), 'view_events'));

CREATE POLICY "Users insert fault analyses" ON public.fault_analyses
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = created_by AND public.has_permission(auth.uid(), 'run_fault_analysis'));

CREATE POLICY "Users update fault analyses" ON public.fault_analyses
    FOR UPDATE TO authenticated
    USING ((auth.uid() = created_by OR public.can_manage_users(auth.uid())) AND public.has_permission(auth.uid(), 'edit_fault_events'))
    WITH CHECK (public.has_permission(auth.uid(), 'edit_fault_events'));

CREATE POLICY "Users delete fault analyses" ON public.fault_analyses
    FOR DELETE TO authenticated
    USING ((auth.uid() = created_by OR public.can_manage_users(auth.uid())) AND public.has_permission(auth.uid(), 'delete_fault_events'));

CREATE POLICY "Users read fault events" ON public.fault_events
    FOR SELECT TO authenticated
    USING (auth.uid() = created_by OR public.has_permission(auth.uid(), 'view_events'));

CREATE POLICY "Users insert fault events" ON public.fault_events
    FOR INSERT TO authenticated
    WITH CHECK (auth.uid() = created_by);

CREATE POLICY "Users update fault events" ON public.fault_events
    FOR UPDATE TO authenticated
    USING ((auth.uid() = created_by OR public.can_manage_users(auth.uid())) AND public.has_permission(auth.uid(), 'edit_fault_events'));

CREATE POLICY "Users delete fault events" ON public.fault_events
    FOR DELETE TO authenticated
    USING ((auth.uid() = created_by OR public.can_manage_users(auth.uid())) AND public.has_permission(auth.uid(), 'delete_fault_events'));

CREATE POLICY "Users manage own measurements" ON public.measurements
    FOR ALL TO authenticated
    USING (auth.uid() = created_by OR public.can_manage_users(auth.uid()))
    WITH CHECK (auth.uid() = created_by);

CREATE POLICY "Users manage own data sources" ON public.data_sources
    FOR ALL TO authenticated
    USING (auth.uid() = uploaded_by OR public.can_manage_users(auth.uid()))
    WITH CHECK (auth.uid() = uploaded_by);

CREATE POLICY "Users manage own reports" ON public.reports
    FOR ALL TO authenticated
    USING (auth.uid() = generated_by OR public.can_manage_users(auth.uid()))
    WITH CHECK (auth.uid() = generated_by);

CREATE POLICY "Authenticated users read audit logs" ON public.audit_logs
    FOR SELECT TO authenticated USING (true);

CREATE POLICY "Authenticated users insert own audit logs" ON public.audit_logs
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = actor_id OR actor_id IS NULL);

-- Seed Standard Reference Feeders
INSERT INTO public.feeders (feeder_code, name, substation, voltage_kv, total_length_km, model_source, is_demonstration, status)
VALUES
    ('IEEE-13', 'IEEE 13-Node Test Feeder (4.16 kV)', 'SourceBus 115kV', 4.16, 2.28, 'OpenDSS Standard IEEE Distribution Circuit', FALSE, 'Operational'),
    ('EEU-AA-F01', 'EEU Reference Feeder F01 — Addis Central (15 kV)', 'Addis Central Sub 33/15kV', 15.0, 12.30, 'Reference Topology Fixture (Not Live SCADA)', TRUE, 'Operational')
ON CONFLICT (feeder_code) DO NOTHING;
