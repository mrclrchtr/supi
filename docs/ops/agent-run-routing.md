# Agent Run routing report

Measures which built-in profile the parent picks for which kind of Delegation Task, to check profile descriptions and prompts such as the `explore`/`general` roles ([#718](https://github.com/mrclrchtr/supi/issues/718)). Two steps: `scripts/agent-run-routing.mjs` exports the tasks from persisted sessions, and a codemode script classifies them with Jev.

## 1. Export

```bash
node scripts/agent-run-routing.mjs --since 2026-11-02 --until 2026-12-02T06:16:19+01:00 --output /tmp/routing.jsonl
node scripts/agent-run-routing.mjs --help
```

The script reads every workspace's sessions, prints session and task counts, and writes one JSON line per new Delegation Task: the session, `timestamp`, `taskId`, `profile`, `sharedContext` (first 800 characters), `instructions` (first 3000), and `result` (first 1200, or `null`). `--since` and `--until` filter by the time of the `agent_run` call. Follow-ups (`continue`) and probes are counted but not written. A probe is a task whose `sharedContext` and `instructions` together have fewer than 80 characters (`Say ok.`), or that mentions "your system prompt".

A result is the task's section (`## <taskId> (profile: …) — <status>`) in the `agent_run` result or, for background batches, in a later `agent_result` result.

## 2. Classify

Run in Pi's `codemode` with Jev credentials (`openrouter/~typesafe/jev-latest`). Keep the questions unchanged between measurements; a changed wording makes the counts incomparable.

```js
// @options: {"timeout_ms": 900000}
const file = "/tmp/routing.jsonl";
const tasks = [];
for (let start = 1; ; start += 40) {
  const page = await tools.bash({ command: `sed -n '${start},${start + 39}p' ${file}` });
  const lines = page.output.split("\n").filter(Boolean);
  if (!lines.length) break;
  tasks.push(...lines.map((line) => JSON.parse(line)));
}
const questions = {
  kind: { type: "choice", instructions: "What does the delegated task mainly require the sub-agent to do?", criteria: {
    repo_inspection: "Read, search and explain code or docs inside the local repository/workspace; answer questions about existing code",
    external_research: "Research outside the local repository: web pages, library docs, GitHub issues/repos, other projects, best practices, comparisons",
    command_investigation: "Investigate by running commands: execute scripts, tests, CLIs (gh, node, git beyond reading), analyze logs/data files, reproduce or measure behavior",
    implementation: "Change files: implement, fix, refactor, write docs or tests, commit",
    review: "Review or audit a change, plan or design against criteria and report findings",
  } },
  needs_shell: { type: "choice", instructions: "Does the task need a shell (running programs such as gh, node, python, pnpm, tests, scripts) or file edits to be done properly, beyond reading files, git queries and web fetching?", criteria: { yes: "Yes, shell or edits are needed", no: "No, reading/searching/web tools suffice" } },
  tool_gap: { type: "choice", instructions: "Does the RESULT text indicate the sub-agent could not do something because a tool or capability was missing (e.g. no shell, could not run, read-only, no access), or gave up/left gaps for that reason?", criteria: { yes: "Yes, a missing tool/capability limited the result", no: "No such indication or no result shown" } },
};
const settled = await Promise.allSettled(tasks.map((task) => models.classify(
  { provider: "openrouter", id: "~typesafe/jev-latest" },
  { state: { text: `Delegated task for a sub-agent (profile: ${task.profile}).\n\nINSTRUCTIONS:\n${task.sharedContext ? `[shared] ${task.sharedContext}\n` : ""}${task.instructions}\n\nRESULT (start):\n${task.result ?? ""}` }, questions },
)));
const table = {};
let failed = 0;
let lowConfidence = 0;
settled.forEach((outcome, index) => {
  if (outcome.status !== "fulfilled" || outcome.value.stopReason !== "stop") return void failed++;
  const { kind, needs_shell, tool_gap } = outcome.value.answers;
  if (kind.confidence < 0.6) lowConfidence++;
  const row = (table[`${tasks[index].profile} | ${kind.choice}`] ??= { tasks: 0, needsShell: 0, toolGap: 0 });
  row.tasks++;
  if (needs_shell.choice === "yes") row.needsShell++;
  if (tool_gap.choice === "yes") row.toolGap++;
});
return { tasks: tasks.length, failed, lowConfidence, table };
```

## Baseline

Before the role descriptions of `explore` and `general` (2026-11-02 to 2026-12-02T06:16:19+01:00): 404 sessions scanned, 33 with `agent_run`, 241 tasks with 23 follow-ups and 38 probes.

180 new non-probe tasks, 172 with result; 0 failed and 20 low-confidence (< 0.6) classifications:

| Profile | Kind | Tasks | Needs shell | Tool gap |
| --- | --- | --- | --- | --- |
| explore | repo_inspection | 26 | 0 | 1 |
| explore | external_research | 13 | 0 | 3 |
| explore | command_investigation | 4 | 0 | 0 |
| explore | review | 1 | 0 | 0 |
| general | implementation | 120 | 120 | 13 |
| general | command_investigation | 13 | 11 | 0 |
| general | review | 2 | 2 | 0 |
| general | external_research | 1 | 1 | 0 |

## Interpretation limits

- Jev classifies the task text and the start of the result, not the child's tool calls. Compare counts across periods with the same questions; low-confidence answers are part of the noise.
- A rejected batch (capacity, preflight) is still exported, and its retry is a second task.
- Task ids repeat across batches; a result joins the latest earlier task with that id that has no result yet.
- The profile's model comes from user settings and is not recorded in the parent session.
