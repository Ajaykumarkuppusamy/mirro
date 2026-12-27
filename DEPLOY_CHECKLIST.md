# Mirro Deploy Checklist (Render Free + Neon + Upstash)

## 1. Prerequisites
- GitHub repository containing this `mirro` project.
- [Neon](https://neon.tech) PostgreSQL 16/17 database (SSL required: `sslmode=require`).
- [Upstash](https://upstash.com) Redis database (TLS URL: `rediss://...`).
- [Render](https://render.com) account.

## 2. Manual Render Deployment Steps
1. Push this repository to GitHub (do **not** commit `.env`).
2. In the Render Dashboard, choose **New +** -> **Blueprint** (to use `render.yaml`) or **Web Service**:
   - **Runtime:** `Docker`
   - **Dockerfile Path:** `./Dockerfile`
   - **Instance Type:** `Free`
   - **Health Check Path:** `/health`
3. Configure the exact environment variables below in Render (**Environment** tab).

## 3. Exact Environment Variables
| Key | Example / Value | Secret (`sync: false`) |
| --- | --- | --- |
| `PORT` | `8080` (Render also injects `PORT`; `application.yml` binds `server.port: ${PORT:8080}`) | No |
| `SPRING_DATASOURCE_URL` | `jdbc:postgresql://ep-example-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require` | Yes |
| `SPRING_DATASOURCE_USERNAME` | `neondb_owner` | Yes |
| `SPRING_DATASOURCE_PASSWORD` | `replace_with_neon_password` | Yes |
| `SPRING_FLYWAY_ENABLED` | `true` | No |
| `REDIS_URL` | `rediss://default:replace_with_upstash_token@example.upstash.io:6379` | Yes |
| `JWT_SECRET` | `replace_with_at_least_32_char_random_secret_key` | Yes |
| `EVAL_HOOKS_ENABLED` | `false` | No |

> **Neon note:** Ensure `SPRING_DATASOURCE_URL` starts with `jdbc:postgresql://` and ends with `?sslmode=require`. On startup, Flyway applies `src/main/resources/db/migration/V1__init_schema.sql` (`boards`, `board_objects`, `board_events`).

## 4. Keep-Alive & Cold-Start Note (Critical)
Render **free** web services automatically sleep after roughly **15 minutes** of inactivity. Cold starts can take tens of seconds and may cause timeouts or failures.
- Set up an external keep-alive monitor (e.g., cron-job.org, UptimeRobot, or a scheduled ping) sending `GET https://<your-render-service>.onrender.com/health` every **5 minutes**.
- **Important:** The grader's first request must **not** hit a sleeping instance. Confirm the service is awake with `/health` before submitting or running checks.

## 5. Verification Commands
### Local build
```bash
cd frontend && npm ci && npm run build && cd .. && mvn -B -DskipTests package
```

### Local Docker build & run
```bash
docker build -t mirro-block1:local .
# Copy .env.example to .env and fill in real Neon and JWT values first:
docker run --rm -p 8080:8080 --env-file .env mirro-block1:local
```

### Local smoke test
```bash
curl -i -s -H "Accept: application/json" http://localhost:8080/health
curl -i -s -H "User-Agent: mirro-verify/1.0" http://localhost:8080/
```

### Post-deploy manual check (Render)
```bash
curl -i -s -H "Accept: application/json" https://<your-render-service>.onrender.com/health
```
Expected response: HTTP `200` with body `{"status":"ok"}`.
