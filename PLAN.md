# Plan: i1LiteCode web client on OpenCode Server

> Status: Proposed — no implementation files created yet.

## 0. Starting point

- Existing workspace content: only `ref/screenshot-2026-12-20_06-45-48.png`
- Installed environment:
  - `opencode v2.0.26`
  - Node `v24.18.0`
  - npm `11.16.0`
- Target: a browser-based client using **SolidJS + Tailwind CSS**, backed by a **Node + SQLite** server and powered by **OpenCode Server V2**

---

## 1. Product goal

Build a local-first web app that recreates the experience shown in the reference screenshot: a dark, dense desktop-style workspace for managing projects and coding-agent threads, with streaming conversations, tool calls, permissions, model/agent selection, diffs, and project actions.

**OpenCode remains the agent runtime.** It owns sessions, messages, prompts, tool execution, permissions, models, and event streaming. The Node backend is a secure bridge that adds app persistence and streams updates to the browser.

### In scope

- Project and thread management
- New-thread empty state and composer from the reference
- Streaming assistant responses, reasoning, tool calls, and diffs
- Model, agent, and access-mode selectors
- Permission requests and agent forms
- Attachments, `@files`, `$skills`, `/commands`
- Stop/interrupt, retry, fork, compact, and revert
- Changes/diff panel, git state, and project menu actions
- Thread search, settings, reconnect handling, and responsive layout
- Terminal panel in a later phase

### Not in v1

- Electron/Tauri desktop wrapper
- Multi-user accounts and team collaboration
- Mobile native apps
- Reimplementing the agent engine or a custom model gateway

---

## 2. Architecture

```text
┌─────────────────────────────────────────────┐
│ Browser: SolidJS + Tailwind + Vite          │
│                                             │
│ Sidebar │ Conversation │ Right panel        │
│ Composer │ Pickers │ Permissions │ Settings │
└──────────────────────┬──────────────────────┘
                       │ REST + SSE/WebSocket
                       ▼
┌─────────────────────────────────────────────┐
│ Node BFF: Fastify                           │
│                                             │
│ • Projects & thread API                     │
│ • SQLite metadata, drafts, preferences      │
│ • OpenCode gateway using @opencode/client   │
│ • Event fan-out + reconnect/resync          │
│ • Static hosting of the built web app       │
└──────────────────────┬──────────────────────┘
                       │ @opencode/client
                       ▼
┌─────────────────────────────────────────────┐
│ OpenCode Server V2 (v2.0.26+)               │
│ Sessions, prompts, models, tools, events    │
└─────────────────────────────────────────────┘
```

### Key decisions

1. **OpenCode is the source of truth for conversations.** SQLite stores client-side metadata only. Cached messages are optional later for instant loading.
2. **The browser never talks directly to OpenCode.** The Node BFF holds OpenCode credentials, validates requests, and exposes only the app's API.
3. **Live events plus REST resync.** OpenCode V2 event subscriptions are live-only with no replay. The BFF reconnects, and the client refetches the active thread whenever a connection is re-established or an event gap is detected.
4. **A thread maps 1:1 to an OpenCode session.** The app creates a thread locally and creates the OpenCode session on the first prompt, keeping abandoned empty threads out of OpenCode.
5. **A project maps to an OpenCode location directory.** "Start without a project" uses a scratch location and can later move to a real project.
6. **Local-first single-user by default.** Bind to `127.0.0.1`; remote access and auth can be added without changing the UI architecture.

---

## 3. Proposed stack

| Layer | Choice |
|---|---|
| Frontend | SolidJS, Vite, Solid Router, Tailwind CSS v4, `lucide-solid` |
| Language | TypeScript (compiles to HTML/CSS/JS; plain JS possible if preferred) |
| Backend | Node 24, Fastify, Zod |
| OpenCode integration | `@opencode/client` + `@opencode/client/service` |
| Database | SQLite via `better-sqlite3`, WAL mode, versioned SQL migrations |
| Markdown | `markdown-it`, sanitized HTML, Shiki or highlight.js for code blocks |
| Testing | Vitest, Playwright, mocked OpenCode fixture server plus live smoke tests |
| Workspace | npm workspaces |

