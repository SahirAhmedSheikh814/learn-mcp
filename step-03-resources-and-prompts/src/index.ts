import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data: for every
// request the handler calls `createServer` to build a new MCP server.
//
// `notify` belongs to the handler, not to a server instance, because the
// handler is the one thing that outlives a request. A `subscriptions/listen`
// stream is held open on the handler, so only the handler's notifier can
// publish to the streams that are open right now.
const handler = createMcpHandler(() => createServer({ notify: handler.notify }), {
	route: "/mcp",
});

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
