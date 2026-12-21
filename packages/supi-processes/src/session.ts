import { randomUUID } from "node:crypto";
import type { ExtensionContext, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { loadBashTimeoutConfig, withInheritedBashTimeout } from "@mrclrchtr/supi-core/bash-timeout";
import { supiProjectTrust } from "@mrclrchtr/supi-core/config";
import { hasCompatibleBash } from "./bash-compatibility.ts";
import { processLimit } from "./config.ts";
import { CompletionNotices, type SendNotice } from "./notices.ts";
import { liveOutput, settledOutput } from "./snapshots.ts";
import type { StartRequest } from "./tool/process_start/spec.ts";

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
type LiveState = {
  current: View;
  controller: AbortController;
  listeners: Set<Progress>;
  lastOutput?: number;
};
type Job = LiveState & {
  launchId: string;
  label: string;
  started: number;
  finished?: number;
  order?: number;
  settled: Promise<View>;
};

/** The nested call outlives the launcher. Its promise, not Pi's transcript snapshot, owns settlement. */
export class Processes {
  private readonly jobs = new Map<string, Job>();
  private manager?: ExtensionContext["sessionManager"];
  private readonly pending = new Map<string, { launchId: string; outerId: string }>();
  readonly notices: CompletionNotices;
  private completed = 0;
  private parent?: AbortSignal;
  private paused = false;
  private closed = false;
  constructor(send: SendNotice) {
    this.notices = new CompletionNotices(() => this.deliveryPaused, send);
  }

  /** All Pi replacement paths shut down the old factory before activating the next. */
  async close() {
    this.closed = true;
    this.notices.cancel();
    this.pending.clear();
    this.observeParent(undefined);
    for (const job of this.jobs.values()) {
      job.listeners.clear();
      this.requestStop(job);
    }
    await Promise.all(Array.from(this.jobs.values(), (job) => job.settled));
    this.jobs.clear();
    this.manager = undefined;
  }

  /** Script signals end independently; only the containing agent can pause delivery. */
  readonly abortParent = () => {
    this.paused = true;
    this.notices.cancel();
    for (const job of this.jobs.values()) this.requestStop(job);
  };

  observeParent(signal: AbortSignal | undefined) {
    this.parent?.removeEventListener("abort", this.abortParent);
    this.parent = signal;
    if (signal?.aborted) this.abortParent();
    else signal?.addEventListener("abort", this.abortParent, { once: true });
  }

  resumeDelivery() {
    this.paused = false;
  }

  get deliveryPaused() {
    return this.closed || this.paused;
  }

  /** Pi persists only the outer assistant call, even when Codemode later fails. */
  prepare(id: string, outer: string, ctx: ExtensionContext) {
    if (this.closed) return;
    this.manager = ctx.sessionManager;
    const launch = this.manager
      .getBranch()
      .reverse()
      .find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "assistant" &&
          entry.message.content.some((part) => part.type === "toolCall" && part.id === outer),
      );
    if (launch) this.pending.set(id, { launchId: launch.id, outerId: outer });
  }

  forget(id: string) {
    this.pending.delete(id);
  }

  private branch() {
    return new Set(this.closed ? [] : this.manager?.getBranch().map((entry) => entry.id));
  }

  refresh() {
    const branch = this.branch();
    for (const job of this.jobs.values()) {
      if (!branch.has(job.launchId)) {
        this.notices.abandon(job.current.processId);
        job.listeners.clear();
        this.requestStop(job);
      }
    }
  }

  private owned(processId: string) {
    const job = this.jobs.get(processId);
    if (!job || !this.branch().has(job.launchId)) throw new Error("Unknown process");
    return job;
  }

  /** Replayed notices must not advertise expired or off-branch handles. */
  visibleProcesses() {
    const branch = this.branch();
    const visible = new Set<string>();
    for (const [id, job] of this.jobs) if (branch.has(job.launchId)) visible.add(id);
    return visible;
  }

  assertAccess(processId: string) {
    this.owned(processId);
  }

  private readonly slots = new Set<View>();

  start(parentId: string, ctx: ExtensionToolContext, request: StartRequest) {
    const {
      command,
      label,
      timeout = loadBashTimeoutConfig(ctx.cwd, supiProjectTrust(ctx)).defaultTimeout,
    } = request;
    if (!Number.isFinite(timeout) || timeout <= 0 || timeout > maxTimeoutSeconds) {
      const field = request.timeout === undefined ? "bash-timeout.defaultTimeout" : "timeout";
      throw new Error(`${field} must be positive and at most ${maxTimeoutSeconds} seconds`);
    }
    if (this.closed) throw new Error("Process session closed");
    this.parent?.throwIfAborted();
    const owner = this.pending.get(parentId);
    if (!owner || !this.branch().has(owner.launchId)) throw new Error("Missing process launch");
    const processId = randomUUID();
    const current: View = { processId, status: "starting", output: "" };
    const controller = new AbortController();
    const state = { listeners: new Set<Progress>(), controller, current };
    const limit = processLimit(ctx);
    if (this.slots.size >= limit) {
      const summary = active.map((status) => {
        const count = [...this.slots].filter((view) => view.status === status).length;
        return `${count} ${status}`;
      });
      throw new Error(`Background process limit ${limit} reached: ${summary.join(", ")}`);
    }
    if (request.notifyOn !== undefined)
      state.listeners.add(this.notices.watch(owner, request.notifyOn, ctx));
    this.slots.add(current);
    const launch = () => run(ctx, { command, timeout }, state);
    const job: Job = Object.assign(state, {
      launchId: owner.launchId,
      label: label?.trim() || command.trim().slice(0, 60),
      started: Date.now(),
      settled:
        request.timeout === undefined ? withInheritedBashTimeout(parentId, launch) : launch(),
    });
    this.jobs.set(processId, job);
    void job.settled.then((view) => {
      this.slots.delete(current);
      state.listeners.clear();
      job.current = view;
      job.finished = Date.now();
      job.order = ++this.completed;
      if (controller.signal.aborted || this.closed) return;
      this.notices.ready({ ...owner, view }, ctx);
    });
    return {
      processId,
      status: "starting" as const,
      timeout,
      label: job.label,
    };
  }

  private visibleJobs() {
    const running: Job[] = [];
    const recent: Job[] = [];
    const branch = this.branch();
    for (const job of this.jobs.values()) {
      if (!branch.has(job.launchId)) continue;
      if (job.finished === undefined) running.push(job);
      else recent.push(job);
    }
    recent.sort((a, b) => (b.order ?? 0) - (a.order ?? 0));
    return running.concat(recent.slice(0, 10));
  }

  list() {
    const now = Date.now();
    return this.visibleJobs().map(({ current, label, started, finished }) => ({
      processId: current.processId,
      status: current.status,
      label,
      elapsedMs: Math.max(0, (finished ?? now) - started),
      ...("exit_code" in current && { exit_code: current.exit_code }),
    }));
  }

  /** UI-only snapshots never count as collection or change process_list's payload. */
  activity() {
    const now = Date.now();
    return this.visibleJobs().map(({ current, label, started, finished, lastOutput }) => ({
      processId: current.processId,
      status: current.status,
      label,
      elapsedMs: Math.max(0, (finished ?? now) - started),
      lastOutput,
      output: current.output,
      active: isLive(current),
    }));
  }

  stop(processId: string) {
    return this.requestStop(this.owned(processId));
  }

  private requestStop(job: Job) {
    const { current } = job;
    if (current.status === "starting" || current.status === "running") {
      this.notices.abandon(current.processId);
      current.status = "stopping";
      job.controller.abort();
    }
    return { processId: current.processId, status: current.status };
  }

  async result(
    processId: string,
    wait = false,
    options: { signal?: AbortSignal; progress?: Progress } = {},
  ) {
    const job = this.owned(processId);
    if (!wait || job.finished !== undefined) return { ...job.current };
    const { signal, progress } = options;
    signal?.throwIfAborted();
    let abort!: () => void;
    const interrupted = new Promise<never>((_, reject) => {
      abort = () => reject(new Error("Process wait aborted"));
    });
    signal?.addEventListener("abort", abort, { once: true });
    try {
      if (progress) {
        job.listeners.add(progress);
        progress(job.current);
      }
      return await Promise.race([job.settled, interrupted]);
    } finally {
      signal?.removeEventListener("abort", abort);
      if (progress) job.listeners.delete(progress);
    }
  }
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
  state: LiveState,
): Promise<View> {
  const { current: live, controller, listeners } = state;
  const { processId } = live;
  try {
    if (!hasCompatibleBash(ctx)) {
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
        if (live.output) state.lastOutput = Date.now();
        for (const listener of listeners) listener(live);
      },
    });
    return settledOutput(outcome(processId, input.timeout, signal.aborted, call));
  } catch (error) {
    return { processId, status: "error", reason: String(error), output: "" };
  }
}
