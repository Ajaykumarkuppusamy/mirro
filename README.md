# Mirro

A realtime collaborative whiteboard with an AI facilitator, built as a single deployable Spring Boot service. Open a board in two tabs, draw together, let the AI plan a change before it applies it, and keep editing when the network drops.

Live: https://mirro-97nh.onrender.com

## What it does

- Shared canvas with six object types: sticky, rect, ellipse, text, connector, frame.
- Realtime sync over WebSocket, with presence and live cursors.
- Roles per board: owner, editor, commenter, viewer.
- Board and object-attached comments with realtime updates and object comment badges.
- AI facilitator: describe a change, get a dry-run plan, apply it as one batch, undo the whole batch in one call.
- Offline-first: edits made without a network go into an IndexedDB outbox and replay when the connection returns.
- Built to stay usable at 2000 objects through viewport culling and level-of-detail rendering.

## Architecture

```
Browser (React 19 + Vite)
  |  REST /api/...            Authorization: Bearer <board JWT>
  |  WebSocket /ws/boards/{id}?token=<board JWT>
  |  IndexedDB: outbox + last-known board snapshot
  v
Spring Boot 4 (Java 21, single service)
  |-- Spring Security + JWT filter (board_id + role in the token)
  |-- REST controllers: board objects, comments, eval hooks, AI facilitator
  |-- WebSocket handler: presence, cursors, fan-out to local sessions
  |-- Redis pub/sub  channel board:{board_id}:mutations  (Upstash)
  |-- JPA + Flyway
  v
PostgreSQL (Neon)            Gemini API (tool calling)
```

The React build is served by Spring Boot as static assets, so one container serves both the UI and the API.

Every mutation is written to Postgres, appended to `board_events` with the actor role and the before-state, then published to Redis. Any instance subscribed to the board channel broadcasts it to its own WebSocket sessions, which is what lets the service scale beyond a single instance for mutations.

## Data model

Four tables, created by Flyway:

| Table | Purpose |
| --- | --- |
| `boards` | One row per board. |
| `board_objects` | Current state of every object: type, x, y, w, h, text, `version`, `ai_batch_id`. |
| `board_events` | Append-only log: `seq`, `object_id`, `event_type`, `payload` (before-state JSON), `actor_role`. Source for AI batch undo. |
| `comments` | Board-wide and object-attached comments: `id`, `board_id`, `object_id`, `author_role`, `body`, `created_at`. |

Migrations live in `src/main/resources/db/migration`:

- `V1__init_schema.sql` - boards, board_objects, board_events, indexes.
- `V2__add_ai_batch_id.sql` - `ai_batch_id` column plus index on board_objects.
- `V3__add_comments.sql` - `comments` table plus index on `(board_id, created_at DESC)`.

`spring.jpa.hibernate.ddl-auto` is `validate`, so the schema is owned by Flyway, not Hibernate.

## API reference

All board routes require `Authorization: Bearer <jwt>`. The token carries the board id and the role, so a token is only valid for its own board.

### Board objects

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/boards/{board_id}/objects` | Full snapshot. |
| `GET` | `/api/boards/{board_id}/objects?sinceVersion=N` | Delta: only objects with `version > N`. |
| `POST` | `/api/boards/{board_id}/objects` | Create. Body: `{type, x, y, w, h, text}`. Returns 201 with the created object. |
| `PATCH` | `/api/boards/{board_id}/objects/{id}` | Partial update, bumps `version`. |
| `DELETE` | `/api/boards/{board_id}/objects/{id}` | Returns 204. |

Object types: `sticky`, `rect`, `ellipse`, `text`, `connector`, `frame`. Anything else is a 400.

### Comments

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/boards/{board_id}/comments` | Newest first; returns `200 []` when none exist. |
| `POST` | `/api/boards/{board_id}/comments` | Body: `{object_id?, body}`. Any of the four roles may post. Returns `201`, logs `comment.created` to `board_events`, and broadcasts over WS + Redis. |

### WebSocket

`/ws/boards/{board_id}?token=<jwt>`

Server to client messages: `presence.snapshot`, `presence.join`, `presence.leave`, `cursor`, `object.created`, `object.updated`, `object.deleted`, `comment.created`, `board.batch_updated`, `board.batch_applied`, `board.batch_reverted`.

Client to server messages: `ping` (answered with `pong`) and `cursor` with `x`/`y` in world coordinates. Object mutations and comments do not travel over the socket; they go through REST and come back out over the socket, so the server stays the only writer.

Missing, invalid, expired, or wrong-board tokens close with WebSocket policy violation code `1008`.

### AI facilitator

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| `POST` | `/api/boards/{board_id}/ai/plan` | `{prompt}` | Dry run. Returns `{model, message, tool_calls}` and writes nothing. |
| `POST` | `/api/boards/{board_id}/ai/apply` | `{tool_calls}` | Applies the batch in one transaction. Returns `{ai_batch_id, objects, summaries}`. |
| `POST` | `/api/boards/{board_id}/ai/undo` | `{ai_batch_id}` | Reverts every event in that batch. Returns `{ai_batch_id, reverted_count, restored, deleted_ids}`. |

Tool declarations sent to the model: `create_object`, `move_object`, `update_text`, `cluster`, `summarize`. The model sees a summary of the board (up to 80 objects: id, type, geometry, truncated text) plus the prompt, and answers with tool calls. Nothing is written until apply, and apply stamps every touched row with one `ai_batch_id`, which is what makes a single-call undo possible.

### Eval hooks

