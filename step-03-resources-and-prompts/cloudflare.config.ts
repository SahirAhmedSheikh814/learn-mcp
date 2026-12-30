import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		compatibilityDate: "2026-12-30",
		entrypoint,
		// Step 03 has its own KV namespace, so step 02 keeps its notes and keeps
		// running while step 03 is graded.
		env: {
			NOTES: { type: "kv", id: "6ae7738160584a76985d00fe6c09a1df" },
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
	},
});
