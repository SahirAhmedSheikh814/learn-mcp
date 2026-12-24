import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

const MCP_URL = "https://example.com/mcp";
const PROTOCOL_VERSION = "2026-07-28";

type ToolResult = {
	content?: Array<{ type: string; text?: string }>;
	structuredContent?: {
		message?: string;
		iso?: string;
		formatted?: string;
		timezone?: string;
	};
	isError?: boolean;
};

type ToolArgs = { name?: string; timezone?: string };

async function callTool(name: string, args: ToolArgs, id: number): Promise<ToolResult> {
	const response = await exports.default.fetch(
		new Request(MCP_URL, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				// The 2026-07-28 spec repeats the request's version, method and tool
				// name in headers, and rejects a request whose headers disagree
				// with its body.
				"MCP-Protocol-Version": PROTOCOL_VERSION,
				"Mcp-Method": "tools/call",
				"Mcp-Name": name,
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id,
				method: "tools/call",
				params: {
					name,
					arguments: args,
					_meta: {
						"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
						"io.modelcontextprotocol/clientInfo": {
							name: "step-01-test",
							version: "0.1.0",
						},
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
	);

	expect(response.status).toBe(200);

	const body = await response.json<
		{ result: ToolResult } | { error: { code: number; message: string } }
	>();

	if ("error" in body) {
		throw new Error(`tools/call failed: ${body.error.message}`);
	}
	return body.result;
}

describe("stateless handler", () => {
	it("answers 20 concurrent greet calls, each with its own name", async () => {
		const names = Array.from({ length: 20 }, (_, index) => `Learner ${index + 1}`);

		const results = await Promise.all(
			names.map((name, index) => callTool("greet", { name }, index + 1)),
		);

		results.forEach((result, index) => {
			const name = names[index];
			expect(result.structuredContent?.message).toBe(`Hello, ${name}! Welcome to Stockroom.`);
			expect(result.content?.[0]?.text).toContain(name);
		});

		const messages = new Set(results.map((result) => result.content?.[0]?.text));
		expect(messages.size).toBe(names.length);
	});
});

describe("get_time", () => {
	it("defaults to UTC and returns a parseable instant", async () => {
		const result = await callTool("get_time", {}, 101);

		expect(result.isError).toBeUndefined();
		expect(result.structuredContent?.timezone).toBe("UTC");
		expect(Date.parse(String(result.structuredContent?.iso))).not.toBeNaN();
	});

	it("returns the local time for a named zone", async () => {
		const [utc, karachi] = await Promise.all([
			callTool("get_time", {}, 102),
			callTool("get_time", { timezone: "Asia/Karachi" }, 103),
		]);

		expect(karachi.isError).toBeUndefined();
		expect(karachi.structuredContent?.timezone).toBe("Asia/Karachi");
		// Intl renders the zone as an offset (here "GMT+5"), so compare the two
		// readings rather than look for the zone's name in the text.
		expect(karachi.structuredContent?.formatted).not.toBe(utc.structuredContent?.formatted);
	});

	it("returns a recoverable error for an unknown zone", async () => {
		const result = await callTool("get_time", { timezone: "Mars/Olympus" }, 109);

		expect(result.isError).toBe(true);
		expect(result.content?.[0]?.text).toContain("IANA");
	});
});
