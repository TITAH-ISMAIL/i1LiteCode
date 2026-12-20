# i1LiteCode

A local, single-user web client, backed by a Node.js
BFF (Fastify), SQLite, and a local [OpenCode](https://opencode.ai) server
(V2 API via `@opencode/client`). SolidJS + Tailwind CSS v4 frontend.

![i1LiteCode screenshot](screenshots/screenshot-2026-12-20_19-32-49.png)

## Architecture

```
apps/web        SolidJS SPA (Vite, Tailwind v4) — sidebar, threads, composer,
                streaming messages, tool cards, permission/form cards,
                changes/Git/scripts panel, settings
apps/server     Fastify BFF — SQLite (node:sqlite, WAL), OpenCode gateway,
                sequenced SSE event bridge at /api/stream, REST API
packages/shared DTO types + Zod input schemas shared by web and server
data/           i1litecode.db (gitignored)
```

Threads are stored locally and mapped to OpenCode sessions, which are created
lazily on the first prompt. Local threads without a project run in a scratch
directory (`~/.local/share/i1litecode/scratch`).

## Prerequisites

- Node 24+ (uses the built-in `node:sqlite`)
- Bun (used for installs) or npm with workspaces
- A running/authenticated OpenCode setup — the BFF discovers
  `~/.config/opencode/service.json` and spawns `opencode serve --service`
  when no service is registered.

## Run

```bash
# install (from repo root)
bun install        # or: npm install

# development (server :8787 + vite :5173 with /api proxy)
npm run dev

# production build + serve from the BFF
npm run build
npm start          # http://127.0.0.1:8787
```

Open http://127.0.0.1:5173 (dev) — pick a model (free-tier OpenRouter models
work well for testing), optionally add a project folder, and send a prompt.

## Notes

- The BFF event bridge assigns sequence numbers to browser SSE events and
  triggers a REST resync on reconnects/gaps, so the UI stays consistent even
  if the tab sleeps.
- Permission requests and dynamic forms from OpenCode surface as inline
  cards in the thread view.
- Access mode is a per-thread preference; OpenCode's own permission rules
  still apply. All network traffic stays on loopback.
