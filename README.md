# GridSight AI — Electrical Intelligence Platform

**Intelligent Electrical Distribution Fault Detection, Classification and Location Platform** built for the **Ethiopian Electric Utility (EEU)** on top of the FLITC-application research foundation.

---

## Architecture Overview

- **Frontend (`/`)**: React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide Icons, SheetJS (`xlsx`), jsPDF, Supabase Auth/Client. Deployed on **Vercel**.
- **Backend (`/backend`)**: Python 3.11, FastAPI, NumPy, SciPy, Pandas, NetworkX, OpenDSSDirect.py, Pydantic v2. Deployed on **Render**.
- **Database & Auth (`/supabase`)**: Supabase PostgreSQL with Row Level Security (RLS).

---

## Supabase Database Setup (Required)

1. Open your Supabase project dashboard and navigate to **SQL Editor**.
2. Execute the versioned migration files in exact order:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_custom_network_models.sql`
   - `supabase/migrations/003_security_persistence_hardening.sql`
   - `supabase/migrations/004_bootstrap_persistent_worker_storage.sql`
   - `supabase/migrations/005_opendss_simulations_persistence.sql`
3. This creates and protects all platform tables and buckets with UUID keys, anti-role-escalation triggers, idempotent worker job queues, storage path isolation, and strict Row Level Security policies:
   - `public.profiles`
   - `public.user_permissions`
   - `public.feeders`
   - `public.network_components`
   - `public.fault_analyses`
   - `public.fault_events`
   - `public.measurements`
   - `public.data_sources`
   - `public.reports`
   - `public.analysis_jobs`
   - `public.opendss_simulations`
   - `public.audit_logs`
   - `storage.objects` (`measurement-uploads` private bucket isolated by user UUID prefix)
4. **Safe One-Time First Administrator Bootstrap (Exact Procedure)**:
   - First, sign up or create your initial user account in Supabase (**Authentication → Users**).
   - Copy that user's **UUID** (`User UID`, e.g., `00000000-0000-0000-0000-000000000000`).
   - Open **Supabase SQL Editor** (running as the trusted database owner) and run once:
     ```sql
     SELECT * FROM public.bootstrap_first_admin('00000000-0000-0000-0000-000000000000'::uuid);
     ```
   - `bootstrap_first_admin` raises an exception if an administrator already exists (one-time only), revokes `PUBLIC`/`anon`/`authenticated` execution, keeps `trg_prevent_profile_role_escalation` permanently enabled, and automatically seeds full administrator flags in `public.user_permissions`.
   - Once bootstrapped, sign in as that administrator and create/manage additional engineers inside **Settings → Users & Permissions**.

---

## Environment Variables

### Frontend (Vercel / Vite)
- `VITE_API_BASE_URL` — Public URL of the FastAPI backend (e.g. `https://gridsight-ai-backend.onrender.com`)
- `VITE_SUPABASE_URL` — Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase public publishable/anon key (`sb_publishable_...`)

### Backend & Worker (Render / FastAPI)
- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_PUBLISHABLE_KEY` — Supabase public key (`sb_publishable_...`) used alongside each user's Bearer JWT for RLS-protected operations
- `SUPABASE_SECRET_KEY` — Server-side Supabase secret key (`sb_secret_...` or legacy service role key). Passed in the `apikey` header / `SyncClientOptions` ONLY—never sent as a user Bearer JWT and never exposed to the frontend
- `SUPABASE_JWT_SECRET` — Supabase Project JWT Secret (**Settings → API → JWT Settings**) for fail-closed HS256 JWT verification (ES256/RS256 tokens verify via JWKS / Supabase Auth API)
- `CORS_ORIGINS` — Comma-separated allowed origins (e.g. `https://gridsight-ai.vercel.app,http://localhost:3000`)
- `FRONTEND_URL` — Primary frontend URL (`https://gridsight-ai.vercel.app`)
- `JOB_WORKER_MODE` — `inline` (default, runs async background tasks in API while saving job progress to PostgreSQL) or `worker` (API enqueues jobs to PostgreSQL for `gridsight-ai-worker` to claim atomically via `FOR UPDATE SKIP LOCKED`)
- `WORKER_POLL_INTERVAL_SECONDS` — Worker poll interval (default `2.0`)
- `WORKER_STALE_JOB_SECONDS` — Stale lock recovery threshold (default `180`)
- `ENVIRONMENT` — `production` or `development`
- `LOG_LEVEL` — `INFO`

