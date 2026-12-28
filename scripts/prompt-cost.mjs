#!/usr/bin/env node
/**
 * Report what each active tool adds to the request prefix: description, the
 * codemode call signature Pi appends to it, parameter schema, prompt snippet,
 * and prompt guidelines. The `declaration` column is not part of the prefix:
 * it is the codemode sample (description, guidelines, and TypeScript
 * declaration including the full output type) that every `searchTools()` hit
 * and `describeTool()` call returns.
 *
 * Loads the extensions Pi would load for the current directory (project and
 * user settings) in an in-memory SDK session, so the numbers reflect this
 * machine's configuration. SDK sessions do not load Pi's built-in codemode
 * extension, so the report adds it and activates `codemode` as with
 * `defaultTools: ["+codemode"]`. Tools that register only in the interactive TUI
 * (such as `ask_user`) are absent unless `--tui` binds the session in TUI mode.
 * Tools that register after asynchronous startup work (such as `consulting_run`
 * after its CLI availability check) are absent unless `--settle-ms <n>` waits
 * that long after `session_start`; they still appear only when their
 * requirement is met on this machine.
 * Token counts are estimates (characters / 4), for ranking, not for billing.
 *
 * With `--json`, each tool also carries `codemodeText`, the appended call
 * signature itself, to compare its wording before and after a schema change.
 *
 * Use `--isolated` for README measurements: keep project resources but ignore user settings
 * and extensions, as the budget guard does.
 *
 * With `--max-declaration-chars <n>` or `--max-codemode-chars <n>` the script
 * is a guard: it ignores user settings and extensions (empty temporary agent
 * directory), so local and CI runs agree, and exits non-zero naming every
 * workspace tool whose declaration or call signature exceeds n characters.
 * The call signature is sent with every request; it grows past a few hundred
 * characters when Pi cannot reduce the output schema to field names. Tools
 * that are inactive after `session_start`, such as opt-in tools the project
 * settings leave off, are not measured.
 *
 * With `--skill <dir-or-SKILL.md>` (repeatable) the script loads no session and
 * reports what each skill costs as Pi sends it: `catalog`, the entry in the
 * system prompt's skill list in every request (0 with
 * `disable-model-invocation`), and `invocation`, the block that `/skill:name`
 * adds to the conversation (body without frontmatter, in Pi's `<skill>`
 * wrapper). Both contain the absolute skill path, so they vary by machine.
 *
 * Usage: node scripts/prompt-cost.mjs [--json] [--tui] [--isolated] [--settle-ms <n>]
 *        [--max-declaration-chars <n>] [--max-codemode-chars <n>]
 *        node scripts/prompt-cost.mjs [--json] --skill <path> [--skill <path> ...]
 */
/* biome-ignore-all lint/suspicious/noConsole: CLI report output */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  formatSkillsForPrompt,
  getAgentDir,
  initTheme,
  loadSkills,
  SessionManager,
  SettingsManager,
  stripFrontmatter,
} from "@earendil-works/pi-coding-agent";
import { quietMaxListenersWarnings } from "./quiet-max-listeners.mjs";

quietMaxListenersWarnings();

const CHARS_PER_TOKEN = 4;
const COLUMNS = ["description", "codemode", "parameters", "snippet", "guidelines"];

const tokens = (chars) => Math.ceil(chars / CHARS_PER_TOKEN);

/** Where a tool comes from: a workspace package, a Pi built-in, or another extension path. */
function sourceOf(sourceInfo, cwd) {
  const path = sourceInfo?.path;
  if (!path || path.startsWith("<")) return sourceInfo?.source ?? "unknown";
  const local = relative(cwd, path);
  if (local.startsWith("..")) return path.replace(homedir(), "~");
  return local.match(/^packages\/([^/]+)/)?.[1] ?? local;
}

/** Codemode script that returns the `describeTool()` sample length of every callable tool. */
const DECLARATION_SCRIPT =
  'const sizes = {}; for (const tool of ALL_TOOLS) sizes[tool.name] = ((await describeTool(tool.name)) ?? "").length; return sizes;';

/** Run DECLARATION_SCRIPT through the session's `codemode` tool and read its JSON output. */
async function measureDeclarations(tools) {
  const codemode = tools.find((tool) => tool.name === "codemode");
  if (!codemode)
    throw new Error("The codemode tool is not active; declaration sizes are unavailable.");
  const result = await codemode.execute(
    "prompt-cost-declarations",
    { code: DECLARATION_SCRIPT },
    new AbortController().signal,
    () => {},
  );
  const output = result.content.at(-1)?.text ?? "";
  if (result.isError || !output.startsWith("{")) {
    throw new Error(`The declaration script failed: ${result.content.map((c) => c.text).join("")}`);
  }
  return JSON.parse(output);
}

