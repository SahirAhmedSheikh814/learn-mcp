import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

const MCP_URL = "https://example.com/mcp";
const PROTOCOL_VERSION = "2026-07-28";

type Note = { id: string; text: string; tag: string; createdAt: string };

type ToolResult = {
	content?: Array<{ type: string; text?: string }>;
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
};

type ToolArgs = Record<string, unknown>;

let nextId = 1;

async function callTool(name: string, args: ToolArgs): Promise<ToolResult> {
	const id = nextId++;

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
							name: "step-02-test",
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

type ToolDefinition = {
	name: string;
	description?: string;
	inputSchema?: {
		type: string;
		properties?: Record<string, { type?: string; maxLength?: number; enum?: string[] }>;
		required?: string[];
	};
	outputSchema?: { type: string; properties?: Record<string, unknown> };
	annotations?: {
		readOnlyHint?: boolean;
		destructiveHint?: boolean;
		idempotentHint?: boolean;
	};
};

async function listTools(): Promise<ToolDefinition[]> {
	const response = await exports.default.fetch(
		new Request(MCP_URL, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				"MCP-Protocol-Version": PROTOCOL_VERSION,
				"Mcp-Method": "tools/list",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: nextId++,
				method: "tools/list",
				params: {
					_meta: {
						"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
						"io.modelcontextprotocol/clientInfo": {
							name: "step-02-test",
							version: "0.1.0",
						},
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
	);

	expect(response.status).toBe(200);
	const body = await response.json<{ result: { tools: ToolDefinition[] } }>();
	return body.result.tools;
}

function notesOf(result: ToolResult): Note[] {
	return (result.structuredContent?.notes ?? []) as Note[];
}

function noteOf(result: ToolResult): Note {
	return result.structuredContent?.note as Note;
}

async function newNote(text: string, tag = "pricing"): Promise<Note> {
	const result = await callTool("create_note", { text, tag });
	expect(result.isError).toBeUndefined();
	return noteOf(result);
}

beforeEach(async () => {
	// KV outlives a test, so each test starts from an empty notes list.
	const keys = await env.NOTES.list({ prefix: "note:" });
	await Promise.all(keys.keys.map((key) => env.NOTES.delete(key.name)));
});

describe("tool definitions", () => {
	it("exposes exactly the four notes tools, with title, description and both schemas", async () => {
		const tools = await listTools();

		expect(tools.map((tool) => tool.name).sort()).toEqual([
			"create_note",
			"delete_note",
			"get_note",
			"list_notes",
		]);

		for (const tool of tools) {
			expect(tool.description?.length ?? 0).toBeGreaterThan(60);
			expect(tool.inputSchema?.type).toBe("object");
			// Every tool returns structured content, so every tool declares a schema.
			expect(tool.outputSchema?.type).toBe("object");
			// The Anthropic Directory requires all three hints on every tool.
			expect(tool.annotations?.readOnlyHint).toBeDefined();
			expect(tool.annotations?.destructiveHint).toBeDefined();
		}
	});

	it("marks the reads read-only and the delete destructive", async () => {
		const tools = await listTools();
		const byName = new Map(tools.map((tool) => [tool.name, tool]));

		expect(byName.get("list_notes")?.annotations?.readOnlyHint).toBe(true);
		expect(byName.get("get_note")?.annotations?.readOnlyHint).toBe(true);
		expect(byName.get("list_notes")?.annotations?.destructiveHint).toBe(false);

		expect(byName.get("delete_note")?.annotations?.destructiveHint).toBe(true);
		expect(byName.get("delete_note")?.annotations?.readOnlyHint).toBe(false);

		// create_note only adds, and every call adds a new note, so a retry adds one.
		expect(byName.get("create_note")?.annotations?.readOnlyHint).toBe(false);
		expect(byName.get("create_note")?.annotations?.destructiveHint).toBe(false);
		expect(byName.get("create_note")?.annotations?.idempotentHint).toBe(false);
	});

	it("keeps the input schemas tight", async () => {
		const byName = new Map((await listTools()).map((tool) => [tool.name, tool]));

		const create = byName.get("create_note")?.inputSchema;
		expect(create?.required?.sort()).toEqual(["tag", "text"]);
		expect(create?.properties?.text?.maxLength).toBe(200);
		expect(create?.properties?.tag?.maxLength).toBe(32);

		const list = byName.get("list_notes")?.inputSchema;
		expect(list?.properties?.sort?.enum).toEqual(["newest", "oldest"]);
		// Nothing is required to list: the defaults describe the common case.
		expect(list?.required ?? []).toEqual([]);
	});
});

describe("create_note", () => {
	it("saves a note and returns it as structured content and as text", async () => {
		const result = await callTool("create_note", {
			text: "Called Ali at Karachi Foods, wants a price list on Friday",
			tag: "Pricing",
		});

		expect(result.isError).toBeUndefined();
		const note = noteOf(result);
		expect(note.id).toMatch(/^[0-9a-f-]{36}$/);
		expect(note.text).toBe("Called Ali at Karachi Foods, wants a price list on Friday");
		// Tags are stored in lowercase so a filter matches whatever the model sends.
		expect(note.tag).toBe("pricing");
		expect(Date.parse(note.createdAt)).not.toBeNaN();

		const text = result.content?.[0]?.text ?? "";
		expect(text).toContain(note.id);
		expect(text).toContain("Karachi Foods");
	});

	it("rejects an empty note and a note over 200 characters", async () => {
		const empty = await callTool("create_note", { text: "   ", tag: "pricing" });
		expect(empty.isError).toBe(true);

		const tooLong = await callTool("create_note", { text: "x".repeat(201), tag: "pricing" });
		expect(tooLong.isError).toBe(true);

		// Neither bad call left anything behind.
		const listed = await callTool("list_notes", {});
		expect(notesOf(listed)).toHaveLength(0);
	});
});

describe("KV persistence", () => {
	it("keeps the notes in KV, not in the Worker's memory", async () => {
		const note = await newNote("Asked about the new coffee grinder", "equipment");

		// Read straight from the namespace, bypassing the tools entirely.
		const stored = await env.NOTES.get<Note>(`note:${note.id}`, "json");
		expect(stored).toEqual(note);
	});

	it("survives a fresh request, because every request gets a new server", async () => {
		const note = await newNote("Wants decaf on the next order", "orders");
		const fetched = await callTool("get_note", { id: note.id });
		expect(noteOf(fetched)).toEqual(note);
	});
});

describe("list_notes", () => {
	it("lists notes newest first, and oldest first on request", async () => {
		await newNote("First call", "sales");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await newNote("Second call", "sales");

		const newest = notesOf(await callTool("list_notes", {}));
		expect(newest.map((note) => note.text)).toEqual(["Second call", "First call"]);

		const oldest = notesOf(await callTool("list_notes", { sort: "oldest" }));
		expect(oldest.map((note) => note.text)).toEqual(["First call", "Second call"]);
	});

	it("filters by tag, whatever case the tag arrives in", async () => {
		await newNote("Price list sent", "pricing");
		await newNote("Delivery moved to Tuesday", "delivery");

		const result = await callTool("list_notes", { tag: "PRICING" });
		const notes = notesOf(result);
		expect(notes).toHaveLength(1);
		expect(notes[0]?.text).toBe("Price list sent");
		expect(result.structuredContent?.total).toBe(1);
	});

	it("reports the full total and hasMore when the limit cuts the list short", async () => {
		for (let index = 1; index <= 3; index++) {
			await newNote(`Note ${index}`, "sales");
		}

		const result = await callTool("list_notes", { limit: 2 });
		expect(notesOf(result)).toHaveLength(2);
		expect(result.structuredContent?.total).toBe(3);
		expect(result.structuredContent?.hasMore).toBe(true);
		expect(result.content?.[0]?.text).toContain("1 more matched");
	});

	it("answers an empty store and an unknown tag in a way the model can act on", async () => {
		const empty = await callTool("list_notes", {});
		expect(empty.isError).toBeUndefined();
		expect(empty.structuredContent?.total).toBe(0);
		expect(empty.content?.[0]?.text).toContain("create_note");

		await newNote("Price list sent", "pricing");
		const unknownTag = await callTool("list_notes", { tag: "nonsense" });
		expect(unknownTag.isError).toBeUndefined();
		expect(unknownTag.content?.[0]?.text).toContain("without a tag");
	});

	it("rejects a limit above the cap and an unknown sort order", async () => {
		const tooMany = await callTool("list_notes", { limit: 51 });
		expect(tooMany.isError).toBe(true);

		const badSort = await callTool("list_notes", { sort: "backwards" });
		expect(badSort.isError).toBe(true);
	});
});

describe("get_note", () => {
	it("returns one note by ID", async () => {
		const note = await newNote("Called Ali at Karachi Foods", "sales");
		const result = await callTool("get_note", { id: note.id });

		expect(result.isError).toBeUndefined();
		expect(noteOf(result)).toEqual(note);
		expect(result.content?.[0]?.text).toContain("Karachi Foods");
	});

	it("returns a recoverable error for an ID that does not exist", async () => {
		const result = await callTool("get_note", {
			id: "00000000-0000-4000-8000-000000000000",
		});

		expect(result.isError).toBe(true);
		const text = result.content?.[0]?.text ?? "";
		expect(text).toContain("list_notes");
		expect(text).toContain("00000000-0000-4000-8000-000000000000");
	});

	it("rejects an ID that is not a UUID before it reaches KV", async () => {
		const result = await callTool("get_note", { id: "../../etc/passwd" });
		expect(result.isError).toBe(true);
	});
});

describe("delete_note", () => {
	it("deletes the note and returns it as it was", async () => {
		const note = await newNote("Wrong customer name", "sales");

		const result = await callTool("delete_note", { id: note.id });
		expect(result.isError).toBeUndefined();
		expect(result.structuredContent?.deleted).toBe(true);
		expect(noteOf(result)).toEqual(note);

		const after = await callTool("get_note", { id: note.id });
		expect(after.isError).toBe(true);

		const stored = await env.NOTES.get(`note:${note.id}`);
		expect(stored).toBeNull();
	});

	it("returns a recoverable error when the note is already gone", async () => {
		const note = await newNote("Temporary note", "sales");
		await callTool("delete_note", { id: note.id });

		const again = await callTool("delete_note", { id: note.id });
		expect(again.isError).toBe(true);
		expect(again.content?.[0]?.text).toContain("list_notes");
	});
});

describe("stateless handler", () => {
	it("answers 20 concurrent creates, each keeping its own text", async () => {
		const texts = Array.from({ length: 20 }, (_, index) => `Concurrent note ${index + 1}`);

		const results = await Promise.all(
			texts.map((text) => callTool("create_note", { text, tag: "load" })),
		);

		const saved = results.map(noteOf);
		expect(new Set(saved.map((note) => note.id)).size).toBe(20);
		expect(saved.map((note) => note.text)).toEqual(texts);

		const listed = await callTool("list_notes", { tag: "load", limit: 50 });
		expect(notesOf(listed)).toHaveLength(20);
		expect(listed.structuredContent?.total).toBe(20);
	});
});
