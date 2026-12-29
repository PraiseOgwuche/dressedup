# MyClosetPal

Digital closet and outfit assistant.

| Layer | Stack |
|-------|--------|
| API | FastAPI, PostgreSQL, Alembic |
| Mobile | Expo (React Native) |
| Media | Local disk (dev) or S3 (production) |

## Features

- Authentication and closet CRUD with wear / laundry tracking
- Photo ingestion: single, batch, flat-lay, video frames, receipt, care label, email
- Outfit engine with fashion rules, personalization, directions, and natural-language ask
- Daily plans, routines, push notification hooks
- Trips, shop catalog, and social feed
- Optional vision (Anthropic) and garment embeddings (FashionCLIP)

Product status: [`PLAN.md`](./PLAN.md)

## Local development

### Backend (Python 3.11+)

```bash
cd backend
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # DATABASE_URL, SECRET_KEY
alembic upgrade head
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Mobile (Expo Go)

```bash
cd mobile
npm install
cp .env.example .env   # EXPO_PUBLIC_API_BASE_URL=http://<your-lan-ip>:8000
npx expo start --clear
```

Use the same Wi‑Fi for phone and Mac. Current IP: `ipconfig getifaddr en0`.

### Optional services

| Capability | Config |
|------------|--------|
| Stub vision (no cost) | `VISION_PROVIDER=stub` |
| Cloud vision | `VISION_PROVIDER=anthropic` + `ANTHROPIC_API_KEY` |
| FashionCLIP embeddings | `python scripts/download_fashionclip.py`, then `EMBEDDING_PROVIDER=fashionclip` and `OUTFIT_EMBEDDINGS_ENABLED=true` |
| Backfill embeddings | `python scripts/backfill_embeddings.py` |

### Tests and benchmarks

```bash
cd backend && pytest
cd mobile && npm test
cd backend && python scripts/run_outfit_benchmark.py
```

Benchmark contract and rollout notes: [`backend/benchmarks/`](./backend/benchmarks/).

## Sign in with Apple / Google

1. Apple Developer → Identifiers → `com.praiseogwuche.myclosetpal` → enable **Sign in with Apple**.
2. Google Cloud → create an **iOS** OAuth client for that bundle ID; put the client ID in `mobile/.env` as `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` and on the API as `GOOGLE_CLIENT_IDS` (same value; comma-separate if you add a web client too).
3. Social buttons need a **development** or **production** native build (not Expo Go for Apple).

## Production (Render + Neon)

1. Create a Neon Postgres database and copy `DATABASE_URL`.
2. Deploy the `backend` service from this repo (Docker / Render Blueprint).
3. Set at least: `DATABASE_URL`, `SECRET_KEY`, `ENV=production`, `DEBUG=False`, `RUN_MIGRATIONS_ON_STARTUP=true`, `ALLOWED_ORIGINS`, `VISION_PROVIDER`.
4. For durable images: S3 bucket + `STORAGE_PROVIDER=s3`, `S3_BUCKET`, AWS credentials, `AWS_REGION` (optional `S3_PUBLIC_BASE_URL`).
5. Point `EXPO_PUBLIC_API_BASE_URL` at the deployed API and rebuild / restart Expo.

`railway.json` is an alternate host using the same environment variables.

## Troubleshooting

| Issue | Fix |
|-------|-----|
| Postgres role missing | Use your macOS username in `DATABASE_URL`, run `createdb dressedup` |
| Alembic revision mismatch | `python scripts/repair_alembic_version.py` then `alembic upgrade head` |
| App cannot reach API | Same Wi‑Fi, API bound to `0.0.0.0`, fresh IP in `mobile/.env` |
| Push notifications | Requires an EAS **development** or TestFlight build (not Expo Go). Build: `cd mobile && npx eas-cli build --platform ios --profile development`, install from the Expo link, open the dev client, enable notifications under You / routine, then `POST /api/v1/notifications/test` while logged in. |

## 3D avatar

The avatar is a self-contained page that runs inside a web view. Its source is in `mobile/avatar-engine/src`; the app loads the built file, `mobile/assets/avatar/engine.html`.

After changing the source, rebuild it and commit the result:

```
cd mobile
npm run avatar
```

`node avatar-engine/scripts/shoot.js out.png shots.json` renders it in headless Chrome, for checking changes by eye.

## Reports and blocking

People can report posts, comments and listings, and block each other. A report hides the content from whoever reported it; three different reporters hide it from everyone but its author. Reports are saved in the database and logged as warnings. There is no admin screen or alert yet, so check them regularly.

## Whole-closet import

The phone sends photos a few at a time to `/api/v1/closet/imports`. The server sorts them in the background and resumes after a restart. Uncertain items are added with a Review badge; duplicates and unreadable photos wait for a decision. It needs `VISION_PROVIDER=anthropic`, and makes one vision call per photo.
