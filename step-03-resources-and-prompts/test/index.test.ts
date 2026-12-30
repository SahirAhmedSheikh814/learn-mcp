import { InMemoryServerEventBus, createMcpHandler } from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { createServer } from "../src/server.ts";

const MCP_URL = "https://example.com/mcp";
const PROTOCOL_VERSION = "2026-07-28";

type Note = { id: string; text: string; tag: string; createdAt: string };

type ToolResult = {
	content?: Array<{ type: string; text?: string }>;
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
};

type ToolArgs = Record<string, unknown>;

type JsonRpcError = { code: number; message: string; data?: unknown };

type RpcBody =
	| { result: unknown }
	| { error: JsonRpcError }
	| Array<{ result?: unknown; error?: JsonRpcError }>;

type RpcOptions = {
	/**
	 * The `Mcp-Name` header. The 2026-07-28 spec requires it on the methods that
	 * name one thing, and rejects a request whose header disagrees with its body:
	 * `name` for tools/call and prompts/get, `uri` for resources/read.
	 */
	name?: string;
};

let nextId = 1;

/** Sends one JSON-RPC request over the Worker and returns the whole body. */
async function rpc(
	method: string,
	params: Record<string, unknown> = {},
	options: RpcOptions = {},
): Promise<RpcBody> {
	const headers: Record<string, string> = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
		"MCP-Protocol-Version": PROTOCOL_VERSION,
		"Mcp-Method": method,
	};
	if (options.name !== undefined) headers["Mcp-Name"] = options.name;

	const response = await exports.default.fetch(
		new Request(MCP_URL, {
			method: "POST",
			headers,
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: nextId++,
				method,
				params: {
					...params,
					_meta: {
						"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
						"io.modelcontextprotocol/clientInfo": {
							name: "step-03-test",
							version: "0.1.0",
						},
						"io.modelcontextprotocol/clientCapabilities": {},
					},
				},
			}),
		}),
	);

	expect(response.status, `${method} answered ${response.status}`).toBe(200);
	return response.json<RpcBody>();
}

/** Sends one request and returns its result, failing the test on a JSON-RPC error. */
async function resultOf<T>(
	method: string,
	params: Record<string, unknown> = {},
	options: RpcOptions = {},
): Promise<T> {
	const body = await rpc(method, params, options);
	if (Array.isArray(body) || "error" in body) {
		throw new Error(`${method} failed: ${JSON.stringify(body)}`);
	}
	return body.result as T;
}

/** Sends one request and returns its JSON-RPC error, failing the test on a result. */
async function errorOf(
	method: string,
	params: Record<string, unknown> = {},
	options: RpcOptions = {},
): Promise<JsonRpcError> {
	const body = await rpc(method, params, options);
	if (Array.isArray(body) || !("error" in body)) {
		throw new Error(`${method} unexpectedly succeeded: ${JSON.stringify(body)}`);
	}
	return body.error;
}

async function callTool(name: string, args: ToolArgs): Promise<ToolResult> {
	return resultOf<ToolResult>("tools/call", { name, arguments: args }, { name });
}

/** The envelope every 2026-07-28 request carries in its `_meta`. */
const REQUEST_META = {
	"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
	"io.modelcontextprotocol/clientInfo": { name: "step-03-test", version: "0.1.0" },
	"io.modelcontextprotocol/clientCapabilities": {},
};

/** A `tools/call` request, for a handler built inside a test. */
function toolRequest(name: string, args: ToolArgs): Request {
	return new Request(MCP_URL, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": PROTOCOL_VERSION,
			"Mcp-Method": "tools/call",
			"Mcp-Name": name,
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: nextId++,
			method: "tools/call",
			params: { name, arguments: args, _meta: REQUEST_META },
		}),
	});
}

/** A `subscriptions/listen` request, for a handler built inside a test. */
function listenRequest(notifications: Record<string, unknown>): Request {
	return new Request(MCP_URL, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "text/event-stream",
			"MCP-Protocol-Version": PROTOCOL_VERSION,
			"Mcp-Method": "subscriptions/listen",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: nextId++,
			method: "subscriptions/listen",
			params: { notifications, _meta: REQUEST_META },
		}),
	});
}

