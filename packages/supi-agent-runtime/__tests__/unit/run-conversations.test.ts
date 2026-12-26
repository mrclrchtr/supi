import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import {
  createRunConversations,
  type RunCheckpointRecord,
  RunConversationConflict,
  type RunConversationFormat,
  type RunConversationTask,
  readRunCheckpoints,
} from "../../src/api.ts";
import { conversationOwner } from "../helpers/run-batch-owner.ts";

interface RecordData extends RunCheckpointRecord {
  readonly label: string;
}

const format: RunConversationFormat<RecordData, RecordData> = {
  read(entry) {
    if (entry.type !== "message" || entry.message.role !== "toolResult") return { records: [] };
    return entry.message.details as unknown as ReturnType<typeof format.read>;
  },
  identify: (stored) => stored,
  parse: (stored) => (stored.label ? { record: stored } : { error: "missing label" }),
  transitionError: (record, parent) =>
    parent && parent.label !== record.label ? "changed label" : undefined,
  describe: (damage) => `owner: ${damage}`,
};

function checkpoint(
  checkpointId: string,
  parentCheckpointId: string | null = null,
  conversationId = "a",
): RecordData {
  return {
    checkpointId,
    parentCheckpointId,
    conversationId,
    label: "test",
    leafId: checkpointId,
    entries: [
      {
        type: "custom",
        customType: "test",
        id: checkpointId,
        parentId: parentCheckpointId,
        timestamp: new Date(0).toISOString(),
        data: {},
      },
    ],
  };
}

function result(callId: string, records: RecordData[] = [], details = {}): SessionEntry {
  return {
    type: "message",
    id: callId,
    parentId: null,
    timestamp: new Date(0).toISOString(),
    message: {
      role: "toolResult",
      toolName: "agent_result",
      toolCallId: callId,
      isError: false,
      timestamp: 0,
      content: [],
      details: JSON.parse(JSON.stringify({ records, ...details })),
    },
  };
}

const first = checkpoint("first");
const next = checkpoint("next", "first");
const payload = { conversationId: "a", payloadId: "next", parentCheckpointId: "first" };
const target = { conversationId: "a", parentCheckpointId: "first" };
const fresh = { conversationId: "b", parentCheckpointId: null };
const assembled = { kind: "assembled", payloadId: "next" } as const;
function task(state: RunConversationTask["state"], conversationId = "a"): RunConversationTask {
  return { taskId: `task-${conversationId}`, conversationId, state };
}

function setup() {
  const branch = [result("launch", [first])];
  const owner = conversationOwner(branch);
  const conversations = createRunConversations({
    batches: owner,
    format,
    tasks: (batch) => batch.data,
  });
  const reserve = (targets: (typeof target | typeof fresh)[], start = async () => {}) =>
    conversations.startReserved({ branch, targets }, start);
  const activity = (id = "a") => conversations.inspect(branch).get(id)?.activity;
  return { branch, owner, conversations, activity, reserve };
}

describe("Run Checkpoint chains", () => {
  it("rebuilds context in stored order, ignoring canonical repeats even after an advance", () => {
    const { label, ...rest } = first;
    const { conversations } = readRunCheckpoints(
      [result("save", [first, next]), result("again", [{ label, ...rest }])],
      format,
    );
    expect(conversations.get("a")).toEqual({
      state: "available",
      latest: next,
      context: { entries: [...first.entries, ...next.entries], leafId: "next" },
    });
  });

  it.each([
    [{ ...next, label: "" }, "missing label"],
    [{ ...next, label: "other" }, "changed label"],
    [{ ...next, leafId: "unknown" }, "owner: invalid-entries"],
    [{ ...first, label: "conflict" }, "owner: conflicting-record"],
    [checkpoint("orphan", "unknown"), "owner: missing-parent"],
    [checkpoint("second-root"), "owner: incomplete-ancestry"],
  ] as const)("keeps damage local and remembers stored IDs: %s (%s)", (damaged, reason) => {
    const other = checkpoint("other", null, "b");
    const branch = [result("save", [first, damaged, other])];
    const { conversations, checkpointIds } = readRunCheckpoints(branch, format);
    expect(checkpointIds.has(damaged.checkpointId)).toBe(true);
    expect(conversations.get("a")).toMatchObject({
      state: "unavailable",
      reason,
      damaged,
      lastValid: first,
    });
    expect(conversations.get("b")).toMatchObject({ state: "available", latest: other });
  });

  it("parses against the named predecessor but rejects a fork from an older checkpoint", () => {
    const parse = vi.fn(format.parse);
    const fork = checkpoint("fork", "first");
    const { conversations } = readRunCheckpoints([result("save", [first, next, fork])], {
      ...format,
      parse,
    });
    expect(parse).toHaveBeenCalledWith(fork, first);
    expect(conversations.get("a")).toMatchObject({
      state: "unavailable",
      reason: "owner: missing-parent",
      lastValid: next,
    });
  });
});

