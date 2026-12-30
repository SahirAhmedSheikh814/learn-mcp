https://learn-mcp-step-02.sahirahmedsheikh5.workers.dev/mcp

# Step 02 notes: Designing Good Tools

Route: Class (CCDV-F Bootcamp)
Hours: 2
Practice: 1 C, 2 C, 3 A, 4 C, 5 C, 6 D, 7 B, 8 B, 9 A, 10 B, 11 D, 12 A, 13 D, 14 A, 15 B

## What I built and how to run it

Step 02 replaces the step 01 demo tools (`greet`, `get_time`) with a small notes toolset for Stockroom's sales reps, stored in Cloudflare Workers KV. The server still has no auth and no per-user scope; that arrives in step 4.

**The four tools** in `src/server.ts`:

| Tool | What it does | Annotations |
| --- | --- | --- |
| `list_notes` | Lists saved notes, newest first, optionally filtered by `tag`, with `limit` (1–50, default 20) and `sort` (`newest` \| `oldest`) | `readOnlyHint: true`, `idempotentHint: true` |
| `get_note` | Reads one note in full by its UUID | `readOnlyHint: true`, `idempotentHint: true` |
| `create_note` | Saves a note from `text` (max 200 chars) and `tag` (max 32, lowercased) | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false` |
| `delete_note` | Deletes one note for good by its UUID, returning it as it was | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true` |

**Workers KV, not the Worker's memory.** The namespace is bound as `NOTES` in `cloudflare.config.ts` (id `fb7d031c24a44b8194601d5976617f06`) and created with `npx cf kv namespaces create --title learn-mcp-step-02-notes`. Notes are stored under `note:<uuid>` with the tag and date repeated as KV metadata, so a filtered list needs no value reads. `src/notes.ts` follows KV's list cursor to the end because KV pages at 1,000 keys, and every value is re-validated against the Zod schema on the way out, since a KV value can be anything.

**The bad-vs-good comparison.** `src/bad-design-example.ts` holds one deliberately awful tool (`notes_helper`: vague name, no description, single-letter fields `q`/`n`/`a`/`data`, no constraints, `{ result: unknown }`, silent nulls). Nothing imports it, so it is never registered and never reaches a model. `TOOL-COMPARISON.md` puts it beside `list_notes` and explains, row by row, why the good version gets picked and called correctly.

## How to run locally

Run all commands from inside `step-02-tool-design/`:

```bash
npm install
npm run dev
```

`cf dev` builds the Worker and serves it locally. Read the URL the terminal prints (for example `http://localhost:5173/mcp`); if 5173 is taken it picks the next free port. The local KV namespace is simulated under `.cloudflare/state`, separate from the deployed one.

## How to test

```bash
npm test
npm run typecheck
npx vp check
```

`npm test` runs `vp test` through Cloudflare's Vitest plugin, so the tests run in the same `workerd` engine as production. There are 18 tests in `test/index.test.ts`, covering:

- **Tool definitions:** exactly four tools, each with a description over 60 characters, an `inputSchema`, an `outputSchema` and all three annotation hints.
- **Annotations:** `readOnlyHint` on both reads, `destructiveHint` on the delete, and `idempotentHint: false` on `create_note`.
- **Tight schemas:** `text` capped at 200, `tag` at 32, `sort` restricted to an enum, `list_notes` requiring nothing because it has defaults.
- **KV persistence:** a note read straight from `env.NOTES` with no tool involved, and the same note still there on a later request.
- **Behaviour:** tag filtering in any case, `total` and `hasMore` when a limit cuts the list short, `sort` in both directions, and 20 concurrent creates with no cross-talk.
- **Recoverable errors:** a missing note ID, an ID that isn't a UUID, an over-long note, `limit: 51` and `sort: "backwards"` all return `isError: true` with a message that names the next tool to call.

`npm run typecheck` runs `cf workers types && tsc` with TypeScript 7 in `noEmit` mode, so the `.cloudflare/types` bindings stay in step with the config. `npx vp check` formats and lints. A `beforeEach` hook empties the `note:` prefix so each test starts clean.

