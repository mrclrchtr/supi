import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";

import { loadBashTimeoutConfig } from "@mrclrchtr/supi-core/bash-timeout";
import { supiProjectTrust } from "@mrclrchtr/supi-core/config";

/** Pi's local Bash backend uses a signed 32-bit millisecond timer. */
export const maxTimeoutSeconds = 2_147_483_647 / 1000;

const exited = ["succeeded", "failed"] as const;
const terminated = ["error", "timed_out", "canceled"] as const;
const active = ["starting", "running", "stopping"] as const;

/** Stop requests move starting and running commands to stopping before returning. */
export const stopStatuses = ["stopping", ...exited, ...terminated] as const;
/** All observable process states. */
export const resultStatuses = [...active, ...exited, ...terminated] as const;

/** A process snapshot, including only log metadata authorized by Bash. */
export type View = {
  processId: string;
  output: string;
  truncated?: boolean;
  full_output_error?: string;
  full_output_path?: string;
} & (
  | { status: (typeof active)[number] }
  | { status: (typeof exited)[number]; exit_code: number }
  | { status: (typeof terminated)[number]; reason: string }
);

// Pi clones tool arguments before tool_call. Carry provenance separately,
// scoped to this launch and shared with the guard across bundled Core copies.
const key = Symbol.for("@mrclrchtr/supi-core/default-bash-timeout-parent");
const shared = globalThis as Record<symbol, AsyncLocalStorage<string> | undefined>;
shared[key] ??= new AsyncLocalStorage<string>();
const defaults = shared[key];

type Job = { controller: AbortController; current: View; settled: Promise<View> };

/** The nested call outlives the launcher. Its promise, not Pi's transcript snapshot, owns settlement. */
export class Processes {
  private readonly jobs = new Map<string, Job>();

  start(
    parentId: string,
    ctx: ExtensionToolContext,
    request: { command: string; label?: string; timeout?: number },
  ) {
    const {
      command,
      label,
      timeout = loadBashTimeoutConfig(ctx.cwd, supiProjectTrust(ctx)).defaultTimeout,
    } = request;
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > maxTimeoutSeconds) {
      const field = request.timeout === undefined ? "bash-timeout.defaultTimeout" : "timeout";
      throw new Error(`${field} must be positive and at most ${maxTimeoutSeconds} seconds`);
    }
    const processId = randomUUID();
    const current: View = { processId, status: "starting", output: "" };
    const controller = new AbortController();
    const launch = () => run(ctx, { command, timeout }, current, controller.signal);
    const job: Job = {
      controller,
      current,
      settled: request.timeout === undefined ? defaults.run(parentId, launch) : launch(),
    };
    this.jobs.set(processId, job);
    void job.settled.then((view) => {
      job.current = view;
    });
    return {
      processId,
      status: "starting" as const,
      timeout,
      label: label?.trim() || command.trim().slice(0, 60),
    };
  }

  stop(processId: string) {
    const job = this.jobs.get(processId);
    if (!job) throw new Error("Unknown process");
    const { current } = job;
    if (current.status === "starting" || current.status === "running") {
      current.status = "stopping";
      job.controller.abort();
    }
    return { processId, status: current.status };
  }

  async result(processId: string, wait = false) {
    const job = this.jobs.get(processId);
    if (!job) throw new Error("Unknown process");
    return wait ? job.settled : job.current;
  }
}

function fieldType(schema: object | undefined, name: string) {
  const fields = schema && "properties" in schema ? schema.properties : undefined;
  if (!fields || typeof fields !== "object") return;
  const field: unknown = Reflect.get(fields, name);
  return field && typeof field === "object" && "type" in field ? field.type : undefined;
}

function compatible(ctx: ExtensionToolContext) {
  const bash = ctx.tools.find((tool) => tool.name === "bash");
  const code = fieldType(bash?.outputSchema, "exit_code");
  return (
    fieldType(bash?.parameters, "command") === "string" &&
    fieldType(bash?.parameters, "timeout") === "number" &&
    fieldType(bash?.outputSchema, "output") === "string" &&
    (code === "number" || code === "integer")
  );
}

/** Never reconstruct an exit from log text or fall back to unredacted updates after a result hook. */
function outcome(
  processId: string,
  timeout: number,
  stopped: boolean,
  { result, isError }: Awaited<ReturnType<ExtensionToolContext["executeTool"]>>,
): View {
  const data = result.structuredContent;
  if (data && typeof data === "object" && "exit_code" in data) {
    const { exit_code, output, truncated, full_output_error, full_output_path } = data;
    if (
      typeof exit_code === "number" &&
      Number.isSafeInteger(exit_code) &&
      typeof output === "string" &&
      (exit_code !== 0 || !isError)
    ) {
      return {
        processId,
        status: exit_code === 0 ? "succeeded" : "failed",
        exit_code,
        output,
        ...(typeof truncated === "boolean" && { truncated }),
        ...(typeof full_output_error === "string" && { full_output_error }),
        ...(typeof full_output_path === "string" && { full_output_path }),
      };
    }
  }
  const text = result.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  if (isError) return bashFailure(processId, text, timeout, stopped);
  return { processId, status: "error", reason: "No reliable Bash outcome", output: text };
}

/** Pi appends a blank line and a diagnostic. Only recognize the actual deadline
 * or a confirmed abort, never infer either from ordinary command output. */
function bashFailure(processId: string, text: string, timeout: number, stopped: boolean): View {
  const separator = text.lastIndexOf("\n\n");
  const output = separator < 0 ? "" : text.slice(0, separator);
  const reason = separator < 0 ? text : text.slice(separator + 2);
  const deadline = `Command timed out after ${timeout} seconds`;
  if (reason === deadline || reason.startsWith(`${deadline}. The shell exited`))
    return { processId, status: "timed_out", reason, output };
  if (stopped && (reason === "Command aborted" || reason === "Operation aborted"))
    return { processId, status: "canceled", reason, output };
  const last = text.trim().split("\n").at(-1);
  return {
    processId,
    status: "error",
    reason: last?.slice(0, 512) || "No reliable Bash outcome",
    output: text === last ? "" : text,
  };
}

async function run(
  ctx: ExtensionToolContext,
  input: { command: string; timeout: number },
  live: View,
  signal: AbortSignal,
): Promise<View> {
  const { processId } = live;
  try {
    if (!compatible(ctx)) {
      throw new Error("Session Bash is unavailable or incompatible");
    }
    const call = await ctx.executeTool("bash", input, {
      signal,
      onUpdate(update) {
        // Bash snapshots overlap and precede its final tool_result filters.
        // Live reads go through process_result's own hooks; settlement replaces this view.
        if (!signal.aborted) live.status = "running";
        live.output = update.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
      },
    });
    return outcome(processId, input.timeout, signal.aborted, call);
  } catch (error) {
    return { processId, status: "error", reason: String(error), output: "" };
  }
}