type ToolDefinition = {
	name: string;
	title?: string;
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
	const result = await resultOf<{ tools: ToolDefinition[] }>("tools/list");
	return result.tools;
}

type Resource = {
	uri: string;
	name: string;
	description?: string;
	mimeType?: string;
};

async function listResources(): Promise<Resource[]> {
	const result = await resultOf<{ resources: Resource[] }>("resources/list");
	return result.resources;
}

type ResourceTemplateEntry = {
	name: string;
	uriTemplate: string;
	title?: string;
	description?: string;
	mimeType?: string;
};

async function listResourceTemplates(): Promise<ResourceTemplateEntry[]> {
	const result = await resultOf<{ resourceTemplates: ResourceTemplateEntry[] }>(
		"resources/templates/list",
	);
	return result.resourceTemplates;
}

type ReadResult = {
	contents: Array<{ uri: string; mimeType?: string; text?: string }>;
};

/** Reads one note over MCP, at its own address. */
async function readResource(uri: string): Promise<ReadResult> {
	return resultOf<ReadResult>("resources/read", { uri }, { name: uri });
}

type Prompt = {
	name: string;
	title?: string;
	description?: string;
	arguments?: Array<{ name: string; description?: string; required?: boolean }>;
};

type GetPromptResult = {
	description?: string;
	messages: Array<{ role: string; content: { type: string; text?: string } }>;
};

async function getPrompt(args: Record<string, string> = {}): Promise<GetPromptResult> {
	return resultOf<GetPromptResult>(
		"prompts/get",
		{ name: "summarize_notes", arguments: args },
		{ name: "summarize_notes" },
	);
}

/** The text of every message in a prompt result, joined, for matching against. */
function promptText(result: GetPromptResult): string {
	return result.messages.map((message) => message.content.text ?? "").join("\n");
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
			expect(tool.title?.length ?? 0).toBeGreaterThan(0);
			expect(tool.description?.length ?? 0).toBeGreaterThan(60);
			expect(tool.inputSchema?.type).toBe("object");
			// Every tool returns structured content, so every tool declares a schema.
			expect(tool.outputSchema?.type).toBe("object");
			// The Anthropic Directory requires both hints on every tool.
			expect(tool.annotations?.readOnlyHint).toBeDefined();
			expect(tool.annotations?.destructiveHint).toBeDefined();
		}
	});

	it("marks the reads read-only and the delete destructive", async () => {
		const byName = new Map((await listTools()).map((tool) => [tool.name, tool]));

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
		expect(notesOf(await callTool("list_notes", {}))).toHaveLength(0);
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
		expect(noteOf(await callTool("get_note", { id: note.id }))).toEqual(note);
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
		expect((await callTool("list_notes", { limit: 51 })).isError).toBe(true);
		expect((await callTool("list_notes", { sort: "backwards" })).isError).toBe(true);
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
		const id = "00000000-0000-4000-8000-000000000000";
		const result = await callTool("get_note", { id });

		expect(result.isError).toBe(true);
		const text = result.content?.[0]?.text ?? "";
		expect(text).toContain("list_notes");
		expect(text).toContain(id);
	});

	it("rejects an ID that is not a UUID before it reaches KV", async () => {
		expect((await callTool("get_note", { id: "../../etc/passwd" })).isError).toBe(true);
	});
});

describe("delete_note", () => {
	it("deletes the note and returns it as it was", async () => {
		const note = await newNote("Wrong customer name", "sales");

		const result = await callTool("delete_note", { id: note.id });
		expect(result.isError).toBeUndefined();
		expect(result.structuredContent?.deleted).toBe(true);
		expect(noteOf(result)).toEqual(note);

		expect((await callTool("get_note", { id: note.id })).isError).toBe(true);
		expect(await env.NOTES.get(`note:${note.id}`)).toBeNull();
	});

	it("returns a recoverable error when the note is already gone", async () => {
		const note = await newNote("Temporary note", "sales");
		await callTool("delete_note", { id: note.id });

		const again = await callTool("delete_note", { id: note.id });
		expect(again.isError).toBe(true);
		expect(again.content?.[0]?.text).toContain("list_notes");
	});
});

