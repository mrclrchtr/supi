import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConsultationAgent } from "../consultation-agent.ts";
import { type IsolatedAntigravityPaths, prepareIsolatedAntigravityHome } from "../isolated-home.ts";
import type { AntigravityExecutionFacts, AntigravityProgressCallback } from "../types.ts";
import { eventType, isRecord, toolName } from "./event-values.ts";
import { AntigravityEventAccumulator } from "./events.ts";
import { MAX_STREAM_EVENTS, parseNdjsonLine, StreamLimitError } from "./ndjson.ts";
import { AntigravityResponseError } from "./response-error.ts";
import type { AntigravityProbeResult } from "./subprocess.ts";
import { AntigravityProcessError, runBoundedChildProcess } from "./subprocess.ts";

const DEFAULT_RUN_TIMEOUT_MS = 5 * 60 * 1_000;
const DEFAULT_PROBE_TIMEOUT_MS = 15 * 1_000;

export type { AntigravityProbeResult } from "./subprocess.ts";
export { AntigravityProcessError } from "./subprocess.ts";

/**
 * Register extra roots per process, never in the shared profile. Like the selected
 * workspace, these roots are writable by the agent's commands and file tools.
 */
export function buildAntigravityRunArguments(options: {
  schemaPath: string;
  model: string;
  /** Only new conversations select a profile; resumes retain their saved definition. */
  agentName?: string;
  conversationId?: string;
  workspaceDirectory?: string;
  additionalReadOnlyDirectories?: readonly string[];
}): string[] {
  return [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--json-schema",
    options.schemaPath,
    "--model",
    options.model,
    "--print-timeout",
    "5m",
    "--sandbox",
    ...[
      ...new Set([
        ...(options.workspaceDirectory ? [options.workspaceDirectory] : []),
        ...(options.additionalReadOnlyDirectories ?? []),
      ]),
    ].flatMap((directory) => ["--add-dir", directory]),
    "--disable-slash-commands",
    ...(options.conversationId
      ? ["--conversation", options.conversationId]
      : options.agentName
        ? ["--agent", options.agentName]
        : []),
  ];
}

/** Fixed arguments for the pre-run project hook probe. */
export const PROJECT_HOOK_PROBE_ARGUMENTS = Object.freeze([
  "-p",
  "/hooks",
  "--output-format",
  "json",
  "--print-timeout",
  "15s",
]);

