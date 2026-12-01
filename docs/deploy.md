# Deploying StudySpot (Render + Supabase)

Owner: M1. The API runs on Render's free tier; the database is Supabase PostgreSQL with PostGIS. Every push to `main` redeploys automatically.

## What is already done

- **Supabase project `studyspot`** (region eu-central-1, Frankfurt, free tier).
  - All current database migrations are applied: 22 tables, with PostGIS, pg_trgm and uuid-ossp in the `extensions` schema.
  - It is recorded in `schema_migrations`, so `migration:run` on Render sees nothing to do and only applies newer migrations.
  - Row Level Security is on for every table, with no policies. Supabase's public Data API (anon key) can read nothing; the backend connects as the database owner and is not affected.
  - Loaded data: the 3 sample venues and the development account `dev@studyspot.test` / `devpass123`.
- **`render.yaml`** at the repo root describes the web service: build, start, health check, and environment variables.

## Live service

- API: https://studyspot-api-x8u6.onrender.com/api/v1
- Docs: https://studyspot-api-x8u6.onrender.com/api/docs
- Health: https://studyspot-api-x8u6.onrender.com/api/v1/health

## One-time steps (M1)

### 1. Get the database connection string

1. Open the project in the [Supabase dashboard](https://supabase.com/dashboard), then go to **Project Settings → Database**.
2. Click **Reset database password**, generate a password, and keep it somewhere safe (a password manager). It is never committed or pasted in chat.
3. Click **Connect** (top of the page) and choose **Session pooler**. Copy the URI. It looks like:

   ```
   postgresql://postgres.irhjhmelouiqenoaleox:[YOUR-PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres
   ```

   Replace `[YOUR-PASSWORD]` with the new password. Use the Session pooler and not the direct connection: the direct host is IPv6-only and Render cannot reach it.

### 2. Create the Render service

1. Sign in to [Render](https://render.com) with GitHub, then choose **New → Blueprint**.
2. Pick the `StudySpot` repository. If it is not listed, Yasmeen (the repo owner) must allow Render on it.
3. Render reads `render.yaml` and asks for the secret values:

   | Variable | Value |
   | --- | --- |
   | `DATABASE_URL` | The Session pooler URI from step 1 |
   | `PUBLIC_BASE_URL` | `https://studyspot-api.onrender.com`. Use the URL Render shows; fix it after the first deploy if it differs |
   | `GOOGLE_GEOCODING_API_KEY` | Leave empty for now. The offline geocoder knows the main Cairo areas |
   | `GEMINI_API_KEY` | Optional; required only for live StudyMatch/audio AI |
   | `BREVO_API_KEY`, `BREVO_FROM_EMAIL` | Optional for demo; required for real support/coupon e-mail. Brevo is the only supported external provider. |

   Render sets `DATABASE_SSL=true`, `DATABASE_RUN_MIGRATIONS=true`, and generates `JWT_ACCESS_SECRET`.
4. Click **Apply**. The first build takes about 3 minutes.

### 3. Check it

- Open `https://<your-service>.onrender.com/api/v1/health`. It should return `{"status":"ok","database":"up",...}`.
- Open `https://<your-service>.onrender.com/api/docs` for the interactive API docs.
- Try `GET /api/v1/venues/search?area=zamalek`. Then sign in with `POST /api/v1/auth/login` (`dev@studyspot.test` / `devpass123`), and with the header `Authorization: Bearer <accessToken>` call `PUT /api/v1/me/favorites/6f1c2a10-0000-4000-8000-000000000002`, then `GET /api/v1/me/favorites`.

Share the base URL (`https://<your-service>.onrender.com/api/v1`) with M5 and M6 for the app's `API_BASE_URL`.

## Later

- **Seed data:** when M3's `backend/seed/venues.json` or M4's `records.json` change, load them into Supabase from your laptop. Put the Supabase URI in `backend/.env` together with `DATABASE_SSL=true`, then run `npm --prefix backend run seed`. Switch `.env` back to the local database afterwards. Reload the seed on the morning of a demo too: `npm run seed` moves the sample history in `records.json` to that day, so venues show "Current", "X hours ago", historical and "Unavailable" values. After `venues.json` changes, run `npm --prefix backend run seed:records` first to rebuild `records.json` for the new venues.
- **Google geocoding:** in Google Cloud, create a key restricted to the Geocoding API, then add it as `GOOGLE_GEOCODING_API_KEY` in Render (Environment tab). The backend switches from the offline geocoder to Google on the next deploy. Locally, put it in `backend/.env`.
- **E-mail (coupons and support replies):** without a provider, the live server sends no e-mail, so students never get their support link. Use Brevo: in Brevo, verify a sender under **Senders, Domains & Dedicated IPs**, then create a key under **SMTP & API → API Keys** (it starts with `xkeysib-`). In Render (Environment tab) set `BREVO_API_KEY` and `BREVO_FROM_EMAIL` to that key and sender. Both must be set; Brevo is the only supported external provider. If sends fail with an unrecognised-IP error, turn off blocking of unknown IPs under **Security → Authorised IPs** in Brevo, since Render's addresses change. If the support link in an e-mail opens a page that says the link is missing, turn off click tracking for transactional e-mail in Brevo: the token is in the link's `#` part.
- **Staff Console (PB-32):** it is at `https://<your-service>.onrender.com/console`. The seed creates staff accounts only on a local database, so make the first administrator on Supabase from your laptop: put the Supabase URI in `backend/.env` (with `DATABASE_SSL=true`), run `npm --prefix backend run staff:create -- admin <e-mail> "<Name>"` and type a password (10+ characters, a letter and a digit). Staff sessions last 15 minutes, then the console asks for the password again.
- **Free-tier sleep:** Render's free service sleeps after 15 minutes idle, and the first request after that takes up to a minute. Open `/api/v1/health` a minute before a demo.
- **Supabase pausing:** free projects pause after a week with no activity. Restore the project from the dashboard if the health check reports `database: down`.
