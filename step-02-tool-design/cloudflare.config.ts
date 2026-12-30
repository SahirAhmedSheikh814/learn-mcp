import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		compatibilityDate: "2026-12-30",
		entrypoint,
		// Step 02 has its own KV namespace, so step 01 keeps its notes and keeps
		// running while it is graded.
		env: {
			NOTES: { type: "kv", id: "fb7d031c24a44b8194601d5976617f06" },
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
	},
});
