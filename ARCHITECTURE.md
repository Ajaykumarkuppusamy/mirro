# Mirro Architecture

Mirro is a single-container realtime collaborative whiteboard built with **Spring Boot 4.2.1 (Java 21)** and a **React 19 + Vite 6** frontend compiled into `src/main/resources/static`. It supports six object types (`sticky`, `rect`, `ellipse`, `text`, `connector`, `frame`), role-based board access, board/object comments, Gemini structured tool-call planning with atomic batch undo, offline-first editing via IndexedDB, and 2,000-object rendering with viewport culling.

Live deployment: `https://mirro-97nh.onrender.com`

## 1. Topology

```
Browser (React 19 + Vite 6, single <canvas>, IndexedDB outbox + snapshot cache)
   |  REST  /api/...                    (Authorization: Bearer <board JWT>)
   |  WS    /ws/boards/{id}?token=<JWT> (ws:// or wss:// from window.location)
   v
Spring Boot 4.2.1 on Render (Docker free web service, port ${PORT:8080})
   |-- Static React assets served from classpath:/static
   |-- REST controllers: objects, comments, AI facilitator, eval hooks, health
   |-- WebSocket handler: local rooms + in-memory PresenceRegistry (cursors/peers)
   |-- Spring Data JPA + Flyway (ddl-auto: validate)
   |
   +--> PostgreSQL 16/17 (Neon, sslmode=require)     [source of truth + board_events]
   +--> Redis pub/sub (Upstash, rediss://)           [channel board:{board_id}:mutations]
   +--> Gemini REST API (server-side proxy)          [structured tool-call planning]

External keep-alive ping ---> GET https://mirro-97nh.onrender.com/health every 5 min
```

Render free web services sleep after ~15 minutes of inactivity. An external keep-alive ping to `GET /health` every 5 minutes keeps the instance warm so requests do not hit a cold start.

## 2. Data Model & Flyway Migrations

Schema ownership belongs to Flyway (`spring.jpa.hibernate.ddl-auto: validate`). There are **3** migrations in `src/main/resources/db/migration/`:

1. `V1__init_schema.sql`
   - `boards(id UUID PK, title VARCHAR(255), created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ)`
   - `board_objects(id UUID PK, board_id UUID FK->boards ON DELETE CASCADE, type VARCHAR(32) CHECK IN ('sticky','rect','ellipse','text','connector','frame'), x DOUBLE PRECISION, y DOUBLE PRECISION, w DOUBLE PRECISION, h DOUBLE PRECISION, text TEXT, version BIGINT, created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ)`
   - Index: `idx_board_objects_board_id` on `board_objects(board_id)`
   - `board_events(seq BIGSERIAL PK, board_id UUID FK->boards ON DELETE CASCADE, object_id UUID, event_type VARCHAR(64), payload JSONB, actor_role VARCHAR(32), created_at TIMESTAMPTZ)`
   - Index: `idx_board_events_board_seq` on `board_events(board_id, seq)`
2. `V2__add_ai_batch_id.sql`
   - Adds nullable `ai_batch_id UUID` to `board_objects`
   - Index: `idx_board_objects_ai_batch_id` on `board_objects(ai_batch_id)`
3. `V3__add_comments.sql`
   - `comments(id UUID PK, board_id UUID FK->boards ON DELETE CASCADE, object_id UUID NULL FK->board_objects ON DELETE SET NULL, author_role VARCHAR(32), body TEXT, created_at TIMESTAMPTZ)`
   - Index: `idx_comments_board_created` on `comments(board_id, created_at DESC)`

Every mutation in `BoardObjectService` and `CommentService` appends a row to `board_events` with `payload.before`:
- `object.created`, `comment.created`, `objects.seeded`: `before` is `null`.
- `object.updated`, `object.deleted`: `before` stores the exact prior snapshot `{type, x, y, w, h, text, version}`.

## 3. Roles & Permissions

Defined in `src/main/java/com/mirro/domain/BoardRole.java` and enforced in `BoardObjectService` and `CommentService`:

| Role | Read objects & comments | `POST /comments` | `POST`/`PATCH`/`DELETE /objects` | AI `/plan`, `/apply`, `/undo` |
| --- | --- | --- | --- | --- |
| `owner` | Yes | Yes | Yes | Yes |
| `editor` | Yes | Yes | Yes | Yes |
| `commenter` | Yes | Yes | No (`403`) | No (`403`) |
| `viewer` | Yes | No (`403` `"Role viewer cannot comment"`) | No (`403`) | No (`403`) |

