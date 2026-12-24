import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data: for every
// request the handler calls `createServer` to build a new MCP server.
const handler = createMcpHandler(createServer, { route: "/mcp" });

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
