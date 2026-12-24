https://learn-mcp-step-01.sahirahmedsheikh5.workers.dev/mcp

# Step 01 notes: Hello World, a minimal remote MCP server on Cloudflare

Route: Class (CCDV-F Bootcamp)
Hours: 3
Practice: 1 B, 2 D, 3 A, 4 C, 5 A, 6 C, 7 B, 8 D, 9 B, 10 C, 11 D, 12 C, 13 A, 14 A, 15 D

## What I built and how to run it

A minimal remote MCP server in TypeScript, deployed to Cloudflare Workers and served over Streamable HTTP at `/mcp`, with no auth yet. It exposes two read-only tools, `greet` and `get_time`, each with a Zod schema for its input and output and a plain-text summary alongside the structured content.

`src/index.ts` creates the stateless `createMcpHandler` (from `agents/mcp/server`) once at module level, with `route: "/mcp"`. For every request the handler calls `createServer` in `src/server.ts`, which builds a new `McpServer` (from `@modelcontextprotocol/server`, MCP SDK v2) and registers the two tools. No request data is kept in module scope, so any copy of the Worker can answer any request.

## How to run locally

Run all commands from inside `step-01-hello-world/`:

```bash
npm install
npm run dev
```

`cf dev` builds the Worker and serves it locally. The terminal prints the URL (for example `http://localhost:5173/mcp`; if 5173 is already in use it picks the next free port, so read the line it prints).

## How to test

**Automated tests (Vitest in the Workers runtime).**

```bash
npm test
npm run typecheck
```

`npm test` runs `vp test` with Cloudflare's Vitest plugin (`@cloudflare/vitest-plugin`, `config: true` in `vitest.config.ts`), so the tests execute in the same `workerd` engine as production. The suite sends 20 concurrent `tools/call` requests to `greet` with different names and checks that each response carries its own name, with no cross-talk between requests. It also checks `get_time` defaults to UTC, returns the local time for `Asia/Karachi`, and returns a recoverable `isError` for an unknown zone.

`npm run typecheck` runs `cf workers types && tsc`. TypeScript 7 is used only to type-check (`noEmit`); `cf` builds the code with Cloudflare's Vite plugin.

**Manual test with the MCP Inspector.**

```bash
npx @modelcontextprotocol/inspector
```

In the Inspector, choose **Streamable HTTP**, enter the local `/mcp` URL that `cf dev` printed (for example `http://localhost:5173/mcp`), and click **Connect**. Open the **Tools** tab, then list and call `greet` and `get_time` to see their responses.

## How to deploy

Deploying needs a signed-in Cloudflare CLI and a `workers.dev` subdomain on the account.

```bash
npx cf auth login
npx cf deploy
```

- `npx cf auth login` opens the dashboard in the browser for approval (or prints a device code with `--no-browser`). On this machine the OS keyring was unavailable, so the token was stored in a plaintext config file under the user profile. Approve the browser prompt yourself.
- If the account has never opened **Workers & Pages**, `cf deploy` stops with "You need to register a workers.dev subdomain". Open `https://dash.cloudflare.com/?to=/:account/workers/workers-and-pages` once; Cloudflare creates the subdomain automatically. `cf` has no command for this step.
- `npx cf deploy` builds with `vp build` and uploads the Worker named in `cloudflare.config.ts` (`learn-mcp-step-01`). The output prints the live trigger URL; append `/mcp` for the MCP endpoint.

`compatibilityDate` is `2026-12-23` (today in UTC at build time) and no `nodejs_compat` flag is set, because Node.js compatibility is on by default from 2026-08-04.

## The 2026-07-28 headers (important when testing with curl)

The server speaks only protocol revision **2026-07-28**, and the stateless handler rejects any request whose headers disagree with its body. Every POST to `/mcp` must include:

| Header | Value |
| --- | --- |
| `MCP-Protocol-Version` | `2026-07-28` |
| `Mcp-Method` | the JSON-RPC method, e.g. `tools/list` or `tools/call` |
| `Mcp-Name` | the tool name, e.g. `greet` (for `tools/call`) |

The JSON body's `params._meta` must also carry `io.modelcontextprotocol/protocolVersion: "2026-07-28"`, plus `clientInfo` and `clientCapabilities`. Without these, the handler returns HTTP 400 with JSON-RPC error `-32020` ("the required header is absent" or "headers and body disagree"), not a connection error. Real MCP clients (Claude, ChatGPT, the MCP Inspector) send all of these correctly; only hand-written curl calls need to add them. The Vitest suite includes a `callTool` helper that sets them.

## Connected clients

- **Claude:** added once under **Customize → Connectors → Add custom connector** with the live `/mcp` URL; it works across claude.ai, Claude Desktop and mobile. The Free plan allows one custom connector, so the slot was cleared before adding this one. Screenshot: `claude.png`.
- **ChatGPT:** added under **Settings → Connectors → Advanced → Developer mode** as a custom MCP server with the same URL; called with `@learn-mcp-step-01`. Screenshot: `chatgpt.png`.

## My decisions

- **Stateless handler built once, server per request.** The handler is created at module level in `src/index.ts` because it holds no request data; the `McpServer` is created fresh in `createServer()` for every request, because anything at module level lives as long as the isolate and would be shared across concurrent users.
- **Read-only tools with full annotations.** Both tools set `readOnlyHint: true` and `destructiveHint: false`; `greet` is idempotent, `get_time` is not. Each tool has a title, a description that says what it does and when to use it, and Zod schemas for input and output.
- **Error handling for `get_time`.** An unknown IANA zone name returns a recoverable `isError` result with a hint to use an IANA name, rather than throwing an opaque error. Validity is checked by letting `Intl.DateTimeFormat` throw and catching it.
- **One clock reading.** After review, `now = new Date()` is read once so the human-readable time and the ISO 8601 instant can never disagree.

## Reflection

- What I learned: How to build and deploy a stateless remote MCP server on Cloudflare Workers using createMcpHandler and MCP SDK v2, verify it with Vitest and MCP Inspector, and connect it to both Claude and ChatGPT.
- What was hard and how I got past it: Completing the Cloudflare CLI device-code login, activating the workers.dev subdomain from the updated dashboard, and clearing the Free-plan connector slot in Claude before connecting the live server.
- What I will learn next on my own: Designing richer tool schemas, annotations, and error handling for real Stockroom workflows in Step 02.