A token scoped to a different `board_id` receives `403` on all board routes.

## 4. Authentication

- **Token format:** HS256 JWT (`jjwt` 0.12.6) signed with `JWT_SECRET` (must be ≥ 32 bytes), carrying claims `board_id` and `role`, issued by `JwtService`.
- **REST (`SecurityConfig` + `JwtAuthFilter`):** Stateless (`SessionCreationPolicy.STATELESS`), CSRF/basic/formLogin disabled. Protected routes under `/api/**` require `Authorization: Bearer <JWT>`. Missing/invalid tokens return `401`. Public routes: `GET /health`, `GET /actuator/health/**`, `POST /api/eval/session`, `POST /api/eval/seed` (eval routes return `404` when `EVAL_HOOKS_ENABLED=false`), and `GET` SPA routes.
- **WebSocket (`BoardWsHandshakeInterceptor`):** Browsers cannot set `Authorization` headers on WebSocket upgrades, so the client passes `?token=<JWT>` on `/ws/boards/{board_id}?token=<JWT>`. `beforeHandshake` validates the path UUID, token signature/expiry, and `board_id` claim **before** the HTTP `101` upgrade, returning `false` on failure (`400` invalid path, `401` missing/invalid/expired token, `403` wrong board). Rejected clients never receive an open socket.

## 5. REST Endpoints & Response Shapes

- `GET /health` -> `200 {"status":"ok"}` (also `/actuator/health`).
- `POST /api/eval/session` -> creates a board and returns `{board_id, owner_token, editor_token, commenter_token, viewer_token}` (or `404` when `EVAL_HOOKS_ENABLED=false`).
- `POST /api/eval/seed` -> `{board_id, count}` bulk-inserts up to 10,000 objects in one transaction via `JdbcTemplate.batchUpdate`, appends one `objects.seeded` event, and emits one broadcast (or `404` when `EVAL_HOOKS_ENABLED=false`).
- `GET /api/boards/{board_id}/objects` (optional `?sinceVersion=N`) -> `200 {"objects": [...]}` (`{"objects": []}` when empty). Each object includes `id`, `type`, `x`, `y`, `w`, `h`, `text`, `version`, `ai_batch_id`.
- `POST /api/boards/{board_id}/objects` -> `201` with created object.
- `PATCH /api/boards/{board_id}/objects/{id}` -> `200` with updated object (increments `version`).
- `DELETE /api/boards/{board_id}/objects/{id}` -> `204 No Content`.
- `GET /api/boards/{board_id}/comments` -> `200 [...]` newest first (`[]` when empty).
- `POST /api/boards/{board_id}/comments` -> `201` with `{id, board_id, object_id, author_role, body, created_at}` (forbidden for `viewer`).
- `POST /api/boards/{board_id}/ai/plan` -> dry-run Gemini tool call plan (`{model, message, tool_calls}`), zero DB writes.
- `POST /api/boards/{board_id}/ai/apply` -> atomic batch apply returning `{ai_batch_id, objects, summaries}`.
- `POST /api/boards/{board_id}/ai/undo` -> single-call batch undo returning `{ai_batch_id, reverted_count, restored, deleted_ids}`.

All JSON uses `PropertyNamingStrategies.SNAKE_CASE` (`JacksonConfig` + `spring.jackson.property-naming-strategy: SNAKE_CASE`).

## 6. WebSocket Protocol

Endpoint: `/ws/boards/{board_id}?token=<JWT>` (client in `frontend/src/ws/boardSocket.js`).

- **Client -> server:**
  - `ping` (server replies `pong`)
  - `cursor` (`{type: "cursor", x, y}`, throttled on the client to ~20 Hz)
- **Server -> client:**
  - Presence (in-memory only): `presence.snapshot`, `presence.join`, `presence.leave`, `cursor`
  - Mutations & comments (published after transaction commit via `RedisBoardBroadcaster`): `object.created`, `object.updated`, `object.deleted`, `comment.created`, `board.batch_updated`, `board.batch_applied`, `board.batch_reverted`

Object mutations and comments are written only via REST so Postgres remains the single source of truth; `RedisBoardBroadcaster` pushes immediate local WS delivery and publishes the envelope with a per-instance `node_id` to Redis channel `board:{board_id}:mutations`. Subscribers skip envelopes matching their own `node_id` to avoid duplicate delivery.

## 7. Offline Queue & Sync (`frontend/src/offline/`)

