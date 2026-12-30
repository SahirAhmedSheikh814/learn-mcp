https://learn-mcp-step-03.sahirahmedsheikh5.workers.dev/mcp

# Step 03 notes: Resources and Prompts: The Other Two MCP Primitives

Route: Class (CCDV-F Bootcamp)
Hours: 2
Practice: 1 C, 2 C, 3 D, 4 A, 5 C, 6 D, 7 D, 8 B, 9 A, 10 A, 11 C, 12 D, 13 B, 14 A, 15 D

## What I built

Step 03 builds on the Step 02 notes server so the same customer notes in Cloudflare Workers KV are exposed across all three MCP primitives—**tools**, **resources**, and **prompts**—while keeping Step 02's deployment and data separate.

- **Four notes tools** in `src/server.ts` (`list_notes`, `get_note`, `create_note`, `delete_note`): unchanged in behavior, with tight Zod 4 schemas, `structuredContent` alongside text, recoverable `isError` responses, and safety annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
- **`note://{id}` resource template (`resources/list` and `resources/read`)** in `src/server.ts` and `src/notes.ts`:
  - `resources/list` uses `listNoteSummaries(env)` to page through KV keys under `note:` and build resource entries (`uri: note://{id}`, `name: Note: <tag>`, `description`, `mimeType: "text/plain"`) from key metadata alone, without reading every note's value.
  - `resources/read` matches `note://{id}`, reads the note via `getNote(env, id)`, and returns its plain-text body (`note.text`) with `cacheHint: { ttlMs: 60_000, cacheScope: "private" }`. Unknown or non-UUID IDs throw `ResourceNotFoundError` (`-32602`) pointing back to `list_notes` or `resources/list`.
- **`resources/list_changed` notifications via handler notify controls:**
  - `src/index.ts` creates one module-level `createMcpHandler(() => createServer({ notify: handler.notify }), { route: "/mcp" })` and passes `handler.notify` into `createServer`.
  - Both `create_note` and `delete_note` call `notify?.resourcesChanged()` after a successful KV mutation (and do not notify when a write fails).
- **`summarize_notes` prompt** in `src/server.ts`:
  - Accepts an optional `tag` string argument (max 32 chars).
  - Returns a single `user` message instructing the model to call `list_notes` (optionally filtered by the lowercased tag) or read any already-attached note resources, group findings by tag, cite note IDs, and list follow-ups without inventing missing notes.
- **Dedicated Step 03 Workers KV namespace:** bound as `NOTES` in `cloudflare.config.ts` (`id: "6ae7738160584a76985d00fe6c09a1df"`) for the `learn-mcp-step-03` Worker, separate from Step 02's Worker and KV namespace.

## List-changed notifications

In `src/index.ts`, `createServer` runs once per HTTP request, so a `McpServer` instance never outlives a single request. `handler` (`createMcpHandler(...)`) lives at module scope and owns the `InMemoryServerEventBus` that feeds open `subscriptions/listen` SSE streams. Passing `handler.notify` into `createServer` lets `create_note` and `delete_note` publish `resources_list_changed` events to that bus.

Because that event bus is in-memory on the handler, a `resources/list_changed` notification only reaches clients that currently hold an open `subscriptions/listen` stream on the **same handler instance** (same Worker isolate). Clients connected to a different Worker isolate, or clients that do not hold a `subscriptions/listen` stream open, will not receive the push notification. That is fine for this step because `resources/list` always reads directly from KV when requested (and `cacheHint` bounds client caching), while cross-isolate fan-out belongs in later stateful steps (such as Durable Objects in Step 11).

To watch a notification arrive locally against `npm run dev` (replace `5173` if `cf dev` chooses another port):

1. Hold a `subscriptions/listen` SSE stream open in terminal 1:

```bash
curl -N -X POST http://localhost:5173/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: subscriptions/listen" \
  -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1.0"},"io.modelcontextprotocol/clientCapabilities":{}}}}'
```

2. Create a note in terminal 2 while terminal 1 is open, and watch `notifications/resources/list_changed` appear in terminal 1:

```bash
curl -s -X POST http://localhost:5173/mcp \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2026-07-28" \
  -H "Mcp-Method: tools/call" \
  -H "Mcp-Name: create_note" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"text":"Called Ali at Karachi Foods, wants price list Friday","tag":"pricing"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"curl","version":"1.0"},"io.modelcontextprotocol/clientCapabilities":{}}}}'
```

## Why MCP prompts are rarely used today vs. Skills over MCP (Step 10)

| Aspect | MCP Prompts (Step 03) | Skills over MCP (Step 10) |
| --- | --- | --- |
| **Who picks it** | The **user** explicitly chooses a prompt from a slash menu or prompt picker and fills in arguments. | The **model** decides when to load a skill based on its description and the user's natural-language request. |
| **When it loads** | Only when a person manually invokes the prompt at the start of a turn; the server returns `messages[]` into the conversation. | On demand when the model recognizes a matching task during any conversation, by reading the `skill://` resource via `resources/read`. |
| **Cross-client support** | Inconsistent: some clients (like ChatGPT today) do not surface an MCP prompts menu at all, and even where supported, users rarely remember to open menus. | Works naturally across clients because the model triggers the workflow from plain conversation without relying on host-specific prompt UI. |