/** Run a bounded structured Antigravity conversation. */
export async function runAntigravityConversation(options: {
  paths: IsolatedAntigravityPaths;
  cwd: string;
  prompt: string;
  model: string;
  conversationId?: string;
  /** Add the selected project directory to agy's sandbox workspace. */
  workspaceDirectory?: string;
  /** Canonical extra roots; the agent can read and write them. */
  additionalReadOnlyDirectories?: readonly string[];
  schema: Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Override the temporary schema parent for isolated integration tests. */
  schemaDirectoryParent?: string;
  onActivity?: AntigravityProgressCallback;
  onProcessStart?: () => void;
}): Promise<AntigravityExecutionFacts> {
  await prepareIsolatedAntigravityHome(options.paths);
  let schemaDirectory: string | undefined;
  let inspectionAgent: Awaited<ReturnType<typeof createConsultationAgent>> | undefined;
  const responseToken = randomUUID();
  const accumulator = new AntigravityEventAccumulator({
    expectedResponseToken: responseToken,
    workspaceDirectory: options.cwd,
    additionalReadOnlyDirectories: options.additionalReadOnlyDirectories,
  });
  let eventCount = 0;
  try {
    if (!options.conversationId) {
      inspectionAgent = await createConsultationAgent(options.paths.homeDir);
    }
    schemaDirectory = await mkdtemp(
      join(options.schemaDirectoryParent ?? tmpdir(), "supi-consulting-schema-"),
    );
    const schemaPath = join(schemaDirectory, "answer.json");
    // A resumed CLI can replay its previous structured output. Bind and locally
    // validate this invocation rather than trusting terminal success or schema shape.
    const schema = {
      ...options.schema,
      properties: {
        ...(isRecord(options.schema.properties) ? options.schema.properties : {}),
        responseToken: { type: "string", enum: [responseToken] },
      },
      required: [
        ...(Array.isArray(options.schema.required) ? options.schema.required : []),
        "responseToken",
      ],
    };
    await writeFile(schemaPath, `${JSON.stringify(schema)}\n`, { mode: 0o600 });
    const args = buildAntigravityRunArguments({
      schemaPath,
      model: options.model,
      agentName: inspectionAgent?.name,
      conversationId: options.conversationId,
      workspaceDirectory: options.workspaceDirectory,
      additionalReadOnlyDirectories: options.additionalReadOnlyDirectories,
    });
    const processResult = await runBoundedChildProcess({
      args,
      cwd: options.cwd,
      homeDir: options.paths.homeDir,
      prompt: options.prompt,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS,
      onLine: (line) => {
        const event = parseNdjsonLine(line);
        if (!event) return;
        eventCount += 1;
        if (eventCount > MAX_STREAM_EVENTS) {
          throw new StreamLimitError("event-limit");
        }
        options.onActivity?.(safeActivityLabel(event));
        accumulator.consume(event);
      },
      onProcessStart: options.onProcessStart,
    });
    return finishWithApprovalReason(accumulator, processResult.stderr);
  } catch (error) {
    const processError = error instanceof AntigravityProcessError ? error : undefined;
    // biome-ignore lint/style/useErrorCause: the custom process error preserves the protocol cause.
    throw new AntigravityProcessError(
      processError?.message ?? "Antigravity returned an invalid stream.",
      processError?.kind ?? "protocol",
      {
        cause: error,
        reason: error instanceof AntigravityResponseError ? error.reason : processError?.reason,
        exitCode: processError?.exitCode,
        stderr: processError?.stderr,
        diagnostics: { ...accumulator.diagnostics, eventCount },
      },
    );
  } finally {
    await Promise.all([
      inspectionAgent?.dispose(),
      schemaDirectory ? rm(schemaDirectory, { recursive: true, force: true }) : undefined,
    ]);
  }
}

// agy reports this on stderr and exits with code 0 when headless mode auto-denies an action.
const HEADLESS_APPROVAL_DENIAL = /headless mode cannot prompt for/i;

/** Name the cause when agy ends a run without an answer after auto-denying an approval. */
function finishWithApprovalReason(
  accumulator: AntigravityEventAccumulator,
  stderr: string,
): AntigravityExecutionFacts {
  try {
    return accumulator.finish();
  } catch (error) {
    if (
      error instanceof AntigravityResponseError &&
      (error.reason === "missing-answer" || error.reason === "missing-terminal") &&
      HEADLESS_APPROVAL_DENIAL.test(stderr)
    ) {
      throw new AntigravityResponseError("approval-required", { cause: error });
    }
    throw error;
  }
}

/** Run one bounded agy command and retain only bounded text for its caller. */
export async function runAntigravityProbe(options: {
  paths: IsolatedAntigravityPaths;
  cwd: string;
  args: string[];
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  onProcessStart?: () => void;
}): Promise<AntigravityProbeResult> {
  await prepareIsolatedAntigravityHome(options.paths);
  const lines: string[] = [];
  const result = await runBoundedChildProcess({
    args: options.args,
    cwd: options.cwd,
    homeDir: options.paths.homeDir,
    signal: options.signal,
    timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    maxStdoutBytes: options.maxStdoutBytes,
    allowNonZero: true,
    onLine: (line) => lines.push(line),
    onProcessStart: options.onProcessStart,
  });
  return { ...result, stdout: lines.join("\n") };
}

function safeActivityLabel(event: Record<string, unknown>): string {
  const name = toolName(event);
  if (name) return `activity: ${name}`;
  const type = eventType(event);
  return type ? `activity: ${type}` : "activity: processing";
}