describe("note resources", () => {
	it("advertises the note://{id} template with a plain-text mime type", async () => {
		const templates = await listResourceTemplates();

		expect(templates).toHaveLength(1);
		const template = templates[0];
		expect(template?.uriTemplate).toBe("note://{id}");
		// The registration name is what resources/templates/list keys a template by.
		expect(template?.name).toBe("note");
		expect(template?.mimeType).toBe("text/plain");
		// The description is what a person reads in the host's attach menu.
		expect(template?.description?.length ?? 0).toBeGreaterThan(40);
	});

	it("lists no resources when no notes are saved", async () => {
		expect(await listResources()).toEqual([]);
	});

	it("lists every saved note at its own address, newest first", async () => {
		const older = await newNote("Price list sent to Karachi Foods", "pricing");
		await new Promise((resolve) => setTimeout(resolve, 5));
		const newer = await newNote("Delivery moved to Tuesday", "delivery");

		const resources = await listResources();

		expect(resources.map((resource) => resource.uri)).toEqual([
			`note://${newer.id}`,
			`note://${older.id}`,
		]);
		for (const resource of resources) {
			expect(resource.mimeType).toBe("text/plain");
			expect(resource.name.length).toBeGreaterThan(0);
			expect(resource.description?.length ?? 0).toBeGreaterThan(10);
		}
		// The tag is in the name, so a person can tell the notes apart in a menu.
		expect(resources[1]?.name).toContain("pricing");
	});

	it("reads a note back over MCP after creating it and listing it", async () => {
		const note = await newNote("Rep wants the invoice split in two", "billing");

		// create_note -> resources/list -> resources/read, all over the wire.
		expect((await listResources()).map((resource) => resource.uri)).toContain(`note://${note.id}`);

		const read = await readResource(`note://${note.id}`);
		expect(read.contents).toHaveLength(1);
		expect(read.contents[0]?.uri).toBe(`note://${note.id}`);
		expect(read.contents[0]?.mimeType).toBe("text/plain");
		// The resource carries the note's words only, not a JSON envelope: it is
		// text a person attaches, not a record a model parses.
		expect(read.contents[0]?.text).toBe(note.text);
	});

	it("answers a missing note with a not-found error that echoes the address", async () => {
		const uri = "note://00000000-0000-4000-8000-000000000000";
		const error = await errorOf("resources/read", { uri }, { name: uri });

		// -32602 (invalid params) is the spec's code for a resources/read miss.
		expect(error.code).toBe(-32602);
		expect(JSON.stringify(error.data)).toContain(uri);
	});

	it("treats an ID that is not a note ID as missing, without reaching KV", async () => {
		const uri = "note://not-a-note-id";
		expect((await errorOf("resources/read", { uri }, { name: uri })).code).toBe(-32602);
	});

	it("stops listing a note once it is deleted", async () => {
		const note = await newNote("Temporary note", "sales");
		const address = `note://${note.id}`;
		expect((await listResources()).map((resource) => resource.uri)).toContain(address);

		await callTool("delete_note", { id: note.id });
		expect((await listResources()).map((resource) => resource.uri)).not.toContain(address);
	});
});