Prompts are still useful when a user specifically wants a deterministic, menu-triggered starting template, whereas Skills over MCP have largely replaced prompts for reusable procedures.

## Tool, resource, or prompt? (Whole-server review)

| Feature | Primitive | Who controls it | Why it belongs here | What should move in later steps |
| --- | --- | --- | --- | --- |
| `list_notes` | Tool | Model | Model needs to search, filter by `tag`, sort, and paginate notes autonomously during a conversation. | Add user/tenant auth and per-tenant scoping in Step 04+. |
| `get_note` | Tool | Model | Model needs to fetch one full note by UUID after finding its ID. | Add ownership/tenant verification in Step 04+. |
| `create_note` | Tool | Model | Mutating write with side effects (`idempotentHint: false`) triggered when the user asks to save a note. | Scope writes to the authenticated user/tenant in Step 04+. |
| `delete_note` | Tool | Model | Destructive mutation (`destructiveHint: true`) that removes a note by UUID. | Enforce authorization and tenant ownership before deleting in Step 04+. |
| `note://{id}` | Resource template | App / User | Read-only plain-text note at a stable URI that a user can attach directly to a chat without asking the model to search. | Enforce caller ownership on `resources/read` and scope `resources/list` to the signed-in tenant in Step 04+. |
| `summarize_notes` | Prompt | User | A repeatable user-initiated workflow ("summarize my notes, optionally by tag") built as a message template. | Move this reusable summarization procedure to a **Skill over MCP (`skill://`)** in Step 10 so the model can apply it automatically without a prompt menu, and keep the prompt only if menu-driven invocation is desired. |

## How to run locally

Run all commands from inside `step-03-resources-and-prompts/`:

```bash
npm install
npm run dev
```

`cf dev` builds the Worker and serves the MCP endpoint locally (for example `http://localhost:5173/mcp`), backed by local simulated KV state under `.cloudflare/state`.

## How to test

```bash
npm run typecheck
npm test
npm run check
```

- `npm run typecheck` runs `cf workers types && tsc` to verify Worker bindings and TypeScript types.
- `npm test` runs `vp test` in the `workerd` runtime via `@cloudflare/vitest-plugin`. The 32 tests in `test/index.test.ts` cover tool definitions and annotations, tight input schemas, `create_note`/`list_notes`/`get_note`/`delete_note` behavior and recoverable errors, KV persistence, `note://{id}` resource template listing, `resources/list` metadata-only ordering, `resources/read` content and `-32602` not-found handling, `summarize_notes` prompt listing and tag-scoped messages, `subscriptions/listen` acknowledgments and `resources_list_changed` notifications on creates/deletes (and silence on failed writes), and 20 concurrent creates.
- `npm run check` runs `cf workers types && vp check` for formatting and linting.

## How to deploy

```bash
npx cf deploy
```

Or `npm run deploy`. This builds the Worker and deploys `learn-mcp-step-03` with its dedicated `NOTES` KV binding to `https://learn-mcp-step-03.sahirahmedsheikh5.workers.dev/mcp`.

## Connected clients

All three targets (Claude, ChatGPT, and MCP Inspector) were tested against the live deployed `/mcp` endpoint.

**ChatGPT support status today:** ChatGPT exposes the server's four tools over custom MCP (`@learn-mcp-step-03`), while MCP resources and prompts UI are not surfaced in ChatGPT today. Resources (`note://{id}`) and prompts (`summarize_notes`) were verified in both claude.ai and MCP Inspector.

| Screenshot | Client | Shows |
| --- | --- | --- |
| `claude.png` | Claude | `Note: pricing` attached as an MCP resource in claude.ai and answered directly from the attached resource |
| `claude-2.png` | Claude | `summarize_notes` prompt (`summarize_notes_text`) invoked with `tag: pricing` in claude.ai |
| `claude-3.png` | Claude | Claude connector details page for `learn-mcp-step-03` showing Read-only vs Write/delete tools |
| `chatgpt.png` | ChatGPT | `@learn-mcp-step-03` listing saved notes in ChatGPT |
| `chatgpt-2.png` | ChatGPT | Continuation of ChatGPT's saved notes output and database summary |
| `chatgpt-3.png` | ChatGPT | ChatGPT plugin settings page for `learn-mcp-step-03` |
| `inspector.png` | MCP Inspector | MCP Inspector connected to the live `/mcp` server showing `PROMPTS/GET` (`summarize_notes` with `tag: pricing`), `RESOURCES/READ` (`note://{id}`), and `RESOURCES/TEMPLATES/LIST` all succeeding |

## Reflection

- What I learned: How the three MCP primitives split control (model chooses tools, app/user chooses resources, user chooses prompts), how `note://{id}` resource templates and list-changed notifications work, and why Skills over MCP are replacing prompts for reusable procedures.
- What was hard and how I got past it: Wiring dynamic KV-backed resource listing and `resources/read` alongside the existing tools, refreshing the Claude connector cache so newly created notes appear as attachable resources, and verifying protocol-level resources and prompts in MCP Inspector alongside Claude and ChatGPT.
- What I will learn next on my own: Adding user sign-in, companies (tenants), and role-based authorization with Better Auth and Cloudflare D1 in Step 04.
