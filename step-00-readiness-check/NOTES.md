# Step 00 notes: Are You Ready? Readiness Check

## My setup

Checked on 2026-12-24, before starting the bootcamp:

| Tool | Version |
| --- | --- |
| Node.js | v26.14.0 |
| npm | 11.21.3 |
| git | 2.56.1.windows.2 |
| cf (Cloudflare CLI, via `npx cf`) | 1.4.0 |

All four are present, and Node.js is well above the Step 00 minimum of 24.

## Two Windows portability bugs in the skill self-tests

Both bootcamp skills are on my account, and both self-tests were run. Neither passes cleanly on Windows, and both failures are in the scripts, not in my setup.

1. **`skills/work-checker/scripts/check.py`** — 37 of 38 tests pass. The failing one is `--run reports a passing typecheck`. Cause: `run_cmd` calls `subprocess.run(["npm", ...])` with a list, which bypasses the shell. On Windows npm is `npm.CMD`, so Python looks for a literal file named `npm` and fails with `WinError 2`. Any real `--run` check on Windows would report a false typecheck failure.
2. **`skills/practice-questions/scripts/practice.py`** — the self-test crashes before printing its table. Cause: `answers_file()` looks for the string `/work/` to decide where a sitting's answers go, but `os.path.join` produces `step-24-timed-practice\work\mock-c` on Windows. The check misses and the path becomes `...\work\work\mock-c\my-answers.md`, so `mock-begin` writes the file somewhere the self-test isn't looking. The same bug affects any generated mock (Mock A and Mock B take the other branch).

**I did not edit either script**, so my fork stays sync-clean and won't conflict when I sync from upstream. I'll report both as an issue on panaversity/learn-mcp instead, so the maintainers can fix them upstream.

## The seven checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Passed | No extra reading needed |
| 2. The terminal | Passed | No extra reading needed |
| 3. Reading TypeScript | Passed | No extra reading needed |
| 4. HTTP, JSON and APIs | Passed | No extra reading needed |
| 5. SQL basics | Passed | No extra reading needed |
| 6. Keeping secrets safe | Passed | No extra reading needed |
| 7. Working with Claude in a Claude project | Passed | No extra reading needed |

## Reflection

- What I learned: How the local-first Claude Code workflow, repo skills, permission boundaries, and GitHub Desktop review-before-commit process work together.
- What was hard and how I got past it: Navigating the Claude Desktop Code tab to load repo skills and diagnosing the two Windows bugs in the skill self-tests without modifying bootcamp-owned files.
- What I will learn next on my own: Building and deploying my first remote MCP server on Cloudflare Workers in Step 01.
