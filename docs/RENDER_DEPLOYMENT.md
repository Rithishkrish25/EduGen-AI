# EduGen AI — Backend on Render (free tier)

The frontend stays on Vercel (`https://edu-gen-ai-cyan.vercel.app`).
This deploys only the Express backend + a free Render PostgreSQL,
using the Blueprint in `render.yaml` at the repo root. Nothing here
has been deployed yet — applying the Blueprint is the owner's step.

## What boots, in order

`npm start` → `node dist/scripts/start.js`:

1. **Migrations** — `database/*.sql` (001–029) then
   `backend/migrations/*.sql`, tracked in `schema_migrations`,
   advisory-locked, each file in its own transaction. Re-runs skip
   applied files. (`rootDir: backend` still clones the whole repo,
   so `../database` exists; the runner fails loudly if it doesn't.)
2. **Seed** (idempotent, advisory-locked) — departments
   AIDS/CSE/ECE/IT, current academic year, semesters 1–8, and
   AD3501 Deep Learning (AIDS, semester 5) with 5 units, topics and
   CO1–CO5. Set `SEED_ON_START=false` to skip this step.
3. **Server** — binds `0.0.0.0:$PORT` (PORT injected by Render).
   Health: `GET /api/health` (honest DB/AI/storage status, 503 when
   the DB is unreachable). CORS allows `FRONTEND_URL` plus localhost
   dev origins, with credentials.

If migrations or seed fail, the process exits non-zero instead of
serving a broken API; check the Render logs for the reason.

## First admin — two ways, pick one

- **Setup endpoint (recommended):** leave `SEED_ADMIN_*` empty.
  After deploy, `GET /api/auth/setup-status` returns
  `{ adminExists: false, setupRequired: true }`; create the admin
  with `POST /api/auth/setup-admin` `{ fullName, email, password }`
  (password 8+ chars, rate-limited, bcrypt-hashed, signs you in via
  cookie). Once any admin exists it returns **409** forever.
- **Seed env:** set both `SEED_ADMIN_EMAIL` and
  `SEED_ADMIN_PASSWORD` (optionally `SEED_ADMIN_NAME`) in Render.
  The seed creates that admin only if no admin exists yet; restarts
  never reset the password. Delete the password env var afterwards.

There are **no demo users or default passwords in production**.
Demo admin/staff/student accounts are seeded only when
`NODE_ENV != production` (local development).

Staff self-registration stays approval-gated: new staff are created
inactive and cannot sign in until an admin activates them.

## Deploy steps (owner)

1. Push this repo to GitHub (Blueprint needs a connected repo).
2. Render dashboard → **New → Blueprint** → pick the repo. Render
   reads `render.yaml`: one free web service `edugen-ai-api`
   (rootDir `backend`, Singapore) + free Postgres `edugen-ai-db`.
3. Fill the `sync: false` values you want (all optional):
   `SEED_ADMIN_*` **or** use setup-admin later; `GROQ_API_KEY`
   (free) for live AI; others as needed. `DATABASE_URL` and
   `JWT_SECRET` are wired/generated automatically;
   `FRONTEND_URL=https://edu-gen-ai-cyan.vercel.app` is preset.
4. Apply. First boot runs migrations + seed — watch logs for
   `[start]`, `[seed] Done (production): ...`.
5. Verify: `GET https://<service>.onrender.com/api/health` →
   `database: "up"` (`status: "degraded"` just means AI/storage
   fallback, e.g. no AI key or local-disk uploads).
6. Create the first admin (above), then point the Vercel frontend's
   API base URL at `https://<service>.onrender.com` and redeploy the
   frontend. If the frontend origin changes, update `FRONTEND_URL`
   (comma-separated list allowed) or CORS will block browsers.

## Environment variables

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | From the Blueprint database (`fromDatabase`). SSL is enabled automatically in production / for Render & Neon hosts. |
| `JWT_SECRET` | yes | Blueprint `generateValue`. Changing it signs everyone out. |
| `FRONTEND_URL` | yes | CORS origin(s), comma-separated. Preset to the Vercel frontend. |
| `NODE_ENV` | preset | `production`. |
| `PORT` | injected | Render sets it; do not hardcode. |
| `DB_POOL_MAX` | preset `5` | Postgres pool size. |
| `UPLOAD_DIR` | preset `/tmp/edugen-uploads` | Ephemeral — see limits. |
| `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` / `SEED_ADMIN_NAME` | optional | First admin via seed (both email+password needed). |
| `SEED_ON_START` | optional | `false` skips the boot seed. |
| `GROQ_API_KEY` | optional | Free-tier AI, first in the router. Without any AI key the app runs with AI honestly off/keyword fallback. |
| `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` | optional | Further router fallbacks. |
| `BLOB_READ_WRITE_TOKEN` | optional | Vercel Blob for durable uploads. |
| `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` | optional | Password-reset / notification mail. Without SMTP those mails are not sent. |

## Free-tier limits (honest)

- **Cold start:** the free web service spins down after inactivity;
  the first request can take ~a minute (plus quick migration/seed
  checks on boot). Fine for demo/review, not real class traffic.
- **Free Postgres expiry:** Render free databases are time-limited
  (historically ~30 days, then a grace period before deletion) with
  storage/connection caps. Before real college data, upgrade the DB
  or move `DATABASE_URL` to Neon/another Postgres — migrations and
  seed run the same way against any Postgres.
- **Ephemeral uploads:** files on local disk vanish on
  redeploy/restart. Set `BLOB_READ_WRITE_TOKEN` for durable storage.
- **Single instance:** rate limits and the AI response cache are
  in-memory per process — correct for one free instance; revisit
  before scaling out.
- No Ollama on Render: leave `OLLAMA_BASE_URL` unset in production
  so the router skips it.
