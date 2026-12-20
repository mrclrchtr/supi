// Bash Timeout domain entry for `@mrclrchtr/supi-core/bash-timeout`.
//
// Pi's bash tool has no default timeout, so one hung command (a test stuck in a
// loop, `find /`) blocks a session or Agent Run indefinitely. The guard injects
// the configured default into bash calls without `timeout`, and records Debug
// events when a timeout fires so the default can be tuned from real data.

import { AsyncLocalStorage } from "node:async_hooks";
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { loadSupiConfig } from "./config/config.ts";
import { type SupiProjectTrust, supiProjectTrust } from "./config/project-trust.ts";
import { defineSupiConfigSection } from "./config/sections.ts";
import { recordDebugEvent } from "./debug-registry.ts";

/** Effective `bash-timeout` config section. */
export interface BashTimeoutConfig extends Record<string, unknown> {
  /** Seconds applied to `bash` calls that set no `timeout`. */
  defaultTimeout: number;
}

export const BASH_TIMEOUT_DEFAULTS: BashTimeoutConfig = {
  defaultTimeout: 600,
};

/** The `bash-timeout` section; a time limit grants no access, so it applies untrusted. */
export const BASH_TIMEOUT_CONFIG = defineSupiConfigSection({
  section: "bash-timeout",
  defaults: BASH_TIMEOUT_DEFAULTS,
  trustExemptKeys: ["defaultTimeout"],
});

/** Debug category recorded when a `bash` call ends by timeout. */
export const BASH_TIMEOUT_DEBUG_CATEGORY = "bash-timeout";
/** Debug category recorded when a timed-out command is started again. */
export const BASH_TIMEOUT_RETRY_DEBUG_CATEGORY = "bash-timeout-retry";

const DEBUG_SOURCE = "supi-bash-timeout";
const MAX_COMMAND_PREVIEW = 200;
const MAX_REMEMBERED_TIMEOUTS = 32;
// Pi appends this status to the output of a timed-out bash call.
const TIMEOUT_STATUS_RE =
  /Command timed out after (\d+(?:\.\d+)?) seconds(\. The shell exited[^\n]*)?\s*$/;

const RULE_PREFIX = "`bash` calls without `timeout` stop after ";

/** Usage rule of `bash` that names the default timeout in seconds. */
export function bashTimeoutRule(defaultTimeout: number): string {
  return `${RULE_PREFIX}${defaultTimeout} seconds; set \`timeout\` for longer runs.`;
}

