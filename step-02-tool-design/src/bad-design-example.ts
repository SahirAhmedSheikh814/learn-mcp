/**
 * A deliberately badly designed notes tool, kept for comparison only.
 *
 * This file is never imported by `src/index.ts` or `src/server.ts`, so the
 * tool is not registered and never reaches a model. It exists so a learner can
 * put it beside the four real tools and see, line by line, what the good
 * versions do differently. `TOOL-COMPARISON.md` explains each difference.
 */

import type { McpServer } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";

// Bad: one loosely typed bag of options with no constraints at all.
const badInput = z.object({
	q: z.string().optional(),
	n: z.number().optional(),
	a: z.string().optional(),
	data: z.string().optional(),
});

// Bad: a free-form result the client cannot validate or render reliably.
const badOutput = z.object({
	result: z.unknown(),
});

const NOTE_PREFIX = "note:";

/**
 * Registers the bad tool. Not called anywhere in this step.
 *
 * To feel the difference, register this instead of `list_notes` in
 * `src/server.ts` and ask Claude to show your notes.
 */
export function registerBadNotesTool(server: McpServer): void {
	server.registerTool(
		// Bad: `notes_helper` shares no word with how a user asks ("show my
		// notes"), so an on-demand tool search can miss it entirely.
		"notes_helper",
		{
			// Bad: no description at all, so the model has only the name and
			// the single-letter fields to go on.
			inputSchema: badInput,
			outputSchema: badOutput,
		},
		async ({ q, n, a, data }) => {
			// Bad: the handler guesses what the fields mean. `a` might be an
			// action or a tag; `n` might be a limit or an index. The model has
			// to guess too, because nothing says which.
			if (data !== undefined) {
				// Bad: no ID in the result, so nothing can refer to what it made.
				await env.NOTES.put(`${NOTE_PREFIX}${crypto.randomUUID()}`, data);
				return {
					content: [{ type: "text", text: "ok" }],
					structuredContent: { result: "ok" },
				};
			}

			if (q !== undefined) {
				// Bad: a missing note is a silent null, not a message the model
				// can act on.
				const value = await env.NOTES.get(`${NOTE_PREFIX}${q}`);
				return {
					content: [{ type: "text", text: value ?? "" }],
					structuredContent: { result: value },
				};
			}

			const listed = await env.NOTES.list({ prefix: NOTE_PREFIX, limit: n ?? 1000 });
			// Bad: the handler can claim a change worked without checking, and
			// one tool now reads, writes and could delete, so its annotations
			// have to say the worst of all three.
			const names = listed.keys.map((key) => key.name);
			return {
				content: [{ type: "text", text: names.join(", ") }],
				structuredContent: { result: names },
			};
		},
	);
}