**Phase 0 risk check:** verify `@opencode/client` works under Node 24 with npm. If it has a Bun-only dependency, use a thin typed adapter generated from the running server's `/openapi.json` instead.

---

## 4. Experience specification

### App shell

- Near-black background, subtle borders, compact type scale, rounded composer — matched to the reference screenshot
- 280–300px sidebar: brand, collapse control, back/forward, search, new-thread actions
- Thread list grouped by project/status, with relative timestamps and context menus
- Bottom sidebar controls: settings, git/terminal/help shortcuts
- Top bar: project icon + project name / thread title, layout toggles
- Desktop: sidebar + conversation + optional right panel
- Tablet/mobile: sidebar becomes a drawer; right panel becomes an overlay

### Empty thread

- "What should we build in `{project}`?"
- "or start without a project"
- Large composer:
  - Auto-growing textarea
  - Attach button
  - Model picker with provider, model, variant, and availability
  - Agent picker: Build / Plan / custom agents
  - Submit button, becoming Stop while running
  - Access-mode control: Full access / Ask first
- Project popover: open in editor, project scripts, initialize git

### Active thread

- Grouped user/assistant turns
- Streaming Markdown with code highlighting and copy buttons
- Collapsible reasoning blocks
- Tool-call cards for shell commands, file reads, edits, and patches with inline diffs
- Permission prompts and form/question cards
- Working, interrupted, retrying, and error states
- Queue/steer row when sending while the agent is busy
- Actions: rename, fork, compact, revert, context usage
- Auto-scroll only while the user is at the bottom, with a "jump to latest" button

### Right panel

- Changed files and diff viewer
- Git branch/status
- Context usage
- Terminal tab in a later phase

---

## 5. Data model: SQLite

SQLite stores app state, not canonical chat history.

```text
schema_migrations
  version, applied_at

settings
  key, value_json, updated_at

projects
  id, name, path UNIQUE, icon, color,
  created_at, updated_at, last_opened_at

threads
  id, project_id NULL, opencode_session_id UNIQUE NULL,
  title, model_json, agent, access_mode, status,
  draft, last_message_at, created_at, updated_at,
  pinned_at, archived_at

thread_read_state
  thread_id, last_read_at, last_read_message_id

project_scripts
  id, project_id, name, command, created_at

message_cache        -- optional, later
  thread_id, messages_json, schema_version, fetched_at
```

- `project_id = NULL` represents a scratch/no-project thread.
- Thread IDs are stable app IDs; `opencode_session_id` is attached after the first prompt.
- Drafts persist per thread so reloads do not lose typed text.
- Search starts with SQLite `LIKE`/FTS over titles and project names; FTS over cached messages comes later.
- On boot, sessions referenced by threads are reconciled against OpenCode. Missing sessions are marked unavailable rather than silently recreated.

---

## 6. Backend design

### OpenCode gateway

One module owns all OpenCode access:

- Discover or start the shared local service with `Service.discover()` / `Service.ensure()`
- Attach authentication headers with `Service.headers()`
- Support `OPENCODE_URL` and `OPENCODE_TOKEN` overrides for an existing/remote server
- Never stop a shared OpenCode service when the BFF exits
- Pass `location: { directory }` on location-scoped requests
- Centralize error mapping: server offline, missing session, provider auth issue, conflict/busy, unsupported endpoint

### Event bridge

- One upstream `client.event.subscribe()` connection in Node
- Browser receives events through SSE at `/api/stream`; WebSocket is added for terminal traffic later
- Every forwarded event gets a BFF sequence number
- On upstream connect/reconnect, notify clients to resync active threads from REST
- Buffer or batch text deltas per animation frame to avoid UI jank
- Handle both requested permissions and agent forms; also load pending requests when opening a thread so missed events do not hide prompts

### BFF routes

