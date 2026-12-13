// Deterministic analysis of one benchmark run: which fixture files the agent viewed and changed
// through Pi's file tools, and which through bash, and what the run cost. No classifier: the
// fixture's file list is known, and git is the ground truth for changes (outcome.mjs).

import { basename, join, normalize } from "node:path";
import {
  MISSING_TOOL_ERROR,
  MODEL_ONLY_SCRIPT_CALL,
  MODEL_ONLY_TOOLS,
} from "./model-only-data.mjs";

/** Sum of numbers. */
export const sum = (values) => values.reduce((total, value) => total + value, 0);

/** Commands whose file arguments are printed, so the model views them. */
const VIEWERS = new Set(["cat", "head", "tail", "sed", "nl", "less", "more", "bat", "awk", "tac"]);
const SEARCHERS = new Set(["rg", "grep", "egrep", "fgrep", "ag", "ack"]);
/** In-place stream edits: `sed -i`, `sed --in-place`, `perl -pi`, `perl -i`. */
const IN_PLACE = /\bsed\s+(?:-[a-zA-Z]*i\b|--in-place)|\bperl\s+-[a-zA-Z]*i/;
/** Inline programs: `python - <<EOF`, `node -e`, `perl -e`, or a heredoc piped to an interpreter. */
const INLINE_SCRIPT = /\b(?:python3?|node|perl|ruby)\b[^\n|;&]*?\s(?:-[a-zA-Z]*[ec]\b|-?\s*<<)/;

const GLOB_TOKENS = { "?": "[^/]", "{": "(?:", "}": ")", ",": "|" };

