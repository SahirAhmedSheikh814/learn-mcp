import { z } from "zod";

// One schema per shape. The TypeScript type, the runtime check and the JSON
// Schema the model sees all come from these, so they can never drift apart.
export const noteSchema = z.object({
	id: z.string().describe("The note's ID, used by get_note and delete_note."),
	text: z.string().describe("The note itself, as the sales rep wrote it."),
	tag: z.string().describe("The free-text label the rep put on the note, such as pricing."),
	createdAt: z.string().describe("When the note was saved, as an ISO 8601 instant in UTC."),
});

export type Note = z.infer<typeof noteSchema>;

// KV has no query language: it stores values under string keys and lists them
// by key prefix. `note:2026-...` would sort by date, but a note's ID is what
// the tools hand back and take in, so the prefix stays plain and sorting
// happens in code.
const NOTE_PREFIX = "note:";

/**
 * The address a note is published under. The tools and the resource template
 * share it, so a URL a client saw once still opens the same note.
 */
export function noteUri(id: string): string {
	return `note://${id}`;
}

export const MAX_NOTE_LENGTH = 200;
export const MAX_TAG_LENGTH = 32;
export const MAX_LIST_LIMIT = 50;

export interface NotesEnv {
	readonly NOTES: KVNamespace;
}

/** The part of a note kept beside its key, so a tag filter and a sort need no reads. */
type NoteMeta = { tag: string; createdAt: string };

export type ListNotesOptions = {
	tag?: string;
	limit: number;
	sort: "newest" | "oldest";
};

export type ListNotesResult = {
	notes: Note[];
	total: number;
	hasMore: boolean;
};

/** A note's key data, without its text. Enough to list it as a resource. */
export type NoteSummary = { id: string; tag: string; createdAt: string };

/**
 * Lists every note's ID, tag and date, newest first, without reading a single
 * note's text.
 *
 * `resources/list` may be called on every chat, so it must stay cheap: KV
 * returns the metadata beside each key, and only `resources/read` fetches the
 * value. The tools do the opposite, because they hand the model the text.
 */
export async function listNoteSummaries(env: NotesEnv): Promise<NoteSummary[]> {
	const summaries: NoteSummary[] = [];
	let cursor: string | undefined;

	do {
		const page = await env.NOTES.list<NoteMeta>({ prefix: NOTE_PREFIX, cursor });
		for (const key of page.keys) {
			summaries.push({
				id: key.name.slice(NOTE_PREFIX.length),
				tag: key.metadata?.tag ?? "",
				createdAt: key.metadata?.createdAt ?? "",
			});
		}
		cursor = page.list_complete ? undefined : page.cursor;
	} while (cursor);

	summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	return summaries;
}

/**
 * Lists notes from KV, newest or oldest first, optionally filtered by tag.
 *
 * `total` counts every note that matched the filter, before `limit` is applied,
 * so the model knows whether it is seeing all of them.
 */
export async function listNotes(
	env: NotesEnv,
	{ tag, limit, sort }: ListNotesOptions,
): Promise<ListNotesResult> {
	const keys: KVNamespaceListKey<NoteMeta>[] = [];
	let cursor: string | undefined;

	// KV lists at most 1,000 keys per page, so follow the cursor to the end.
	do {
		const page = await env.NOTES.list<NoteMeta>({ prefix: NOTE_PREFIX, cursor });
		keys.push(...page.keys);
		cursor = page.list_complete ? undefined : page.cursor;
	} while (cursor);

	const wantedTag = tag?.toLowerCase();
	const matching = keys.filter((key) => wantedTag === undefined || key.metadata?.tag === wantedTag);

	matching.sort((a, b) => {
		const left = a.metadata?.createdAt ?? "";
		const right = b.metadata?.createdAt ?? "";
		return sort === "oldest" ? left.localeCompare(right) : right.localeCompare(left);
	});

	const page = matching.slice(0, limit);
	const notes = await Promise.all(
		page.map((key) => readNote(env, key.name.slice(NOTE_PREFIX.length))),
	);

	return {
		// A key with no value behind it can only come from a half-finished
		// write, so drop it rather than hand the model an empty note.
		notes: notes.filter((note): note is Note => note !== undefined),
		total: matching.length,
		hasMore: matching.length > page.length,
	};
}

/** Reads one note, or `undefined` when no note has that ID. */
export async function getNote(env: NotesEnv, id: string): Promise<Note | undefined> {
	return readNote(env, id);
}

/** Saves a new note under a fresh ID and returns it. */
export async function createNote(
	env: NotesEnv,
	{ text, tag }: { text: string; tag: string },
): Promise<Note> {
	const note: Note = {
		id: crypto.randomUUID(),
		text,
		tag: tag.toLowerCase(),
		createdAt: new Date().toISOString(),
	};

	await env.NOTES.put(`${NOTE_PREFIX}${note.id}`, JSON.stringify(note), {
		// Stored beside the key as well, because a KV list returns metadata
		// without reading the value.
		metadata: { tag: note.tag, createdAt: note.createdAt },
	});

	return note;
}

/** Deletes one note and returns it, or `undefined` when no note has that ID. */
export async function deleteNote(env: NotesEnv, id: string): Promise<Note | undefined> {
	const note = await readNote(env, id);
	if (note === undefined) return undefined;

	await env.NOTES.delete(`${NOTE_PREFIX}${id}`);
	return note;
}

async function readNote(env: NotesEnv, id: string): Promise<Note | undefined> {
	const stored = await env.NOTES.get(`${NOTE_PREFIX}${id}`, "json");
	if (stored === null) return undefined;

	// KV is a plain key-value store, so a value can be anything. The schema is
	// the one place that says what a note is, and it runs on the way out too.
	const parsed = noteSchema.safeParse(stored);
	return parsed.success ? parsed.data : undefined;
}