```text
GET    /api/health
GET    /api/bootstrap
GET    /api/opencode/status

GET    /api/projects
POST   /api/projects
PATCH  /api/projects/:id
DELETE /api/projects/:id
GET    /api/fs/browse
GET    /api/fs/find

GET    /api/threads
POST   /api/threads
PATCH  /api/threads/:id
DELETE /api/threads/:id
GET    /api/threads/:id/messages
POST   /api/threads/:id/prompt
POST   /api/threads/:id/interrupt
POST   /api/threads/:id/model
POST   /api/threads/:id/agent
POST   /api/threads/:id/fork
POST   /api/threads/:id/compact
GET    /api/threads/:id/diff
GET    /api/threads/:id/permissions
POST   /api/threads/:id/permissions/:requestId/reply
POST   /api/threads/:id/forms/:formId/reply
POST   /api/threads/:id/revert
DELETE /api/threads/:id/revert
POST   /api/threads/:id/revert/commit

GET    /api/catalog/models
GET    /api/catalog/agents
GET    /api/catalog/commands
GET    /api/catalog/skills

GET    /api/stream
```

All routes validate input and output with shared Zod schemas. No generic passthrough proxy to OpenCode.

### OpenCode mapping

| App feature | OpenCode surface |
|---|---|
| Server status | server info |
| Projects / locations | location, projects, filesystem |
| Threads | session list/create/get/update/delete |
| Send / stop | session prompt, interrupt |
| Slash commands | command list, session command |
| Models / agents | model list/default, agent list |
| Pickers | filesystem find, skill list, command list |
| Permissions / forms | session permission and form routes |
| Streaming | event subscription |
| Changes | session diff, VCS status/diff/branch |
| Fork / compact / revert | session fork, compact, revert routes |
| Context usage | session context usage |
| Terminal | PTY routes and WebSocket connect flow |

Exact request and response shapes will be taken from the matching V2 OpenAPI contract, not guessed.

---

## 7. Frontend state model

- **UI store:** selected project/thread, layout, panels, dialogs, theme
- **Connection store:** OpenCode status, SSE status, reconnect banner
- **Thread store:** normalized project/thread metadata from the BFF
- **Conversation store:** messages and parts keyed by ID, updated by an event reducer
- **Server cache:** Solid resources or TanStack Solid Query for catalogs, diffs, VCS, and history

The event reducer must be:

- Idempotent for duplicate events
- Tolerant of unknown event types
- Able to merge live deltas into REST-loaded messages
- Ready to trigger a full refetch on sequence gaps or reconnect

---

## 8. Repository layout

```text
r1client/
  package.json                 # npm workspaces and root scripts
  apps/
    web/                       # Vite + SolidJS + Tailwind
      src/
        components/
        features/
          sidebar/
          composer/
          conversation/
          panels/
          settings/
        stores/
        lib/
    server/                    # Fastify + SQLite + OpenCode gateway
      src/
        routes/
        db/
        opencode/
        events/
  packages/
    shared/                    # Zod DTOs, event contracts, shared constants
  ref/                         # existing screenshot, untouched
  README.md
```

Default commands after implementation:

- `npm run dev` — web + BFF
- `npm run build` — production web and server build
- `npm start` — Node serves API and built web page
- `npm test` — unit tests
- `npm run test:e2e` — Playwright tests

---

## 9. Delivery phases

### Phase 0 — Foundation and OpenCode spike

- Create workspace, packages, lint/format/test setup
- Verify OpenCode client/service under Node 24
- Implement health/bootstrap routes
- Connect to local OpenCode and report version/status
- **Done when:** server starts, discovers OpenCode, and `/api/health` reports both healthy.

### Phase 1 — App shell, projects, threads

- Tailwind design tokens and shell matching the screenshot
- Sidebar, top bar, empty state, composer shell
- SQLite migrations and repositories
- Project creation via directory browser or manual path
- Thread create/rename/pin/archive/delete
- Scratch location for no-project threads
- Settings for OpenCode endpoint and theme
- **Done when:** projects and threads survive reload, and the empty workspace visually matches the reference at desktop size.

### Phase 2 — Core chat loop (first usable MVP)

- Create OpenCode session on first prompt
- Send prompt, stream text/reasoning/tool calls
- Markdown, code highlighting, tool cards
- Model and agent pickers
- Stop/interrupt
- Permission and form replies
- Working/error/idle states
- Reconnect and REST resync
- Thread list updates from session events
- **Done when:** a user can create a project, start a thread, stream a real agent response with tool activity, approve a permission, stop a run, reload, and continue with history intact.

