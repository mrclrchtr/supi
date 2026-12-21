import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { View } from "./session.ts";
import { type Match, watchOutput } from "./tool/process_start/input.ts";

type Notice = { launchId: string; outerId: string; view: View };
type Pending = Notice & { matches: Match[] };

/** Live hints and terminal notices use the same ownership and delivery gates. */
export type SendNotice = (view: View, matches: Match[]) => void;

/** Join terminal results and reads with their stored outer calls before steering Pi. */
export class CompletionNotices {
  private readonly pending = new Map<string, Pending>();
  private readonly windows = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly reads = new Map<string, Set<string>>();
  private wake?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly paused: () => boolean,
    private readonly send: SendNotice,
  ) {}

  cancel() {
    clearTimeout(this.wake);
    this.wake = undefined;
    for (const timer of this.windows.values()) clearTimeout(timer);
    this.windows.clear();
    this.pending.clear();
    this.reads.clear();
  }

  abandon(processId: string) {
    clearTimeout(this.windows.get(processId));
    this.windows.delete(processId);
    this.pending.delete(processId);
  }

  watch(
    owner: Omit<Notice, "view">,
    rules: Parameters<typeof watchOutput>[0],
    ctx: ExtensionContext,
  ) {
    const observe = watchOutput(rules);
    return (view: View) => {
      if (view.status !== "running") return;
      const matches = observe(view);
      if (matches.length) this.matched({ ...owner, view }, matches, ctx);
    };
  }

  private matched(notice: Notice, matches: Match[], ctx: ExtensionContext) {
    const id = notice.view.processId;
    const pending = this.pending.get(id) ?? { ...notice, matches: [] };
    for (const match of matches) {
      const previous = pending.matches.find((item) => item.rule === match.rule);
      if (previous) {
        previous.count += match.count;
        previous.last = match.last;
      } else pending.matches.push(match);
    }
    this.pending.set(id, pending);
    if (!this.windows.has(id) && ctx.isIdle()) this.scheduleWake(ctx);
  }

  ready(completion: Notice, ctx: ExtensionContext) {
    const id = completion.view.processId;
    const matches = this.pending.get(id)?.matches ?? [];
    this.abandon(id);
    this.pending.set(id, { ...completion, matches });
    if (ctx.isIdle()) this.scheduleWake(ctx);
  }

  /** Pi clears manual compaction after session_compact. Yield once, then recheck
   * idle so a new prompt can claim the next boundary instead. */
  scheduleWake(ctx: ExtensionContext) {
    if (this.paused() || this.wake || !this.pending.size) return;
    this.wake = setTimeout(() => {
      this.wake = undefined;
      if (!this.paused() && ctx.isIdle()) this.deliver(ctx);
    }, 0);
  }

  /** Record only terminal snapshots that survived the result hooks. */
  readResult(outerId: string, value: unknown, isError: boolean, text: unknown) {
    if (
      !value ||
      typeof value !== "object" ||
      !("processId" in value) ||
      typeof value.processId !== "string" ||
      !("status" in value)
    )
      return;
    if (isError && value.status === "succeeded") return;
    const completion = this.pending.get(value.processId);
    if (
      !completion ||
      completion.view.status === "running" ||
      value.status !== completion.view.status
    )
      return;
    // Failed commands already set isError. A hook can replace the visible outcome
    // with a denial while explicitly preserving the original structured snapshot.
    if (typeof text !== "string" || !text.startsWith(`${value.processId} ${value.status}`)) return;
    const reads = this.reads.get(outerId) ?? new Set<string>();
    reads.add(value.processId);
    this.reads.set(outerId, reads);
  }

  /** A direct failed command is collectable. A failed enclosing script is not a receipt. */
  private reconcile(branch: SessionEntry[]) {
    const results = new Set<string>();
    for (const entry of branch) {
      if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
      const { toolCallId, toolName, isError } = entry.message;
      results.add(toolCallId);
      const reads = this.reads.get(toolCallId);
      if (!reads) continue;
      if (!isError || toolName === "process_result") {
        for (const id of reads) this.pending.delete(id);
      }
      this.reads.delete(toolCallId);
    }
    return results;
  }

  /** Only a stored outer result establishes the launch, including a failed script. */
  deliver(ctx: ExtensionContext) {
    if (this.paused() || !this.pending.size) return;
    const branch = ctx.sessionManager.getBranch();
    const results = this.reconcile(branch);
    for (const { launchId, outerId, view, matches } of this.pending.values()) {
      if (!results.has(outerId) || !branch.some((entry) => entry.id === launchId)) continue;
      const id = view.processId;
      if (this.windows.has(id)) continue;
      this.pending.delete(id);
      if (view.status === "running") {
        // Start the window at delivery, not while waiting for the launch receipt.
        const timer = setTimeout(() => {
          this.windows.delete(id);
          if (this.pending.has(id) && ctx.isIdle()) this.deliver(ctx);
        }, 15_000);
        this.windows.set(id, timer);
      }
      this.send(view, matches);
    }
  }
}
