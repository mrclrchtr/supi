import { randomUUID } from "node:crypto";
import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { loadBashTimeoutConfig, withInheritedBashTimeout } from "@mrclrchtr/supi-core/bash-timeout";
import { supiProjectTrust } from "@mrclrchtr/supi-core/config";
import { liveOutput, settledOutput } from "./snapshots.ts";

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
  output_notice?: string;
  firstLine?: number;
  full_output_error?: string;
  full_output_path?: string;
} & (
  | { status: (typeof active)[number] }
  | { status: (typeof exited)[number]; exit_code: number }
  | { status: (typeof terminated)[number]; reason: string }
);

/** A stop request remains live until Bash settles. */
export function isLive(view: View) {
  return active.some((status) => status === view.status);
}

type Progress = (view: View) => void;
type Job = {
  controller: AbortController;
  current: View;
  settled: Promise<View>;
  listeners: Set<Progress>;
};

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
    const state = { listeners: new Set<Progress>(), controller, current };
    const launch = () => run(ctx, { command, timeout }, state);
    const job: Job = {
      ...state,
      settled:
        request.timeout === undefined ? withInheritedBashTimeout(parentId, launch) : launch(),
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

  async result(processId: string, wait = false, progress?: Progress) {
    const job = this.jobs.get(processId);
    if (!job) throw new Error("Unknown process");
    if (!wait) return { ...job.current };
    if (!progress || !isLive(job.current)) return job.settled;
    progress(job.current);
    job.listeners.add(progress);
    try {
      return await job.settled;
    } finally {
      job.listeners.delete(progress);
    }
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

/** Pi throws a formatted preview without structured metadata. Strip its footer,
 * but never trust printed line numbers or paths, or restore a pre-hook spill. */
function failureOutput(output: string) {
  const footer =
    /\n\n\[Showing (?:lines \d+-\d+ of \d+(?: \([^)\n]+ limit\))?|last [^\n]+? of line \d+ \(line is [^)\n]+\))\. (?:Full output: [^\n]+|Could not save the full output: ([^\n]+))\]$/.exec(
      output,
    );
  if (!footer) return { output };
  return {
    output: output.slice(0, footer.index),
    truncated: true,
    ...(footer[1] && { full_output_error: footer[1] }),
  };
}

/** Pi appends a blank line and a diagnostic. Only recognize the actual deadline
 * or a confirmed abort, never infer either from ordinary command output. */
function bashFailure(processId: string, text: string, timeout: number, stopped: boolean): View {
  const separator = text.lastIndexOf("\n\n");
  const preview = failureOutput(separator < 0 ? "" : text.slice(0, separator));
  const reason = separator < 0 ? text : text.slice(separator + 2);
  const deadline = `Command timed out after ${timeout} seconds`;
  if (reason === deadline || reason.startsWith(`${deadline}. The shell exited`))
    return { processId, status: "timed_out", reason, ...preview };
  if (stopped && (reason === "Command aborted" || reason === "Operation aborted"))
    return { processId, status: "canceled", reason, ...preview };
  if ("truncated" in preview)
    return { processId, status: "error", reason: reason.slice(0, 512), ...preview };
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
  { current: live, controller, listeners }: Omit<Job, "settled">,
): Promise<View> {
  const { processId } = live;
  try {
    if (!compatible(ctx)) {
      throw new Error("Session Bash is unavailable or incompatible");
    }
    const { signal } = controller;
    const call = await ctx.executeTool("bash", input, {
      signal,
      onUpdate(update) {
        // Bash snapshots overlap and precede its final tool_result filters.
        // Live reads go through process_result's own hooks; settlement replaces this view.
        if (!signal.aborted) live.status = "running";
        const text = update.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
        liveOutput(live, text, update.details);
        for (const listener of listeners) listener(live);
      },
    });
    return settledOutput(outcome(processId, input.timeout, signal.aborted, call));
  } catch (error) {
    return { processId, status: "error", reason: String(error), output: "" };
  }
}
