# PointTaker Frontend

React + Vite frontend for PointTaker.

## Environment

Copy `.env.example` to `.env` and set values:

```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your_anon_key_here
VITE_API_BASE_URL=/api
```

Notes:
- In local dev, `/api` uses the Vite proxy to `http://localhost:8001`.
- In production, set `VITE_API_BASE_URL` to your backend URL, for example `https://api.yourdomain.com/api`.

## Run

```
npm install
npm run dev
```

## Backend + DB setup

1. Start backend from `web/backend` (FastAPI on `:8001`).
2. Create Supabase table and policies by running SQL from `web/backend/sql/meetings_schema.sql`.
3. Ensure backend `.env` has `GROQ_API_KEY` and `CORS_ORIGINS=http://localhost:5173`.

## Feature flow

- Upload page calls:
	- `POST /api/transcribe`
	- `POST /api/generate-notes`
- Result is saved to Supabase `meetings` table.
- Dashboard and Meeting Detail read records scoped to current authenticated user.
