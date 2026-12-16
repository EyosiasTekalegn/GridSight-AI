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
2. Execute the migration file in exact order:
   - `supabase/migrations/001_initial_schema.sql`
3. This creates the following tables with UUID keys, indexes, and strict Row Level Security policies:
   - `public.profiles`
   - `public.feeders`
   - `public.network_components`
   - `public.fault_analyses`
   - `public.fault_events`
   - `public.measurements`
   - `public.data_sources`
   - `public.reports`
4. Ensure Email/Password authentication is enabled under **Authentication → Providers** in Supabase.

---

## Environment Variables

### Frontend (Vercel / Vite)
- `VITE_API_BASE_URL` — Public URL of the FastAPI backend (e.g. `https://gridsight-ai-backend.onrender.com`)
- `VITE_SUPABASE_URL` — Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase anon/publishable browser key

### Backend (Render / FastAPI)
- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_PUBLISHABLE_KEY` — Supabase publishable key
- `SUPABASE_SECRET_KEY` — Optional server-side service role key (NEVER expose to frontend)
- `CORS_ORIGINS` — Comma-separated allowed origins (e.g. `https://gridsight-ai.vercel.app`)
- `FRONTEND_URL` — Primary frontend URL
- `ENVIRONMENT` — `production` or `development`
- `LOG_LEVEL` — `INFO`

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