## How to deploy

```bash
npx cf deploy
```

It builds with `vp build` and uploads `learn-mcp-step-02` with the `NOTES` binding attached, then prints the trigger URL; append `/mcp` for the endpoint. Step 01 keeps its own Worker, its own KV namespace and its own data, so both stay live together.

I verified the deployed endpoint with curl, not only the tests: `tools/list` returned all four tools with their schemas and annotations, and a create → list → get → delete cycle worked against the real namespace, ending with the tag lowercased and a missing ID producing the recoverable error.

## Connected clients

The live `/mcp` URL was added to both clients, and every tool was exercised through the real connector rather than only in tests. The screenshots below cover all four tools, including a recoverable error, in each client.

**Claude** — added once as a custom connector, so it works across claude.ai, Claude Desktop and mobile.

| Screenshot | Shows |
| --- | --- |
| `claude.png` | `create_note` saving a note, then `list_notes` showing it back |
| `claude-2.png` | A recoverable `get_note` error for an unknown ID, `list_notes` as the recovery step, then `delete_note` |
| `claude-3.png` | The connector's details page, where Claude lists the tools as read-only versus write/delete, taken from the annotations |

**ChatGPT** — added under **Settings → Connectors → Advanced → Developer mode** as a custom MCP server with the same URL, and called with `@learn-mcp-step-02`.

| Screenshot | Shows |
| --- | --- |
| `chatgpt.png` | `list_notes` |
| `chatgpt-2.png` | A `create_note` request, then `get_note` |
| `chatgpt-3.png` | `get_note` confirming what was saved, then `delete_note` |
| `chatgpt-4.png` | The plugin's settings page for `learn-mcp-step-02` |

## My decisions

- **Names and descriptions use the reps' words, not mine.** `list_notes` and `create_note` share the words a rep actually types ("show my notes", "note that…"), because claude.ai searches a connector's tools on demand and a tool whose name shares nothing with the request can be missed entirely. Each description also names the sibling to use instead, so `get_note` says "call list_notes first if you have no ID".
- **A free-text tag, not an enum.** Stockroom's reps invent tags every week ("new grinder", "asks for decaf"), so an enum would refuse next week's word. The length limit keeps the input tight without closing the vocabulary; labels are stored lowercase so a filter matches whatever case the model sends.
- **Two annotations were not obvious.** `create_note` is not destructive — it never removes anything — but it is **not** idempotent, because every call mints a new UUID and a retry leaves a second note. `delete_note` is destructive but *is* idempotent: a second delete finds nothing, so repeating it cannot do more harm.
- **Errors carry the next step.** A missing note returns `isError: true` naming the ID it searched and pointing at `list_notes`, rather than an empty string, so the model can recover instead of guessing whether the note is gone or the ID was wrong.
- **Structured content beside text, always.** Every tool returns a typed `outputSchema` plus a short text line, because some hosts read only text and the step 09 widget will read only the fields.
- **A limit, not a cursor.** I chose `limit` with `total` and `hasMore` over cursor pagination. This step's lists are short, and a cursor would add a concept before the data warrants it; `hasMore` tells the model when to raise the limit or filter by tag.
- **The server mints every ID.** `create_note` takes no ID from the model, so a retry can never overwrite a different note by accident. The cost is that a retried create leaves a second note, which is exactly why `idempotentHint` is `false`.

## Reflection

- What I learned: How to design MCP tools that models select reliably using clear names, user-vocabulary descriptions, strict Zod schemas, structuredContent, safety annotations, recoverable errors, and Cloudflare Workers KV for stateless persistence.
- What was hard and how I got past it: Separating read and destructive operations with accurate annotations and wiring the Workers KV namespace binding cleanly in `cloudflare.config.ts` while keeping the server stateless.
- What I will learn next on my own: Using MCP Resources and Prompts alongside Tools in Step 03 so clients can browse context and reuse structured workflows.