Gated by `EVAL_HOOKS_ENABLED`. When false both routes return 404.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/eval/session` | Creates a board and returns `board_id` plus `owner_token`, `editor_token`, `commenter_token`, `viewer_token`. |
| `POST` | `/api/eval/seed` | `{board_id, count}` bulk inserts objects in one transaction. |

### Health

`GET /health` returns `{"status":"ok"}` and is unauthenticated. It is also the Render health check.

## Roles and permissions

| Role | Read | Comment | Create / update / delete | AI plan / apply / undo |
| --- | --- | --- | --- | --- |
| owner | yes | yes | yes | yes |
| editor | yes | yes | yes | yes |
| commenter | yes | yes | no | no |
| viewer | yes | yes | no | no |

Enforced in `BoardObjectService.requireBoardAccess` / `CommentService` (token board must match the path board) and `BoardObjectService.requireEditAccess` (role must be owner or editor). A token used against another board gets 403; no token gets 401.

## Offline queue

`frontend/src/offline/outboxDb.js` and `syncEngine.js`.

1. Every write checks `navigator.onLine` first. Offline writes are applied optimistically with a `tmp-...` id and appended to an IndexedDB outbox (`create`, `patch`, `delete`).
2. The header shows a queued count so the user knows work is pending.
3. On the browser `online` event, `replayOutbox` walks the queue in FIFO order against the REST API, maps each temporary id to the server UUID it gets back, and drops the item once it succeeds.
4. A snapshot of the board is cached in IndexedDB, so a reload paints immediately and then delta-syncs with `?sinceVersion=`.

## Local development

Requirements: Java 21, Maven, Node 22, a Postgres database, and optionally Redis and a Gemini API key.

Environment variables (names only, see `.env.example`):

```
PORT
SPRING_DATASOURCE_URL
SPRING_DATASOURCE_USERNAME
SPRING_DATASOURCE_PASSWORD
SPRING_FLYWAY_ENABLED
REDIS_URL
JWT_SECRET
JWT_TTL_SECONDS
EVAL_HOOKS_ENABLED
GEMINI_API_KEY
GEMINI_MODEL
```

Backend:

```bash
mvn spring-boot:run
```

The app expects the React build in `src/main/resources/static`. For UI work, run the Vite dev server instead; it proxies `/api` and `/ws` to `localhost:8080`:

```bash
cd frontend
npm ci
npm run dev
```

Production build, exactly what the Dockerfile does:

```bash
cd frontend && npm ci && npm run build   # outputs into src/main/resources/static
mvn -DskipTests package
```

### Configuration notes

- `application.yml` explicitly maps `mirro.gemini.api-key: ${GEMINI_API_KEY:}` and `mirro.gemini.model: ${GEMINI_MODEL:gemini-2.5-flash}`, so both `GEMINI_API_KEY` / `GEMINI_MODEL` and Spring relaxed-binding names work.
- `JWT_SECRET` must be at least 32 characters.
- `REDIS_URL` accepts a `rediss://` TLS URL. The Upstash free tier works.
- `EVAL_HOOKS_ENABLED=false` disables the eval routes, which is the right setting for anything other than an assessment run.

## Deployment

`DEPLOY_CHECKLIST.md` has the step-by-step. The short version:

1. Push the repo to GitHub.
2. On Render, create a Web Service from the repo: runtime Docker, health check path `/health`, free plan is enough.
3. Set the environment variables above. `SPRING_DATASOURCE_*` point at Neon (use `sslmode=require`), `REDIS_URL` at Upstash.
4. Deploy. Flyway runs the migrations on boot.

The image is a three-stage build: Node compiles the frontend, Maven packages the jar with those static assets inside, and the runtime image is a JRE with a non-root user.

Free instances sleep after inactivity, so a keep-alive request every 5–10 minutes to `/health` keeps the first visitor from paying the cold start.

## Performance

- World-space viewport culling: objects outside the visible rectangle are skipped before any drawing work.
- Level of detail: above 400 objects or below 0.55 zoom, objects draw in a simplified form; below 0.35 zoom text is skipped entirely.
- The FPS overlay (toggle in the header) shows frames per second and `culled: drawn/total`, which is how the culling is verified at 2000 objects.
- `POST /api/eval/seed` with `count: 2000` is the fastest way to load a large board for testing.

## Repository layout

```
src/main/java/com/mirro/
  api/        REST controllers (objects, comments, eval, AI) and the exception handler
  config/     security, WebSocket, Redis pub/sub, Jackson, eval properties
  domain/     JPA entities and enums (BoardRole, ObjectType)
  repo/       Spring Data repositories
  security/   JWT service, auth filter, board principal
  service/    BoardObjectService, CommentService, AiFacilitatorService, EvalSessionService
  ws/         WebSocket handler, handshake interceptor, presence registry, Redis broadcaster
src/main/resources/
  application.yml
  db/migration/   Flyway migrations (V1, V2, V3)
frontend/src/
  canvas/     BoardCanvas, renderer, hit testing
  comments/   Comments panel and object badge integration
  ws/         WebSocket client
  offline/    IndexedDB outbox and sync engine
  ai/         AI drawer
  auth/       join screen and token decoding
  perf/       bulk seed helper and FPS overlay
```

## Known limitations

- `board_events` records the full history and the AI undo reads it, but there is no endpoint or UI that shows a history timeline.
- Presence and cursors live in an in-memory registry per instance, so presence is not shared across instances. Mutations and comments are.
- There is no automated test suite in this repository yet.