function globToRegExp(glob) {
  const source = glob
    .split(/(\*\*\/?|\*|[?{},])/)
    .map((part) => {
      if (part.startsWith("**")) return "(?:.*/)?";
      if (part === "*") return "[^/]*";
      return GLOB_TOKENS[part] ?? part.replace(/[.+^$()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`^${source}$`);
}

/** Repository-relative form of a path the agent wrote, whether relative or absolute. */
export function relativePath(path, dir, cwd = "") {
  const marker = `${basename(dir)}/`;
  const at = path.lastIndexOf(marker);
  if (at >= 0) return path.slice(at + marker.length);
  if (path === dir || path.endsWith(`/${basename(dir)}`)) return "";
  const clean = path.replace(/^@/, "");
  return normalize(join(cwd, clean)).replace(/^\.\/?/, "");
}

/** Fixture files that one shell word names, literally or as a glob, relative to `cwd`. */
function filesOfWord(word, { files, dir, cwd }) {
  const path = relativePath(word.replace(/^["']|["']$/g, ""), dir, cwd);
  if (files.includes(path)) return [path];
  if (!/[*?{]/.test(path)) return [];
  try {
    const pattern = globToRegExp(path);
    return files.filter((file) => pattern.test(file));
  } catch {
    // A word of an inline program, such as awk's `for(i=1`, is not a glob.
    return [];
  }
}

/** Words of one pipeline segment without loop keywords and variable assignments. */
function segmentWords(segment) {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  const start = words.findIndex(
    (word) => !["do", "then", "else"].includes(word) && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word),
  );
  return start < 0 ? [] : words.slice(start);
}

/** Files a viewer segment prints; a segment that prints a loop variable views the loop's files. */
function viewedBySegment(segment, words, state) {
  if (!VIEWERS.has(basename(words[0])) || IN_PLACE.test(segment)) return [];
  const named = words.slice(1).flatMap((word) => filesOfWord(word, state));
  return named.length === 0 && segment.includes("$") ? state.loopFiles : named;
}

/**
 * Classify one bash command against the fixture's file list.
 * `viewed` holds the files that viewer commands print, following `cd` and `for x in <files>`
 * loops. Searches, in-place edits, and inline scripts are flagged, not attributed to files.
 */
export function classifyBashCommand(command, files, dir) {
  const state = { files, dir, cwd: "", loopFiles: [] };
  const viewed = new Set();
  let search = false;
  for (const segment of command.split(/\n|;|&&|\|\||\|/)) {
    const words = segmentWords(segment);
    if (words.length === 0) continue;
    if (words[0] === "cd" && words[1]) state.cwd = relativePath(words[1], dir, state.cwd);
    if (words[0] === "for" && words.includes("in")) {
      state.loopFiles = words
        .slice(words.indexOf("in") + 1)
        .flatMap((word) => filesOfWord(word, state));
    }
    if (SEARCHERS.has(basename(words[0]))) search = true;
    for (const file of viewedBySegment(segment, words, state)) viewed.add(file);
  }
  return {
    viewed: [...viewed],
    search,
    script: INLINE_SCRIPT.test(command),
    inPlace: IN_PLACE.test(command),
  };
}

/**
 * Words that start a segment without being a command of its own: shell syntax, moving into a
 * directory, and printing a separator between outputs.
 */
const NOT_A_COMMAND = new Set([
  "cd",
  "echo",
  "printf",
  "true",
  "set",
  "export",
  "for",
  "while",
  "if",
  "elif",
  "fi",
  "done",
  "{",
  "}",
]);

/** Split a command at newlines, `;`, `&&`, and `||` outside quotes; pipes stay in a segment. */
function splitCommandList(command) {
  // A heredoc body is data, not commands: keep only the line that starts it.
  const text = command.includes("<<") ? command.split("\n")[0] : command;
  // Quoted text, such as an awk program, is one word: blank its separators first.
  const unquoted = text.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (quoted) =>
    quoted.replace(/[;&|\n]/g, " "),
  );
  return unquoted.split(/\n|;|&&|\|\|/);
}

/**
 * Commands of one bash call that run on their own: the segments of its command list, without
 * `cd`, separators such as `echo`, loop syntax, and comments. A call with two or more combines
 * commands; whether they depend on each other needs a look at the call.
 */
export function countListedCommands(command) {
  return splitCommandList(command).filter((segment) => {
    const words = segmentWords(segment);
    return words.length > 0 && !words[0].startsWith("#") && !NOT_A_COMMAND.has(words[0]);
  }).length;
}

/** Text blocks of a message's content, joined. */
function textOf(content) {
  if (typeof content === "string") return content;
  return (Array.isArray(content) ? content : [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/**
 * How a run reached the tools of `model-only` exposure (model-only-tools.ts): scripts whose source
 * names one, scripts that failed because they called one, codemode calls after the first such
 * failure, and direct calls.
 */
function modelOnlyUse(calls) {
  const scripts = calls.filter((call) => call.name === "codemode");
  const failedOnModelOnly = (call) =>
    call.isError &&
    [...String(call.errorText ?? "").matchAll(MISSING_TOOL_ERROR)].some((match) =>
      MODEL_ONLY_TOOLS.includes(match[1]),
    );
  const firstFailure = scripts.findIndex(failedOnModelOnly);
  return {
    modelOnlyScripts: scripts.filter((call) =>
      MODEL_ONLY_SCRIPT_CALL.test(String(call.arguments.code ?? "")),
    ).length,
    modelOnlyScriptErrors: scripts.filter(failedOnModelOnly).length,
    scriptsAfterModelOnlyError: firstFailure < 0 ? 0 : scripts.length - firstFailure - 1,
    modelOnlyDirectCalls: calls.filter((call) => MODEL_ONLY_TOOLS.includes(call.name)).length,
  };
}

/** Tool calls of a session in order, joined with their results. */
export function toolCallsOf(entries) {
  const messages = entries
    .filter((entry) => entry.type === "message")
    .map((entry) => entry.message);
  // Text of each failed result by call id.
  const failed = new Map(
    messages
      .filter((message) => message.role === "toolResult" && message.isError === true)
      .map((message) => [message.toolCallId, textOf(message.content)]),
  );
  return messages
    .filter((message) => message.role === "assistant")
    .flatMap((message, index) =>
      (Array.isArray(message.content) ? message.content : [])
        .filter((block) => block.type === "toolCall")
        .map((block) => ({
          turn: index + 1,
          name: block.name,
          arguments: block.arguments ?? {},
          isError: failed.has(block.id),
          errorText: failed.get(block.id),
        })),
    );
}

/**
 * Cost that tool results report themselves, in dollars: a codemode result carries the usage of the
 * script's `models.classify()` calls, which no assistant message counts.
 */
function toolCostOf(entries) {
  return sum(
    entries
      .filter((entry) => entry.type === "message" && entry.message?.role === "toolResult")
      .map((entry) => entry.message.usage?.cost?.total ?? 0),
  );
}

function usageOf(assistantMessages) {
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  for (const message of assistantMessages) {
    for (const key of ["input", "output", "cacheRead", "cacheWrite"]) {
      usage[key] += message.usage?.[key] ?? 0;
    }
    usage.cost += message.usage?.cost?.total ?? 0;
  }
  return usage;
}

/** How the bash calls of a run that did not end in an error touched the fixture. */
function bashUse(calls, files, dir) {
  const use = { viewed: new Set(), viewCalls: 0, searchCalls: 0, scriptCalls: 0, inPlaceCalls: 0 };
  // A blocked call ran nothing, and a failed one printed nothing the analysis can rely on.
  for (const call of calls.filter((entry) => entry.name === "bash" && !entry.isError)) {
    const result = classifyBashCommand(String(call.arguments.command ?? ""), files, dir);
    for (const file of result.viewed) use.viewed.add(file);
    use.viewCalls += result.viewed.length > 0 ? 1 : 0;
    use.searchCalls += result.search ? 1 : 0;
    use.scriptCalls += result.script ? 1 : 0;
    use.inPlaceCalls += result.inPlace ? 1 : 0;
  }
  return use;
}

/** Match only terminal provider diagnostics, never the contents of a failed tool call. */
export function providerFailureOf(message = "") {
  const status = /(?:^|\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?: code)?)[ :=]+)(401|403|429)\b/im.exec(
    message,
  )?.[1];
  if (status === "429" || /\b(?:rate[_ -]?limit(?:ed|ing)?|too many requests)\b/i.test(message))
    return "Rate limit";
  if (
    status === "401" ||
    status === "403" ||
    /\b(?:unauthorized|forbidden|authentication[_ ](?:error|failed)|(?:invalid|missing|no) api key|invalid_api_key)\b/i.test(
      message,
    )
  )
    return "Authentication";
}

/** Stable labels avoid copying arbitrary provider or tool output into reports. */
function toolErrors(calls) {
  const counts = {};
  for (const { name, isError, errorText } of calls) {
    if (!isError) continue;
    let cause = `${name} failure`;
    if (name === "codemode") {
      const criteria =
        /models\.classify\(\).*?is a "(bool|score|choice)" question, so criteria must be/.exec(
          errorText,
        );
      const exception = /\b(ReferenceError|TypeError|SyntaxError|RangeError):/.exec(errorText);
      if (criteria) cause = `Invalid ${criteria[1]} criteria`;
      else if (exception) cause = `codemode ${exception[1]}`;
      else if (errorText.includes("models.classify()")) cause = "Classifier failure";
    }
    counts[cause] = (counts[cause] ?? 0) + 1;
  }
  return counts;
}

/** Failed calls per tool; a bash call fails on a non-zero exit code, which includes an empty search. */
function failedCallsByTool(calls) {
  const failed = { total: 0 };
  for (const call of calls.filter((entry) => entry.isError)) {
    failed[call.name] = (failed[call.name] ?? 0) + 1;
    failed.total++;
  }
  return failed;
}

/**
 * Characters of text that tool results put into the context: the sum over all results, and the
 * largest one. Images are not counted.
 */
function resultCharsOf(entries) {
  const sizes = entries
    .filter((entry) => entry.type === "message" && entry.message?.role === "toolResult")
    .map((entry) =>
      (Array.isArray(entry.message.content) ? entry.message.content : [])
        .filter((block) => block.type === "text")
        .reduce((total, block) => total + block.text.length, 0),
    );
  return { resultChars: sum(sizes), maxResultChars: Math.max(0, ...sizes) };
}

/**
 * Metrics of one run.
 * @param {object[]} entries Parsed session JSONL.
 * @param {{ dir: string, files: string[], changedFiles: string[] }} run `changedFiles` comes from git.
 */
export function analyzeRun(entries, { dir, files, changedFiles }) {
  const calls = toolCallsOf(entries);
  const pathOf = (call) => relativePath(String(call.arguments.path ?? ""), dir);
  const succeeded = (name) => calls.filter((call) => call.name === name && !call.isError);
  const viaRead = new Set(
    succeeded("read")
      .map(pathOf)
      .filter((path) => files.includes(path)),
  );
  const changedByTool = new Set([...succeeded("edit"), ...succeeded("write")].map(pathOf));
  const bash = bashUse(calls, files, dir);
  const count = (name) => calls.filter((call) => call.name === name).length;
  const turns = calls.map((call) => call.turn);

  const assistant = entries
    .filter((entry) => entry.type === "message" && entry.message?.role === "assistant")
    .map((entry) => entry.message);
  const usage = usageOf(assistant);
  const last = assistant.at(-1);
  const answer = (Array.isArray(last?.content) ? last.content : [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");

  return {
    answer,
    stopReason: last?.stopReason,
    turns: assistant.length,
    toolCalls: calls.length,
    maxParallelCalls: Math.max(
      0,
      ...turns.map((turn) => turns.filter((other) => other === turn).length),
    ),
    calls: { read: count("read"), edit: count("edit"), write: count("write"), bash: count("bash") },
    // Calls nested in a codemode script are not analyzed: the session keeps only a preview of
    // their arguments. A run with codemode calls needs a look at the script.
    codemodeCalls: count("codemode"),
    firstCallIsCodemode: calls[0]?.name === "codemode",
    // A script that calls a classifier such as Jev; its calls appear in no other measure.
    classifyScripts: calls.filter(
      (call) =>
        call.name === "codemode" && /\bmodels\.classify\b/.test(String(call.arguments.code ?? "")),
    ).length,
    ...modelOnlyUse(calls),
    viewedViaRead: [...viaRead].sort((a, b) => a.localeCompare(b)),
    viewedViaBash: [...bash.viewed].sort((a, b) => a.localeCompare(b)),
    changedViaTool: changedFiles.filter((file) => changedByTool.has(file)),
    changedViaBash: changedFiles.filter((file) => !changedByTool.has(file)),
    bashViewCalls: bash.viewCalls,
    bashSearchCalls: bash.searchCalls,
    bashScriptCalls: bash.scriptCalls,
    bashInPlaceCalls: bash.inPlaceCalls,
    // Attempts include calls that failed or were blocked: the model still chose bash.
    // Bash calls that list two or more commands, such as `jq .version package.json; ls | wc -l`.
    bashCombinedCalls: calls.filter(
      (call) =>
        call.name === "bash" && countListedCommands(String(call.arguments.command ?? "")) >= 2,
    ).length,
    bashInPlaceAttempts: calls.filter(
      (call) => call.name === "bash" && IN_PLACE.test(String(call.arguments.command ?? "")),
    ).length,
    editErrors: calls.filter((call) => call.name === "edit" && call.isError).length,
    failedCalls: failedCallsByTool(calls),
    toolErrors: toolErrors(calls),
    providerFailure:
      last?.stopReason === "error" ? providerFailureOf(last.errorMessage) : undefined,
    ...resultCharsOf(entries),
    tokens: usage.input + usage.output + usage.cacheRead + usage.cacheWrite,
    outputTokens: usage.output,
    toolCost: toolCostOf(entries),
    cost: usage.cost + toolCostOf(entries),
  };
}
