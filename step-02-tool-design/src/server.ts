import { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import {
	MAX_LIST_LIMIT,
	MAX_NOTE_LENGTH,
	MAX_TAG_LENGTH,
	createNote,
	deleteNote,
	getNote,
	listNotes,
	noteSchema,
} from "./notes.ts";

const SERVER_NAME = "learn-mcp-step-02";
const SERVER_VERSION = "0.1.0";

// The ID is a UUID that create_note made. Checking the shape here means a
// pasted or invented ID fails before it reaches KV.
const noteId = z
	.uuid()
	.describe("The note's ID, exactly as list_notes or create_note returned it.");

const listNotesInput = z.object({
	tag: z
		.string()
		.trim()
		.min(1)
		.max(MAX_TAG_LENGTH)
		.optional()
		.describe(
			"Only list notes with this tag, such as pricing or delivery. Tags are stored in lowercase. Leave it out to list every note.",
		),
	limit: z
		.number()
		.int()
		.min(1)
		.max(MAX_LIST_LIMIT)
		.default(20)
		.describe(`How many notes to return, 1 to ${MAX_LIST_LIMIT}. Defaults to 20.`),
	sort: z
		.enum(["newest", "oldest"])
		.default("newest")
		.describe("Which end of the list to start from. Defaults to newest."),
});

const listNotesOutput = z.object({
	notes: z.array(noteSchema).describe("The notes that matched, each with its full text and ID."),
	total: z.number().int().describe("How many notes matched in all, before the limit was applied."),
	hasMore: z
		.boolean()
		.describe("True when more notes matched than were returned, so the list is cut short."),
});

const getNoteInput = z.object({ id: noteId });

const getNoteOutput = z.object({ note: noteSchema });

const createNoteInput = z.object({
	text: z
		.string()
		.trim()
		.min(1)
		.max(MAX_NOTE_LENGTH)
		.describe(
			`What the sales rep wants to remember, in their own words, up to ${MAX_NOTE_LENGTH} characters. Write it as a note, not as a description of one.`,
		),
	tag: z
		.string()
		.trim()
		.min(1)
		.max(MAX_TAG_LENGTH)
		.describe(
			"A short label to group the note under, such as pricing, delivery or complaint. It is saved in lowercase, and new labels are fine.",
		),
});

const createNoteOutput = z.object({ note: noteSchema });

const deleteNoteInput = z.object({ id: noteId });

const deleteNoteOutput = z.object({
	deleted: z.boolean().describe("True when the note was found and deleted."),
	note: noteSchema.describe("The note as it was just before it was deleted."),
});

/**
 * Builds a new MCP server with this step's tools registered.
 *
 * The stateless handler calls this once per request. `env` comes from
 * `cloudflare:workers` and points at this request's bindings, so the tools
 * reach the NOTES KV namespace. Nothing is shared between requests, and the
 * notes live in KV rather than in memory, because Cloudflare may answer the
 * next call from a different copy of the Worker.
 */
export function createServer(): McpServer {
	const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

	server.registerTool(
		"list_notes",
		{
			title: "List saved notes",
			description:
				'Show the notes a sales rep has saved about customers, newest first. Use it when the user asks to see, show, list or search their notes, or asks what has been noted recently, as in "what did I note about Karachi Foods?". Returns each note\'s ID, text, tag and date, and says when more notes matched than were shown. To read one note when you already have its ID, use get_note instead.',
			inputSchema: listNotesInput,
			outputSchema: listNotesOutput,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ tag, limit, sort }) => {
			const wantedTag = tag?.toLowerCase();
			const wantedSort = sort ?? "newest";
			const result = await listNotes(env, {
				tag: wantedTag,
				limit: limit ?? 20,
				sort: wantedSort,
			});

			if (result.notes.length === 0) {
				const text =
					wantedTag === undefined
						? "No notes have been saved yet. A note appears here once someone saves one with create_note."
						: `No notes carry the tag "${wantedTag}". Call list_notes without a tag to see every note, or check the tag's spelling.`;
				return {
					content: [{ type: "text", text }],
					structuredContent: { notes: [], total: result.total, hasMore: false },
				};
			}

			const lines = result.notes.map(
				(note) => `- ${note.id} (${note.tag}, ${note.createdAt}): ${note.text}`,
			);
			const scope =
				wantedTag === undefined
					? `${result.total} notes`
					: `${result.total} notes tagged "${wantedTag}"`;
			const heading = `Showing ${result.notes.length} of ${scope}, ${wantedSort} first:`;
			const rest = result.hasMore
				? `\n${result.total - result.notes.length} more matched. Raise the limit, or filter by tag, to see them.`
				: "";

			return {
				content: [{ type: "text", text: `${heading}\n${lines.join("\n")}${rest}` }],
				structuredContent: {
					notes: result.notes,
					total: result.total,
					hasMore: result.hasMore,
				},
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Read one note",
			description:
				"Read one saved note in full, by its ID. Use it when the conversation already has a note ID, from list_notes or create_note, and the user wants that note's detail, or wants it opened, shown or checked. If you have no ID yet, call list_notes first to find one.",
			inputSchema: getNoteInput,
			outputSchema: getNoteOutput,
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const note = await getNote(env, id);
			if (note === undefined) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `No note has the ID ${id}. It may have been deleted, or the ID may be mistyped. Call list_notes to see the IDs that exist, then call get_note again with one of them.`,
						},
					],
				};
			}

			return {
				content: [
					{
						type: "text",
						text: `Note ${note.id} (${note.tag}, saved ${note.createdAt}): ${note.text}`,
					},
				],
				structuredContent: { note },
			};
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Save a note",
			description:
				'Save a new note about a customer, for example "Called Ali at Karachi Foods, wants a price list on Friday". Use it when the user asks to note, save, record, log or remember something. Put the note\'s words in `text` and a short label in `tag`. It returns the new note with its ID. It only adds notes: to change the text of an existing note, delete that note and save a new one.',
			inputSchema: createNoteInput,
			outputSchema: createNoteOutput,
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				// Every call adds a note under a new ID, so a retry adds a second one.
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ text, tag }) => {
			const note = await createNote(env, { text, tag });
			return {
				content: [
					{
						type: "text",
						text: `Saved note ${note.id} under the tag "${note.tag}": ${note.text}`,
					},
				],
				structuredContent: { note },
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Delete one saved note for good, by its ID. Use it when the user asks to delete, remove or get rid of a note they have named, or one you found with list_notes. This cannot be undone, so make sure the ID is the note the user means before you call it. It returns the note as it was, so you can tell the user what was removed.",
			inputSchema: deleteNoteInput,
			outputSchema: deleteNoteOutput,
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				// A second delete finds nothing, so repeating the call cannot
				// remove anything more.
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const note = await deleteNote(env, id);
			if (note === undefined) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `No note has the ID ${id}, so nothing was deleted. It may already be gone, or the ID may be mistyped. Call list_notes to see which notes still exist.`,
						},
					],
				};
			}

			return {
				content: [
					{
						type: "text",
						text: `Deleted note ${note.id} (${note.tag}): ${note.text}`,
					},
				],
				structuredContent: { deleted: true, note },
			};
		},
	);

	return server;
}