function isValidTimeout(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** Load the effective `bash-timeout` config (defaults ← global ← project). */
export function loadBashTimeoutConfig(cwd: string, trust: SupiProjectTrust): BashTimeoutConfig {
  const raw = loadSupiConfig(BASH_TIMEOUT_CONFIG, cwd, trust);
  return {
    defaultTimeout: isValidTimeout(raw.defaultTimeout)
      ? raw.defaultTimeout
      : BASH_TIMEOUT_DEFAULTS.defaultTimeout,
  };
}

// Pi clones tool arguments. Share diagnostic provenance across bundled Core copies instead.
const parentKey = Symbol.for("@mrclrchtr/supi-core/default-bash-timeout-parent");
const shared = globalThis as Record<symbol, AsyncLocalStorage<string> | undefined>;

/** Attribute a nested Bash call's pre-applied default to its parent without changing the deadline. */
export function withInheritedBashTimeout<T>(parentId: string, launch: () => T): T {
  shared[parentKey] ??= new AsyncLocalStorage<string>();
  return shared[parentKey].run(parentId, launch);
}

/** Where the guard runs; recorded in Debug events. */
export type BashTimeoutOrigin = "session" | "agent-run";

/** Options of {@link registerBashTimeoutGuard}. */
export interface BashTimeoutGuardOptions {
  readonly origin: BashTimeoutOrigin;
}

interface TrackedCall {
  readonly command: string;
  readonly timeoutSeconds: number;
  readonly injected: boolean;
  readonly nested: boolean;
  readonly startedAt: number;
  lastOutputAt?: number;
}

interface TimedOutCommand {
  readonly timeoutSeconds: number;
  readonly injected: boolean;
  readonly at: number;
}

function commandPreview(command: string): string {
  return command.length > MAX_COMMAND_PREVIEW
    ? `${command.slice(0, MAX_COMMAND_PREVIEW)}…`
    : command;
}

function resultText(result: unknown): string {
  const content = (result as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (part && typeof part === "object" && "text" in part ? String(part.text) : ""))
    .join("\n");
}

/**
 * Register the bash timeout guard on one Pi runtime (a session or an Agent Run child).
 *
 * - `tool_call`: injects the configured default into `bash` calls without `timeout`, including
 *   nested calls such as codemode's `tools.bash`; explicit values are kept.
 * - `tool_execution_end`: records a `bash-timeout` Debug event when a call ended by timeout, with
 *   whether the timeout was injected, the elapsed time, and how long before the timeout the
 *   command last produced output (a silent hang versus a command still at work).
 * - A later `bash` call with the same command records `bash-timeout-retry` with the new timeout,
 *   the signal that the previous timeout fired too early.
 *
 * - `before_agent_start`: adds {@link bashTimeoutRule} to the usage rules of `bash`, because
 *   Pi's schema describes `timeout` as having no default.
 *
 * The command appears truncated in `data` and complete in `rawData`.
 */
export function registerBashTimeoutGuard(pi: ExtensionAPI, options: BashTimeoutGuardOptions): void {
  const calls = new Map<string, TrackedCall>();
  const timedOut = new Map<string, TimedOutCommand>();
  const trust = (ctx: Parameters<typeof supiProjectTrust>[0]) => supiProjectTrust(ctx);

  pi.on("before_agent_start", (event, ctx) => {
    const promptOptions = event.systemPromptOptions;
    if (!promptOptions.selectedTools.includes("bash")) return;
    const rule = bashTimeoutRule(loadBashTimeoutConfig(ctx.cwd, trust(ctx)).defaultTimeout);
    const rules = (promptOptions.toolGuidelines.bash ?? []).filter(
      (existing) => !existing.startsWith(RULE_PREFIX),
    );
    rules.push(rule);
    promptOptions.toolGuidelines.bash = rules;
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!isToolCallEventType("bash", event)) return;
    const input = event.input;
    const missing = input.timeout === undefined || input.timeout === null;
    if (missing) {
      input.timeout = loadBashTimeoutConfig(ctx.cwd, trust(ctx)).defaultTimeout;
    }
    const injected =
      missing ||
      (event.parentToolCallId !== undefined &&
        shared[parentKey]?.getStore() === event.parentToolCallId);
    const command = typeof input.command === "string" ? input.command : "";
    const now = Date.now();

    const previous = timedOut.get(command);
    if (previous) {
      timedOut.delete(command);
      recordDebugEvent({
        source: DEBUG_SOURCE,
        level: "info",
        category: BASH_TIMEOUT_RETRY_DEBUG_CATEGORY,
        message: `Timed-out bash command started again (${previous.timeoutSeconds}s → ${input.timeout}s)`,
        cwd: ctx.cwd,
        data: {
          origin: options.origin,
          previousTimeoutSeconds: previous.timeoutSeconds,
          previousInjected: previous.injected,
          timeoutSeconds: input.timeout,
          injected,
          sinceTimeoutMs: now - previous.at,
          command: commandPreview(command),
        },
        rawData: { command },
      });
    }

    calls.set(event.toolCallId, {
      command,
      timeoutSeconds: input.timeout as number,
      injected,
      nested: event.parentToolCallId !== undefined,
      startedAt: now,
    });
  });

  pi.on("tool_execution_update", async (event) => {
    const call = calls.get(event.toolCallId);
    // Pi sends an empty update when bash starts; only updates with text are output.
    if (call && resultText(event.partialResult) !== "") call.lastOutputAt = Date.now();
  });

  pi.on("tool_execution_end", async (event, ctx) => {
    const call = calls.get(event.toolCallId);
    if (!call) return;
    calls.delete(event.toolCallId);
    if (!event.isError) return;
    const match = TIMEOUT_STATUS_RE.exec(resultText(event.result));
    if (!match) return;

    const now = Date.now();
    timedOut.delete(call.command);
    timedOut.set(call.command, {
      timeoutSeconds: call.timeoutSeconds,
      injected: call.injected,
      at: now,
    });
    if (timedOut.size > MAX_REMEMBERED_TIMEOUTS) {
      const oldest = timedOut.keys().next().value;
      if (oldest !== undefined) timedOut.delete(oldest);
    }

    recordDebugEvent({
      source: DEBUG_SOURCE,
      level: "info",
      category: BASH_TIMEOUT_DEBUG_CATEGORY,
      message: `bash timed out after ${call.timeoutSeconds}s (${call.injected ? "default" : "explicit"})`,
      cwd: ctx.cwd,
      data: {
        origin: options.origin,
        timeoutSeconds: call.timeoutSeconds,
        injected: call.injected,
        nested: call.nested,
        elapsedMs: now - call.startedAt,
        // null: no output at all during the run.
        lastOutputAgoMs: call.lastOutputAt === undefined ? null : now - call.lastOutputAt,
        backgroundKeptWriting: match[2] !== undefined,
        command: commandPreview(call.command),
      },
      rawData: { command: call.command },
    });
  });
}