describe("summarize_notes prompt", () => {
	it("lists the prompt with its optional tag argument", async () => {
		const result = await resultOf<{ prompts: Prompt[] }>("prompts/list");
		const prompt = result.prompts.find((entry) => entry.name === "summarize_notes");

		expect(prompt).toBeDefined();
		expect(prompt?.title?.length ?? 0).toBeGreaterThan(0);
		expect(prompt?.description?.length ?? 0).toBeGreaterThan(40);
		expect(prompt?.arguments).toEqual([expect.objectContaining({ name: "tag", required: false })]);
	});

	it("returns messages that send the model to the notes tools and resources", async () => {
		const result = await getPrompt();

		expect(result.messages).toHaveLength(1);
		expect(result.messages[0]?.role).toBe("user");
		expect(result.messages[0]?.content.type).toBe("text");

		const text = promptText(result);
		// A prompt builds messages; the model in the app does the work, so the
		// messages must name the tools and the resources rather than summarize.
		expect(text).toContain("list_notes");
		expect(text).toContain("resources");
		expect(text).toContain("all of the notes");
		// With no tag, nothing is scoped to one tag.
		expect(text).not.toContain('the tag "');
	});

	it("scopes the messages to the tag it is given, in lowercase", async () => {
		const result = await getPrompt({ tag: "Pricing" });
		const text = promptText(result);

		expect(text).toContain('tag "pricing"');
		expect(text).toContain("list_notes");
		expect(result.description).toContain("pricing");
	});

	it("is a message template with no side effects: getting it saves nothing", async () => {
		await getPrompt({ tag: "pricing" });
		expect(await listResources()).toEqual([]);
	});
});

describe("list-changed notifications", () => {
	it("acknowledges a resource list_changed subscription, so a client can rely on it", async () => {
		// Registering a resource advertises resources.listChanged, and registering a
		// prompt advertises prompts.listChanged. A server that did not advertise them
		// would acknowledge an empty filter and then close the stream, and the client
		// would wait for events that never come.
		const response = await exports.default.fetch(listenRequest({ resourcesListChanged: true }));

		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/event-stream");

		const reader = response.body?.getReader();
		if (reader === undefined) throw new Error("the listen stream had no body");
		try {
			const chunk = await reader.read();
			const frame = new TextDecoder().decode(chunk.value);
			expect(frame).toContain("notifications/subscriptions/acknowledged");
			expect(frame).toContain("resourcesListChanged");
		} finally {
			await reader.cancel();
		}
	});

	it("publishes a resources list_changed when a note is created and when it is deleted", async () => {
		// The handler publishes change events onto a bus, and every open
		// subscriptions/listen stream reads that bus. A test cannot keep one stream
		// open across two requests in the Workers runtime, so this watches the bus
		// directly: it is exactly the seam the stream reads. NOTES.md records the
		// live curl check, where the same event arrives on a real stream.
		const bus = new InMemoryServerEventBus();
		const events: string[] = [];
		bus.subscribe((event) => events.push(event.kind));

		const handler = createMcpHandler(() => createServer({ notify: handler.notify }), {
			bus,
		});

		const callOnBus = async (name: string, args: ToolArgs): Promise<ToolResult> => {
			const response = await handler.fetch(toolRequest(name, args));
			const body = await response.json<{ result: ToolResult }>();
			return body.result;
		};

		const created = await callOnBus("create_note", {
			text: "New lead from the Lahore trade show",
			tag: "leads",
		});
		expect(created.isError).toBeUndefined();

		const deleted = await callOnBus("delete_note", { id: noteOf(created).id });
		expect(deleted.isError).toBeUndefined();

		// One event for the create and one for the delete, and nothing for the reads:
		// the list a client holds only changes when a note appears or disappears.
		expect(events).toEqual(["resources_list_changed", "resources_list_changed"]);
	});

	it("publishes nothing when a write fails, so a client is not asked to refetch for nothing", async () => {
		const bus = new InMemoryServerEventBus();
		const events: string[] = [];
		bus.subscribe((event) => events.push(event.kind));

		const handler = createMcpHandler(() => createServer({ notify: handler.notify }), {
			bus,
		});

		const response = await handler.fetch(
			toolRequest("delete_note", { id: "00000000-0000-4000-8000-000000000000" }),
		);
		const body = await response.json<{ result: ToolResult }>();

		expect(body.result.isError).toBe(true);
		expect(events).toEqual([]);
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