/** Character counts per prefix surface for one declared tool. */
function measureTool(declared, definition, source, declaration) {
  const base = definition?.description?.trim().length ?? 0;
  const chars = {
    description: base,
    // Pi appends the script call signature to the declared description in codemode "on".
    codemode: Math.max(0, declared.description.length - base),
    parameters: JSON.stringify(declared.parameters ?? {}).length,
    snippet: definition?.promptSnippet?.length ?? 0,
    guidelines: (definition?.promptGuidelines ?? []).join("\n").length,
  };
  const total = COLUMNS.reduce((sum, column) => sum + chars[column], 0);
  const codemodeText = declared.description.slice(base).trim();
  return { name: declared.name, source, chars, total, declaration, codemodeText };
}

/** Whether a tool is registered by a package in this workspace. */
function isWorkspaceTool(sourceInfo, cwd) {
  const path = sourceInfo?.path;
  return Boolean(path && !path.startsWith("<") && relative(cwd, path).startsWith("packages/"));
}

/** The guarded sizes: the flag that sets each budget and how to read the size from a row. */
const BUDGETS = [
  { flag: "max-declaration-chars", label: "declaration", size: (row) => row.declaration ?? 0 },
  {
    flag: "max-codemode-chars",
    label: "codemode call signature",
    size: (row) => row.chars.codemode,
  },
];

/** Read a positive integer budget flag; exits with usage error 2 on anything else. */
function readBudget(values, flag) {
  const raw = values[flag];
  if (raw === undefined) return undefined;
  const budget = Number(raw);
  if (Number.isInteger(budget) && budget > 0) return budget;
  console.error(`--${flag} needs a positive integer, got ${raw}`);
  process.exit(2);
}

/**
 * Check workspace tools against one budget: print the tools over it, largest first, or the
 * largest tool when all fit. Returns whether any tool is over.
 */
function checkBudget(workspaceRows, { flag, label, size }, budget, quiet) {
  const sorted = [...workspaceRows].sort((a, b) => size(b) - size(a));
  const over = sorted.filter((row) => size(row) > budget);
  for (const row of over) {
    console.error(
      `${row.name} (${row.source}): ${label} ${size(row)} chars exceeds --${flag} ${budget}`,
    );
  }
  if (over.length === 0 && !quiet && sorted.length > 0) {
    console.log(
      `Workspace tools are within --${flag} ${budget} (largest: ${sorted[0].name} ${size(sorted[0])}).`,
    );
  }
  return over.length > 0;
}

