#!/usr/bin/env node
/**
 * Export the Delegation Tasks of persisted Pi sessions with the profile the
 * parent chose, the task text, and the start of the task's result, so that
 * profile routing (explore vs. general) can be classified and compared over
 * time. Classification runs separately with Jev; see
 * docs/ops/agent-run-routing.md.
 */
/* biome-ignore-all lint/suspicious/noConsole: CLI report output */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Characters kept of a task's sharedContext, instructions, and result. */
export const LIMITS = { sharedContext: 800, instructions: 3000, result: 1200 };

/** Section header of one task in agent_run and agent_result output (`result.ts`). */
const SECTION = /^## (\S+) \(profile: [^)]+\) — /gm;

/**
 * Smoke tests of the delegation machinery, not real work: a very short task
 * (sharedContext plus instructions), or one that asks the child about its own prompt.
 */
export function isProbe(text) {
  return text.trim().length < 80 || /\byour (own )?system prompt\b/i.test(text);
}

/** Split agent_run or agent_result text into task results by task id. */
export function resultSections(text) {
  const headers = [...text.matchAll(SECTION)];
  return headers.map((match, index) => ({
    taskId: match[1],
    text: text.slice(match.index, headers[index + 1]?.index ?? text.length),
  }));
}

function textOf(message) {
  return (message.content ?? []).map((item) => item.text ?? "").join("");
}

/**
 * Delegation Tasks of one session in file order. A result section joins the
 * latest earlier task with the same id that has no result yet; background
 * tasks get theirs from a later agent_result call.
 */
export function sessionTasks(entries) {
  const tasks = [];
  for (const entry of entries) {
    const message = entry?.message;
    if (message?.role === "assistant") tasks.push(...delegatedTasks(entry));
    else if (message?.toolName === "agent_run" || message?.toolName === "agent_result")
      joinResults(tasks, textOf(message));
  }
  return tasks;
}

function delegatedTasks(entry) {
  const calls = (entry.message.content ?? []).filter(
    (item) => item.type === "toolCall" && item.name === "agent_run",
  );
  return calls.flatMap((call) => {
    const shared = String(call.arguments?.sharedContext ?? "");
    return (call.arguments?.tasks ?? []).map((task) => {
      const instructions = String(task.instructions ?? "");
      return {
        timestamp: entry.timestamp ?? null,
        taskId: String(task.id ?? ""),
        profile: task.new?.profile ?? null,
        followUp: task.continue !== undefined,
        probe: isProbe(`${shared}\n${instructions}`),
        sharedContext: shared.slice(0, LIMITS.sharedContext),
        instructions: instructions.slice(0, LIMITS.instructions),
        result: null,
      };
    });
  });
}

function joinResults(tasks, text) {
  for (const section of resultSections(text)) {
    const task = tasks.findLast((item) => item.taskId === section.taskId && !item.result);
    if (task) task.result = section.text.slice(0, LIMITS.result);
  }
}

/** Read JSONL session entries, skipping partially written lines. An optional line filter avoids parsing unrelated lines. */
export function readEntries(file, lineFilter) {
  const entries = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line || (lineFilter && !lineFilter(line))) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // Partially written trailing lines are skipped.
    }
  }
  return entries;
}

/** Session JSONL files, optionally only those modified at or after `since` (epoch ms). */
export function sessionFiles(sessionsDir, since) {
  return readdirSync(sessionsDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !since || statSync(file).mtimeMs >= since);
}

/** Parse a date, ISO timestamp, or relative `<days>d` value into epoch milliseconds. */
export function parseTime(value, flag) {
  if (!value) return undefined;
  const days = /^(\d+)d$/.exec(value);
  const time = days ? Date.now() - Number(days[1]) * 86_400_000 : Date.parse(value);
  if (Number.isNaN(time)) throw new Error(`Invalid ${flag} value: ${value}`);
  return time;
}

function main() {
  const { values } = parseArgs({
    options: {
      "sessions-dir": { type: "string" },
      since: { type: "string" },
      until: { type: "string" },
      output: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(`Usage: node scripts/agent-run-routing.mjs [options]

  --sessions-dir <path> Session storage (default: PI_CODING_AGENT_SESSION_DIR,
                        then <PI_CODING_AGENT_DIR or ~/.pi/agent>/sessions)
  --since <date|Nd>     Only tasks started at or after this time (e.g. 30d)
  --until <date>        Only tasks started before this time
  --output <path>       Write new, non-probe tasks as JSONL for classification`);
    return;
  }
  const sessionsDir = resolve(
    values["sessions-dir"] ??
      process.env.PI_CODING_AGENT_SESSION_DIR ??
      join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent"), "sessions"),
  );
  const since = parseTime(values.since, "--since");
  const until = parseTime(values.until, "--until");
  const files = sessionFiles(sessionsDir, since);
  const tasks = [];
  let sessionsWithTasks = 0;
  for (const file of files) {
    const inWindow = sessionTasks(readEntries(file)).filter((task) => {
      const time = Date.parse(task.timestamp ?? "");
      return (!since || time >= since) && (!until || time < until);
    });
    if (inWindow.length) sessionsWithTasks++;
    for (const task of inWindow) tasks.push({ session: basename(file, ".jsonl"), ...task });
  }
  const counted = tasks.filter((task) => !task.followUp && !task.probe);
  const byProfile = {};
  for (const task of counted) byProfile[task.profile] = (byProfile[task.profile] ?? 0) + 1;
  console.log(
    `Sessions: ${files.length} scanned, ${sessionsWithTasks} with agent_run\n` +
      `Tasks: ${tasks.length} (${tasks.filter((task) => task.followUp).length} follow-ups, ` +
      `${tasks.filter((task) => !task.followUp && task.probe).length} probes)\n` +
      `New non-probe tasks: ${counted.length} (${counted.filter((task) => task.result).length} with result)`,
  );
  console.table(byProfile);
  if (values.output)
    writeFileSync(values.output, counted.map((task) => `${JSON.stringify(task)}\n`).join(""));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main();