---

## Engineering Status & Research Artifacts

- **Electrical Signal & Impedance Locator**: Computes three-phase RMS magnitudes, fundamental phasor angles via least-squares DFT (when time-series waveforms are provided), Fortescue symmetrical components (`V0/V1/V2`, `I0/I1/I2`), complex loop apparent reactance (`V1/I1`, `Vp/(Ip + k0*3I0)`, line-to-line `(Vp-Vq)/(Ip-Iq)`), Morlet CWT energy, and Exact Dynamic Mode Decomposition (SVD-DMD) features alongside branch ranking without modulo wrapping.
- **OpenDSS Simulation**: Uses `OpenDSSDirect.py` on `backend/circuits/IEEE13Nodeckt.dss` with distinct verified OpenDSS `Fault` element configurations (`SLG`, ungrounded `LL` `Bus1=bus.p1 Bus2=bus.p2`, `DLG`, `3PH`), phase-node existence checks, configurable measurement bus/element, and physical branch splitting across candidate feeders. If OpenDSS is unavailable, the backend reports unavailability cleanly without synthetic fallback.
- **FLITC Integration**: Preserves original MIT `LICENSE` and research citation (`Rizeakos et al., Applied Energy 2023`). The original FLITC CNN training scripts (`Dataset_Creation/`, `Hyperparameter_Tuning/`), IEEE-123 dataset files, and trained neural weights (`.h5`/`.keras`/`.pt`/`.onnx`) are not bundled in this repository; `flitc_bridge.py` runs CWT + Exact DMD feature extraction cleanly, `flitc_training.py` provides an OpenDSS CWT dataset preparation scaffold, and neural CNN weights are honestly reported as unavailable until imported.

---

## Deployment Configuration

### Vercel (Frontend — `https://gridsight-ai.vercel.app/`)
- **Root Directory**: `./`
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **SPA Routing**: Configured via `vercel.json`

### Render (Backend API + Worker Blueprint)
- **Web Service (`gridsight-ai-backend`)**:
  - **Root Directory**: `backend`
  - **Build Command**: `pip install -r requirements.txt`
  - **Start Command**: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
  - **Health Check Path**: `/api/health`
- **Background Worker (`gridsight-ai-worker`)**:
  - **Root Directory**: `backend`
  - **Build Command**: `pip install -r requirements.txt`
  - **Start Command**: `python -m app.worker`
  - Set `JOB_WORKER_MODE=worker` on the web service when using the dedicated worker service.
- **Blueprint**: `render.yaml`

---

## Original FLITC Research Attribution (Preserved)

Please cite the foundational research paper:

V. Rizeakos, A. Bachoumis, N. Andriopoulos, M. Birbas, A. Birbas,
*Deep learning-based application for fault location identification and type classification in active distribution grids*,
Applied Energy, Volume 338, 2023, 120932, ISSN 0306-2619,
https://doi.org/10.1016/j.apenergy.2023.120932.
(https://www.sciencedirect.com/science/article/pii/S0306261923002969)

> **Abstract**: The high penetration of distributed energy resources, especially weather-dependent sources, even at the edge of the distribution grids, has increased the power system uncertainties and drastically shifted the operational status quo for the system operators. For the operators to ensure the uninterrupted electricity supply of the end-consumers, the fast and accurate response to fault events is of critical importance. This paper proposes a data-driven fault location identification and types classification application based on the continuous wavelet transformation and convolutional neural networks optimally configured through Bayesian optimization.