### Phase 3 — Core workflows

- `@file`, `$skill`, `/command` autocomplete
- Attachments/images through the blob/prompt attachment flow
- Queue vs steer while busy
- Fork, compact, revert
- Diff/changed-files panel and git status
- Project menu: open in editor, initialize git, project scripts
- Context usage indicator
- FTS thread/message search
- **Done when:** the common day-to-day workflow is available without leaving the page.

### Phase 4 — Terminal and advanced features

- Integrated terminal via BFF WebSocket → OpenCode PTY bridge
- Worktrees and branch controls
- Shell command blocks and background jobs
- Usage/statistics views
- Optional completion notifications and command palette/shortcuts
- **Done when:** terminal sessions survive panel toggles and isolate cleanly per thread/project.

### Phase 5 — Hardening and release

- Keyboard navigation, focus traps, ARIA, contrast, reduced motion
- Responsive drawers/panels
- Playwright end-to-end coverage
- Live smoke test against local `opencode v2.0.26`
- Production build served by Node
- Setup and troubleshooting README
- **Done when:** build, unit tests, mocked E2E, and real OpenCode smoke test all pass.

---

## 10. Testing and acceptance

### Automated

- **Unit:** event reducer, delta merging, reconnect gap, thread/session mapping, migrations, validation
- **API:** BFF routes against a fake OpenCode server
- **E2E:** project creation → thread → streaming response → tool call → permission → stop → reload → reconnect
- **Visual:** screenshot check of the empty workspace and active conversation at desktop and mobile widths

### Live smoke test

Using a real local OpenCode server:

- Create a project directory and thread
- Select a model and agent
- Send a prompt that triggers a file read/tool call
- Approve once and always
- Interrupt a long response
- Restart the BFF/OpenCode service and confirm history resyncs
- Verify final DB state contains metadata only, not duplicated conversation truth

---

## 11. Main risks and mitigations

| Risk | Mitigation |
|---|---|
| OpenCode V2 API is still evolving and partly experimental | Isolate every call in the gateway, pin/test against v2.0.26, validate against `/openapi.json`, degrade gracefully if optional features are missing |
| Event stream has no replay | Sequence numbers, reconnect detection, and mandatory REST resync |
| `@opencode/client` tooling compatibility with npm/Node | Phase 0 spike; fallback to generated fetch adapter |
| Streaming causes slow rendering | Store parts by ID, batch deltas, throttle Markdown parsing, lazy-load highlighting |
| Shell/editor/terminal features are dangerous if exposed remotely | Localhost-only default, no raw proxy, validated workspace roots, explicit opt-in for process launch |
| Stale thread/session state | Reconcile on boot, mark missing sessions, handle external renames/deletions through events |
| Scope creep | Ship Phase 2 as the first usable milestone before terminal/worktrees/notifications |

---

## 12. Defaults unless changed

1. **Local single-user app** on `127.0.0.1`
2. **TypeScript** for maintainability, compiled/served as a plain HTML/CSS/JS web app
3. **Automatic local OpenCode service discovery/start**, with optional explicit URL/token
4. **Build Phases 0–2 first** as the usable MVP, then continue through Phases 3–5
5. Name: **"i1LiteCode"**

## Implementation notes (as built)

- SQLite uses Node 24's built-in `node:sqlite` (`DatabaseSync`, WAL +
  versioned migrations) instead of `better-sqlite3`, whose native build
  was unavailable in this environment.
- Dependencies were installed with Bun (isolated per-workspace
  `node_modules`); npm registry installs timed out here.
- OpenCode sessions are created lazily on first prompt; threads without a
  project run in `~/.local/share/i1litecode/scratch`.
- The BFF assigns sequence numbers to browser SSE events and resyncs via
  REST on reconnect/gap; the client also refetches after upstream reconnects.
- Frontend routing is a small custom History-API router (`/` and
  `/thread/:id`) rather than Solid Router.
- Phases 0–5 are implemented: gateway + persistence, thread UI with
  streaming, tool/permission/form cards, fork/compact/revert, project
  scripts/VCS/diff panel, settings, model/agent catalog pickers, and
  `@file` mentions + slash commands in the composer.