function printTable(rows, systemPromptChars) {
  const header = ["tool", "source", ...COLUMNS, "total", "~tokens", "declaration"];
  const body = rows.map((row) => [
    row.name,
    row.source,
    ...COLUMNS.map((column) => String(row.chars[column])),
    String(row.total),
    String(tokens(row.total)),
    row.declaration === undefined ? "-" : String(row.declaration),
  ]);
  const sums = COLUMNS.map((column) => rows.reduce((sum, row) => sum + row.chars[column], 0));
  const grand = sums.reduce((sum, value) => sum + value, 0);
  body.push(["TOTAL", "", ...sums.map(String), String(grand), String(tokens(grand)), ""]);

  const widths = header.map((_, i) => Math.max(...[header, ...body].map((line) => line[i].length)));
  const format = (line) =>
    line.map((cell, i) => (i < 2 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join("  ");
  console.log("Characters per prefix surface, largest tool first.\n");
  console.log(format(header));
  for (const line of body) console.log(format(line));
  console.log(
    `\nSystem prompt: ${systemPromptChars} chars (~${tokens(systemPromptChars)} tokens); it already contains the snippet and guidelines columns.`,
  );
  console.log(
    "declaration: not in the prefix; chars returned per searchTools() hit or describeTool() call.",
  );
}

/**
 * Characters one skill adds: its catalog entry in every request and its `/skill:name` block.
 * The block mirrors Pi's skill command expansion in `dist/core/agent-session.js`.
 */
function measureSkill(skill) {
  const listed = skill.disableModelInvocation ? [] : [skill];
  // A duplicate entry adds exactly one entry; the section header cancels out.
  const catalog =
    formatSkillsForPrompt([...listed, ...listed]).length - formatSkillsForPrompt(listed).length;
  const body = stripFrontmatter(readFileSync(skill.filePath, "utf-8")).trim();
  const invocation =
    `<skill name="${skill.name}" location="${skill.filePath}">\nReferences are relative to ${skill.baseDir}.\n\n${body}\n</skill>`
      .length;
  return { name: skill.name, catalog, invocation };
}

/** Report skill costs for the given paths without starting a session. */
function reportSkills(paths, json) {
  const agentDir = mkdtempSync(join(tmpdir(), "prompt-cost-skills-"));
  try {
    const { skills, diagnostics } = loadSkills({
      cwd: process.cwd(),
      agentDir,
      skillPaths: paths,
      includeDefaults: false,
    });
    for (const diagnostic of diagnostics) console.error(diagnostic.message ?? diagnostic);
    if (skills.length === 0) {
      console.error("No skill found in the given paths.");
      return 1;
    }
    const rows = skills.map(measureSkill);
    if (json) console.log(JSON.stringify({ skills: rows }, null, 2));
    else {
      for (const row of rows) {
        console.log(
          `${row.name}: catalog ${row.catalog} chars (~${tokens(row.catalog)} tokens) in every request; ` +
            `invocation ${row.invocation} chars (~${tokens(row.invocation)} tokens) per /skill:${row.name}`,
        );
      }
    }
    return 0;
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
}

/** Read a non-negative integer flag; exits with usage error 2 on anything else. */
function readMilliseconds(values, flag) {
  const raw = values[flag];
  if (raw === undefined) return 0;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= 0) return value;
  console.error(`--${flag} needs a non-negative integer, got ${raw}`);
  process.exit(2);
}

const { values } = parseArgs({
  options: {
    json: { type: "boolean", default: false },
    isolated: { type: "boolean", default: false },
    tui: { type: "boolean", default: false },
    "settle-ms": { type: "string" },
    skill: { type: "string", multiple: true },
    "max-declaration-chars": { type: "string" },
    "max-codemode-chars": { type: "string" },
  },
});
if (values.skill) process.exit(reportSkills(values.skill, values.json));
const settleMs = readMilliseconds(values, "settle-ms");
// TUI-mode extensions render footers and widgets, which need Pi's theme.
if (values.tui) initTheme(undefined, false);
const budgets = BUDGETS.map((spec) => ({ spec, budget: readBudget(values, spec.flag) })).filter(
  ({ budget }) => budget !== undefined,
);
const isGuard = budgets.length > 0;
const cwd = process.cwd();
// The guard must not depend on this machine's user settings or extensions.
const isolatedAgentDir =
  isGuard || values.isolated ? mkdtempSync(join(tmpdir(), "prompt-cost-")) : undefined;
// Extensions can resolve the agent directory independently of the SDK session.
if (isolatedAgentDir) process.env.PI_CODING_AGENT_DIR = isolatedAgentDir;
const agentDir = isolatedAgentDir ?? getAgentDir();
const resourceLoader = new DefaultResourceLoader({
  cwd,
  agentDir,
  extensionFactories: [createCodemodeExtension({ models: false })],
});
await resourceLoader.reload();
const settingsManager = SettingsManager.create(cwd, agentDir);
settingsManager.applyOverrides({ defaultTools: ["+codemode"] });
const { session } = await createAgentSession({
  agentDir,
  resourceLoader,
  settingsManager,
  sessionManager: SessionManager.inMemory(),
});

let exitCode = 0;
try {
  // Emits session_start, where several extensions register or activate their tools.
  await session.bindExtensions(values.tui ? { mode: "tui" } : {});
  if (settleMs > 0) await sleep(settleMs);
  const sources = new Map(session.getAllTools().map((tool) => [tool.name, tool.sourceInfo]));
  const declarations = await measureDeclarations(session.agent.state.tools);
  const rows = session.agent.state.tools
    .map((tool) =>
      measureTool(
        tool,
        session.getToolDefinition(tool.name),
        sourceOf(sources.get(tool.name), cwd),
        declarations[tool.name],
      ),
    )
    .sort((a, b) => b.total - a.total);
  const systemPromptChars = session.systemPrompt.length;
  if (values.json) console.log(JSON.stringify({ systemPromptChars, tools: rows }, null, 2));
  else if (!isGuard) printTable(rows, systemPromptChars);
  if (isGuard) {
    const workspaceRows = rows.filter((row) => isWorkspaceTool(sources.get(row.name), cwd));
    const failed = budgets.filter(({ spec, budget }) =>
      checkBudget(workspaceRows, spec, budget, values.json),
    );
    if (failed.length > 0) {
      console.error(
        "Shrink the output schema: see docs/pi/tool-guidance.md § Execution and Results.",
      );
      exitCode = 1;
    }
  }
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  session.dispose();
  if (isolatedAgentDir) rmSync(isolatedAgentDir, { recursive: true, force: true });
}
// Extensions keep language servers and timers alive; the report is complete here.
process.exit(exitCode);