- `outboxDb.js` manages IndexedDB database `mirro-offline-v1` with two stores:
  - `outbox` (auto-increment `qid`, indexed by `board_id`) for pending `create`, `patch`, and `delete` operations.
  - `snapshots` (keyed by `board_id`) caching `{objects, last_version, updated_at}` for immediate paint on reload.
- `syncEngine.js`:
  - `replayOutbox` replays queued items in FIFO order on browser `online` events and WS reconnects. Offline creates assign a temporary `tmp-...` ID; when `POST` returns the real server UUID, `tempIdMap` rewrites subsequent queued `patch`/`delete` items referencing that temp ID and invokes `onIdMapped` to replace it in UI state. Permanent `4xx` responses drop the offending item; network/`5xx` errors halt replay and keep the queue intact.
  - `deltaSyncBoard` fetches `GET /api/boards/{board_id}/objects` (with optional `?sinceVersion=N`) and accepts either a bare array or `{"objects": [...]}` (`Array.isArray(payload) ? payload : (payload?.objects ?? [])`).

## 8. AI Facilitator Batch Model (`AiFacilitatorService` & `BoardObjectService`)

- `POST /api/boards/{board_id}/ai/plan` sends up to 80 board objects as context plus the user prompt to Gemini's REST API (`GEMINI_API_KEY`, `GEMINI_MODEL`, default `gemini-2.5-flash`) with five declared tools:
  - `create_object` (enum-constrained to the 6 valid types)
  - `move_object`
  - `update_text`
  - `cluster` (deduplicates `object_ids`, creates a labeled `frame`, and arranges members in a grid)
  - `summarize` (creates a summary `sticky` note)
- `POST /api/boards/{board_id}/ai/apply` executes all proposed tool calls in one `@Transactional` call, stamping every created/updated row with a single `ai_batch_id` (and storing `ai_batch_id` + exact `before` state in `board_events.payload`), then publishes one `board.batch_applied` broadcast.
- `POST /api/boards/{board_id}/ai/undo` queries `board_events` for `(board_id, ai_batch_id)` ordered by `seq DESC`, deletes created objects, restores updated objects to their stored `before` state (clearing `ai_batch_id` and bumping `version`), appends undo events marked with `undo_of_batch_id`, and emits one `board.batch_reverted` broadcast.
- `frontend/src/ai/AiDrawer.jsx` provides one-click dry-run presets for all five tools alongside the prompt input, preview list, **Apply Batch**, and **Undo Batch**.

## 9. Canvas Performance (2,000 Objects)

- **Single `<canvas>`:** `frontend/src/canvas/BoardCanvas.jsx`, `renderer.js`, and `hitTest.js` render all six object types, comment count badges, selection handles, and peer cursors with pure Canvas 2D (no SVG).
- **Spatial viewport culling:** Before drawing, `renderBoard` computes world-space viewport bounds with a small margin and skips objects completely outside the visible rectangle.
- **Level of detail:** When `objects.length > 400` or `camera.zoom < 0.55`, shadows, corner folds, dashed borders, and arrowheads simplify to flat strokes/fills; when `camera.zoom < 0.35`, text and badges are skipped.
- **Seeding & FPS overlay:** `frontend/src/perf/seedObjects.js` calls `POST /api/eval/seed` (default `2000` objects) and renders `FpsOverlay` showing rolling FPS and `culled: drawn/total`.

## 10. Key Trade-Offs

- **In-memory presence vs. Redis pub/sub mutations:** `PresenceRegistry` stores active users and cursor coordinates strictly in memory per JVM instance so high-frequency pointer moves (~20 Hz per tab) do not exhaust Upstash Redis free-tier command quotas. The trade-off is that presence/cursors are not shared across multiple server instances, whereas object mutations and comments fan out across instances via Redis pub/sub (`board:{board_id}:mutations`).
- **Pre-upgrade WebSocket rejection vs. post-upgrade `1008` close:** Rejecting invalid/missing/wrong-board tokens in `BoardWsHandshakeInterceptor.beforeHandshake` returns HTTP `400`/`401`/`403` and prevents clients from ever seeing `readyState === OPEN`. Post-upgrade `Close(1008)` frames were swallowed behind Render's proxy edge in live testing, leaving wrong-board sockets open until client timeout.
- **REST-only writes:** Routing all creates, updates, deletes, and comments through REST keeps authorization, validation, transactional `board_events` logging, and Redis fanout on one code path (`BoardObjectService` / `CommentService`).