describe("Run Conversation reservations", () => {
  it("reserves synchronously, rejects sets atomically and releases on startup failure", async () => {
    const { reserve } = setup();
    let fail!: (error: Error) => void;
    const blocked = reserve(
      [target],
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    const start = vi.fn(async () => {});
    await expect(reserve([fresh, target], start)).rejects.toMatchObject({
      conversationId: "a",
      reason: "starting",
    });
    await expect(reserve([fresh, fresh], start)).rejects.toMatchObject({
      conversationId: "b",
      reason: "duplicate-target",
    });
    expect(start).not.toHaveBeenCalled();
    await reserve([fresh]);
    fail(new Error("startup failed"));
    await expect(blocked).rejects.toThrow("startup failed");
    await reserve([target, fresh]);
  });

  it("rechecks the parent just before launch and releases the failed reservation", async () => {
    const { conversations, branch, reserve } = setup();
    await expect(
      conversations.startReserved({ branch, targets: [target] }, async (assertCurrent) => {
        branch.push(result("advance", [next]));
        assertCurrent(branch);
      }),
    ).rejects.toMatchObject({ conversationId: "a", reason: "changed-parent" });
    await expect(reserve([target])).rejects.toBeInstanceOf(RunConversationConflict);
    await reserve([{ ...target, parentCheckpointId: "next" }]);
  });
});

describe("Run Conversation locks", () => {
  it("locks running work everywhere, then follows launch, per-task collection and storage on rewinds", async () => {
    const { branch, owner, activity, conversations, reserve } = setup();
    const batch = owner.add("work", [
      task({ kind: "running" }),
      task({ kind: "assembled", payloadId: null }, "b"),
    ]);
    const launch = branch.splice(0);
    expect(activity()).toBe("busy");
    expect(conversations.inspect(branch).get("a")?.batch).toBe(batch);
    expect(activity("b")).toBeUndefined();
    batch.data[0] = task({ kind: "unassembled" });
    expect(activity()).toBeUndefined();
    branch.push(...launch);
    expect(activity()).toBe("pending-collection");
    await expect(reserve([target])).rejects.toMatchObject({
      reason: "pending-collection",
      mode: "background",
    });
    batch.data[0] = task(assembled);
    branch.push(result("partial", [], { batchId: "work", tasks: [{ taskId: "task-b" }] }));
    expect(activity("b")).toBeUndefined();
    expect(activity()).toBe("pending-collection");
    branch.push(result("stripped", [], { batchId: "work", tasks: [{ taskId: "task-a" }] }));
    expect(activity()).toBe("pending-storage");
    expect(conversations.isCollected(batch, branch)).toBe(false);
    branch.push(result("retry", [next]));
    expect(activity()).toBeUndefined();
    expect(conversations.isCollected(batch, branch)).toBe(true);
    branch.splice(1);
    expect(activity()).toBe("pending-collection");
    expect(conversations.isCollected(batch, branch)).toBe(false);
  });

  it("keeps foreground work pending across navigation until the parent turn ends", () => {
    const { branch, owner, activity, conversations } = setup();
    const batch = owner.add("work", [task({ kind: "running" })], "foreground");
    conversations.reconcile(branch, true, false);
    batch.data[0] = task(assembled);
    expect(activity()).toBe("pending-storage");
    conversations.reconcile(branch, true, false);
    expect(activity()).toBe("pending-storage");
    conversations.reconcile(branch, true, true);
    expect(activity()).toBeUndefined();
  });

  it.each(["running", "unassembled"] as const)(
    "keeps %s foreground work locked across legacy runtime navigation",
    async (kind) => {
      const { branch, owner, activity, conversations, reserve } = setup();
      const batch = owner.add("work", [task({ kind })], "foreground");
      conversations.reconcile(branch, true);
      batch.data[0] = task(assembled);
      expect(activity()).toBe("pending-storage");
      await expect(reserve([target])).rejects.toMatchObject({ reason: "pending-storage" });
      conversations.reconcile(branch, true);
      expect(activity()).toBeUndefined();
    },
  );

  it("releases foreground work on storage or turn end, including nested launches without an ID", () => {
    const { branch, owner, activity, conversations } = setup();
    const batch = owner.add("work", [task(assembled)], "foreground");
    expect(activity()).toBe("pending-storage");
    branch.push(result(batch.callId, [next]));
    expect(activity()).toBeUndefined();
    conversations.reconcile(branch, true);
    branch.pop();
    expect(activity()).toBeUndefined();
    branch.pop();
    owner.add("nested", [task(assembled), task({ kind: "free" }, "b")], "foreground");
    conversations.reconcile(branch, false);
    expect(activity()).toBe("pending-storage");
    expect(activity("b")).toBeUndefined();
    conversations.reconcile(branch, true);
    expect(activity()).toBeUndefined();
  });
});

describe("Run Conversation delivery", () => {
  it("reserves once across overlapping calls, retrying after stripped or discarded results and rewinds", () => {
    const { branch, owner, conversations } = setup();
    const batch = owner.add("work", [task(assembled)]);
    const deliver = (callId: string) =>
      conversations.deliver({ batch, branch, callId, payloads: [payload] }).get("next");
    expect(deliver("one")).toBe("include");
    conversations.reconcile(branch, false);
    expect(deliver("two")).toBe("omit");
    branch.push(result("one", [], { batchId: "work", tasks: [{ taskId: "task-a" }] }));
    conversations.reconcile(branch, false);
    expect(deliver("three")).toBe("include");
    conversations.reconcile(branch, true, false);
    expect(deliver("four")).toBe("include");
    branch.push(result("stored-elsewhere", [next]));
    conversations.reconcile(branch, false);
    expect(deliver("five")).toBe("repeat");
    branch.pop();
    expect(deliver("six")).toBe("include");
  });

  it("excludes only the delivering batch and checks stored history before competing advances", async () => {
    const { branch, owner, conversations, reserve } = setup();
    const batch = owner.add("original", [task({ kind: "free" })]);
    const deliver = () =>
      conversations.deliver({ batch, branch, callId: "collect", payloads: [payload] }).get("next");
    await reserve([target], async () => {
      expect(deliver()).toBe("omit");
    });
    const competitor = owner.add("competitor", [task({ kind: "running" })]);
    expect(deliver()).toBe("omit");
    branch.push(result("stored", [next]));
    expect(deliver()).toBe("repeat");
    branch.push(result("later", [checkpoint("later", "next")]));
    expect(deliver()).toBe("superseded");
    branch.splice(1);
    competitor.data[0] = task(assembled);
    expect(deliver()).toBe("omit");
    competitor.data[0] = task({ kind: "free" });
    expect(deliver()).toBe("include");
  });

  it("omits stale and damaged continuations without falling back to the last valid parent", () => {
    const { branch, owner, conversations } = setup();
    const batch = owner.add("work", [task(assembled)], "foreground");
    const deliver = () =>
      conversations
        .deliver({ batch, branch, callId: batch.callId, payloads: [payload] })
        .get("next");
    branch.push(result("advanced", [checkpoint("other", "first")]));
    expect(deliver()).toBe("omit");
    branch.pop();
    branch.push(result("damaged", [checkpoint("bad", "missing")]));
    expect(deliver()).toBe("omit");
  });

  it("tracks off-chain payload storage without advancing context and omits consumed payloads", () => {
    const { branch, owner, conversations, activity } = setup();
    const batch = owner.add("work", [task({ kind: "assembled", payloadId: "resume" })]);
    const deliver = () =>
      conversations
        .deliver({
          batch,
          branch,
          callId: "collect",
          payloads: [{ ...target, payloadId: "resume" }],
        })
        .get("resume");
    expect(deliver()).toBe("include");
    branch.push(
      result("collect", [], {
        batchId: "work",
        tasks: [{ taskId: "task-a" }],
        payloads: { delivered: ["resume"], consumed: [] },
      }),
    );
    expect(deliver()).toBe("repeat");
    expect(activity()).toBeUndefined();
    expect(conversations.isCollected(batch, branch)).toBe(true);
    expect(conversations.inspect(branch).get("a")?.saved).toMatchObject({
      state: "available",
      latest: first,
    });
    owner.add("newer", [task({ kind: "running" })]);
    expect(deliver()).toBe("repeat");
    branch.push(result("consume", [], { payloads: { delivered: [], consumed: ["resume"] } }));
    expect(deliver()).toBe("omit");
  });
});
