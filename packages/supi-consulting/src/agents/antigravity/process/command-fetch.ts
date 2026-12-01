import { hashSourceUrl } from "../../../evidence-hash.ts";
import { isRecord } from "./event-values.ts";

const FETCH_PROGRAMS: ReadonlySet<string> = new Set(["curl", "wget"]);
const COMMAND_FIELDS: ReadonlySet<string> = new Set(["commandline", "command", "cmd"]);
const MAX_COMMAND_CHARS = 8_192;
const MAX_FETCH_URLS = 8;
// Quotes, whitespace, and shell operators end a URL token.
const URL_PATTERN = /https?:\/\/[^\s'"`<>|;&()\\]+/gi;
const EXIT_CODE_PATTERN = /Command exited with code (-?\d+)/;

/**
 * Add source hashes for the URLs of a finished `run_command` step that ran `curl` or `wget`
 * with exit code 0, and return whether it was such a page read. The gemini-4-hydrogen models
 * have no URL-reading tool and fetch pages this way. The step must carry its parameters;
 * otherwise nothing is observed.
 */
export function recordSuccessfulFetch(
  name: string,
  input: unknown,
  event: Record<string, unknown>,
  sourceHashes: Set<string>,
): boolean {
  if (name !== "run_command" || !isSuccessfulCommandResult(event)) return false;
  const urls = extractCommandFetchUrls(input);
  for (const url of urls) sourceHashes.add(hashSourceUrl(url));
  return urls.length > 0;
}

/**
 * Return the HTTP(S) URLs that a `curl` or `wget` command line requests.
 *
 * Commands are split at shell separators; only segments whose program is a fetch tool
 * contribute URLs, so `echo https://…` or a URL in a `grep` pattern is not a page read.
 */
export function extractCommandFetchUrls(input: unknown): string[] {
  const command = commandLine(input);
  if (!command) return [];
  const urls = new Set<string>();
  for (const segment of command.split(/\|\||&&|[|;&\n]|\$\(|`/)) {
    if (!FETCH_PROGRAMS.has(programName(segment))) continue;
    for (const match of segment.matchAll(URL_PATTERN)) {
      const url = parseHttpUrl(match[0]);
      if (url) urls.add(url);
      if (urls.size >= MAX_FETCH_URLS) return [...urls];
    }
  }
  return [...urls];
}

/**
 * Return whether a finished `run_command` reported exit code 0.
 *
 * Antigravity reports command steps as done even when the command failed; the exit code
 * appears only in the step output. Missing output stays unconfirmed rather than successful.
 */
export function isSuccessfulCommandResult(event: Record<string, unknown>): boolean {
  const output = commandOutput(event);
  const code = output?.match(EXIT_CODE_PATTERN)?.[1];
  return code === "0";
}

function commandLine(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;
  for (const [key, value] of Object.entries(input)) {
    if (!COMMAND_FIELDS.has(key.toLowerCase().replace(/[-_]/g, ""))) continue;
    if (typeof value === "string" && value.length <= MAX_COMMAND_CHARS) return value;
  }
  return undefined;
}

function programName(segment: string): string {
  const words = segment.trim().split(/\s+/);
  // Skip leading environment assignments such as `LANG=C curl …`.
  const program = words.find((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) ?? "";
  return program.slice(program.lastIndexOf("/") + 1);
}

function parseHttpUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function commandOutput(event: Record<string, unknown>): string | undefined {
  const info = isRecord(event.tool_info) ? event.tool_info : event.toolInfo;
  const output = isRecord(info) ? info.output : event.output;
  // Only the leading status lines are needed; the command's own output follows them.
  return typeof output === "string" ? output.slice(0, 512) : undefined;
}
