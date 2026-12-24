import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

const SERVER_NAME = "learn-mcp-step-01";
const SERVER_VERSION = "0.1.0";

const greetInput = z.object({
	name: z.string().min(1).max(100).describe("The first name of the person to greet."),
});

const greetOutput = z.object({
	message: z.string().describe("The greeting, ready to show to the user as-is."),
});

const getTimeInput = z.object({
	timezone: z
		.string()
		.min(1)
		.max(64)
		.optional()
		.describe("IANA time zone name, such as Asia/Karachi or Europe/London. Leave it out for UTC."),
});

const getTimeOutput = z.object({
	iso: z.string().describe("The current instant as ISO 8601, in UTC."),
	formatted: z.string().describe("The same instant written out in the requested time zone."),
	timezone: z.string().describe("The IANA time zone that `formatted` is written in."),
});

const dateTimeFormat: Intl.DateTimeFormatOptions = {
	weekday: "long",
	year: "numeric",
	month: "long",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
	second: "2-digit",
	timeZoneName: "short",
};

/**
 * Builds a new MCP server with this step's tools registered.
 *
 * The stateless handler calls this once per request, so no server, tool or
 * request state is shared between requests.
 */
export function createServer(): McpServer {
	const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

	server.registerTool(
		"greet",
		{
			title: "Greet a person",
			description:
				"Greet one person by name with a short friendly welcome. Use it when the user asks you to greet someone, or wants a welcome message to pass on.",
			inputSchema: greetInput,
			outputSchema: greetOutput,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ name }) => {
			const message = `Hello, ${name}! Welcome to Stockroom.`;
			return {
				content: [{ type: "text", text: message }],
				structuredContent: { message },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Get the current date and time, both as a UTC ISO 8601 instant and as a readable string. Pass an IANA time zone such as Asia/Karachi to get that zone's local time; without one it returns UTC. Use this for questions about the time or date now, not to convert a date the user supplies.",
			inputSchema: getTimeInput,
			outputSchema: getTimeOutput,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ timezone }) => {
			const zone = timezone ?? "UTC";
			const now = new Date();
			let formatted: string;
			try {
				formatted = new Intl.DateTimeFormat("en-US", {
					...dateTimeFormat,
					timeZone: zone,
				}).format(now);
			} catch {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `"${zone}" is not a time zone I recognise. Use an IANA name such as Asia/Karachi, Europe/London or America/New_York, or leave the timezone out for UTC.`,
						},
					],
				};
			}

			// One reading of the clock for both fields, so the readable time and
			// the ISO instant can never disagree.
			const iso = now.toISOString();
			return {
				content: [{ type: "text", text: `It is ${formatted} (${iso}).` }],
				structuredContent: { iso, formatted, timezone: zone },
			};
		},
	);

	return server;
}
