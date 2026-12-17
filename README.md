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
3. This creates and protects all platform tables with UUID keys, anti-role-escalation triggers, indexes, and strict Row Level Security policies:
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
   - `public.audit_logs`
4. Ensure Email/Password authentication is enabled under **Authentication → Providers** in Supabase, and assign at least one administrator account via SQL (`UPDATE public.profiles SET role = 'admin' WHERE email = '...';`).

---

## Environment Variables

### Frontend (Vercel / Vite)
- `VITE_API_BASE_URL` — Public URL of the FastAPI backend (e.g. `https://gridsight-ai-backend.onrender.com`)
- `VITE_SUPABASE_URL` — Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase anon/publishable browser key

### Backend (Render / FastAPI)
- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_PUBLISHABLE_KEY` — Supabase publishable key
- `SUPABASE_SECRET_KEY` — Server-side Supabase service role key (NEVER expose to frontend)
- `SUPABASE_JWT_SECRET` — Supabase Project JWT Secret (**Settings → API → JWT Settings**) for fail-closed HS256 JWT verification (ES256/RS256 tokens also verify via JWKS)
- `CORS_ORIGINS` — Comma-separated allowed origins (e.g. `https://gridsight-ai.vercel.app,http://localhost:3000`)
- `FRONTEND_URL` — Primary frontend URL
- `ENVIRONMENT` — `production` or `development`
- `LOG_LEVEL` — `INFO`

---

## Engineering Status & Research Artifacts

- **Electrical Signal & Impedance Locator**: Computes three-phase RMS magnitudes, fundamental phasor angles via least-squares DFT (when time-series waveforms are provided), Fortescue symmetrical components (`V0/V1/V2`, `I0/I1/I2`), Morlet CWT energy, and Exact Dynamic Mode Decomposition (SVD-DMD) features alongside apparent fault-loop impedance branch ranking.
- **OpenDSS Simulation**: Uses `OpenDSSDirect.py` on `backend/app/circuits/IEEE13Nodeckt.dss` to simulate faults across candidate feeder buses and match post-fault per-unit bus voltage sags and currents. If OpenDSS is unavailable in a host environment, the backend honestly reports unavailability rather than substituting synthetic simulation outputs.
- **FLITC Integration**: Preserves original MIT `LICENSE` and research citation (`Rizeakos et al., Applied Energy 2023`). The original FLITC CNN training scripts (`Dataset_Creation/`, `Hyperparameter_Tuning/`), IEEE-123 dataset files, and trained neural weights (`.h5`/`.keras`/`.pt`/`.onnx`) are not bundled in this repository; `flitc_bridge.py` runs CWT + Exact DMD feature extraction cleanly and flags neural CNN weights as unavailable until imported.

---

## Deployment Configuration

### Vercel (Frontend)
- **Root Directory**: `./`
- **Build Command**: `npm run build`
- **Output Directory**: `dist`
- **SPA Routing**: Configured via `vercel.json`

### Render (Backend)
- **Root Directory**: `backend`
- **Build Command**: `pip install -r requirements.txt`
- **Start Command**: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- **Health Check Path**: `/api/health`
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
