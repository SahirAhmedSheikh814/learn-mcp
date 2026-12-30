# Bad tool design vs. good: one comparison

Both tools below are meant to let a sales rep see saved notes. Only one of them is registered in this step: the four real tools in `src/server.ts`. The bad one lives in `src/bad-design-example.ts` and nothing imports it, so it never reaches a model. It is here so you can read the two side by side.

## The two tools

**Bad: `notes_helper`** (`src/bad-design-example.ts`)

```jsonc
{
  "name": "notes_helper",
  // no description
  "inputSchema": {
    "q": string?,      // what is this?
    "n": number?,      // a limit? an index? a count?
    "a": string?,      // an action? a tag? a sort?
    "data": string?    // a note to save? some filter?
  }
}
```

**Good: `list_notes`** (`src/server.ts`)

```jsonc
{
  "name": "list_notes",
  "description": "Show the notes a sales rep has saved about customers, newest first. Use it when the user asks to see, show, list or search their notes …",
  "inputSchema": {
    "tag":   string? (1–32 chars),   // "only list notes with this tag"
    "limit": integer 1–50 = 20,      // "how many notes to return"
    "sort":  "newest" | "oldest" = "newest"
  },
  "annotations": { "readOnlyHint": true, ... }
}
```

## Why the good version gets called correctly more often

| Design choice    | Bad version                                                   | Good version                                                                                   | Effect on the model                                                                                                                                                                                                                                                                     |
| ---------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Name**         | `notes_helper`                                                | `list_notes`                                                                                   | An on-demand tool search matches the user's words. "Show my notes" shares `notes`, and "list" matches "show me a list". `notes_helper` shares almost nothing, so the tool can be missed entirely and never even offered to the model.                                                   |
| **Description**  | none                                                          | says what it does, what it returns, and names the verb a user uses ("see, show, list, search") | The model chooses from the description. With none, its only guess is the name and the letters `q`, `n`, `a`, `data`.                                                                                                                                                                    |
| **Field names**  | `q`, `n`, `a`, `data`                                         | `tag`, `limit`, `sort`                                                                         | A model reading `limit` knows it is a count; a model reading `n` has to infer. Good field names are prompts too.                                                                                                                                                                        |
| **Constraints**  | none: any string, any number                                  | length limits, a 1–50 range, an enum for `sort`                                                | A loose schema accepts `limit: 100000` or `sort: "backwards"` and fails later, deep in the handler, with an error the model cannot read. A tight schema rejects it before the call runs.                                                                                                |
| **Output shape** | `{ result: unknown }` and a comma-joined list of KV key names | `{ notes: Note[], total, hasMore }` plus a short text line                                     | The bad output gives the model key names like `note:9f2…`, not the notes themselves, so it cannot answer "what did I note about Karachi Foods?" The good output gives every note's text, tag and date, and says when the list is cut short so the model knows whether to raise `limit`. |
| **Errors**       | `""` or a silent `null` when a note is missing                | `isError: true` with "No note has the ID … Call list_notes to see the IDs that exist"          | A silent empty answer leaves the model guessing whether the note is gone, the ID was wrong, or the server broke. A recoverable error tells it the next step.                                                                                                                            |
| **Granularity**  | one tool that lists, reads and writes                         | one tool per action                                                                            | The bad tool can change data, so a host has to treat every call as a write and confirm it, even a plain list. Four tools let each carry its own annotations.                                                                                                                            |
| **Annotations**  | none declared, so a host assumes the worst                    | `readOnlyHint: true` on the reads, `destructiveHint: true` on the delete                       | Claude and ChatGPT use these hints to auto-approve safe reads and to ask before a destructive call. Without hints, every call is treated as dangerous, and users start clicking "yes" without reading.                                                                                  |

## The one-line version

A tool is its description. The model never reads your code, so the name, the description, the field names, the constraints and the annotations **are** the interface. The bad tool hands the model four letters and a shrug; the good tool tells it exactly what it does, what to send, what it will get back, and what to do when something is missing.

## Try it

1. In `src/server.ts`, comment out the `list_notes` registration and call `registerBadNotesTool(server)` instead (import it from `./bad-design-example.ts`).
2. Deploy, then ask Claude: _"Show me my notes about Karachi Foods."_
3. Watch what happens: the tool is either not offered at all, or it is called with guessed arguments and returns a list of keys.
4. Undo both changes. Put the good tool back.
