import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { RunBatch, RunBatchHandle, RunBatchMode } from "./background/types.ts";
import type { AgentRunContextDelta } from "./context.ts";
import type { AgentRunContext } from "./types.ts";

/** Identity and context delta shared by all Run Checkpoints. */
export interface RunCheckpointRecord extends AgentRunContextDelta {
  readonly checkpointId: string;
  readonly conversationId: string;
  readonly parentCheckpointId: string | null;
}

/** Structural damage detected independently of an owner's record format. */
export type ChainDamage =
  | "conflicting-record"
  | "incomplete-ancestry"
  | "missing-parent"
  | "invalid-entries";

/** Owner-specific storage, validation and wording for one kind of Run Conversation. */
export interface RunConversationFormat<R extends RunCheckpointRecord, S> {
  /** Records in stored order, plus optional off-chain payload identities. */
  read(entry: SessionEntry): {
    readonly records: readonly S[];
    readonly payloads?: {
      readonly delivered: readonly string[];
      readonly consumed: readonly string[];
    };
  };
  /** Best-effort identity of a possibly damaged record. */
  identify(stored: S): {
    readonly conversationId?: string;
    readonly checkpointId?: string;
    readonly parentCheckpointId?: string | null;
  };
  /** Validate the stored shape with access to the named predecessor. */
  parse(stored: S, predecessor: R | undefined): { readonly record: R } | { readonly error: string };
  /** Check domain invariants after validating ancestry. */
  transitionError?(record: R, parent: R | undefined): string | undefined;
  /** Describe structural damage in owner terms. */
  describe(damage: ChainDamage): string;
}

/** What one batch task means for its conversation. */
export interface RunConversationTask {
  readonly taskId: string;
  readonly conversationId: string;
  readonly state:
    | { readonly kind: "running" }
    /** Settled without a result that advances or renews the conversation. */
    | { readonly kind: "free" }
    /** Settled while siblings still run; its payload cannot be collected yet. */
    | { readonly kind: "unassembled" }
    /** A null payload needs only a stored collection. */
    | { readonly kind: "assembled"; readonly payloadId: string | null };
}

/** State reconstructed from one branch. Damage never falls back to the last valid record. */
export type SavedRunConversation<R, S> =
  | { readonly state: "available"; readonly latest: R; readonly context: AgentRunContext }
  | {
      readonly state: "unavailable";
      readonly reason: string;
      readonly damaged: S;
      readonly lastValid?: R;
    };

/** What blocks a conversation from advancing. */
export type Activity = "busy" | "pending-collection" | "pending-storage";

/** Attach a reserved payload, acknowledge a current or superseded one, or withhold it. */
export type DeliveryDecision = "include" | "repeat" | "superseded" | "omit";

/** A startup conflict for the owner to describe in its own terms. */
export class RunConversationConflict<
  TBatch extends RunBatch<RunBatchHandle, unknown> = RunBatch<RunBatchHandle, unknown>,
> extends Error {
  readonly mode?: RunBatchMode;

  constructor(
    readonly conversationId: string,
    readonly reason: Activity | "starting" | "duplicate-target" | "changed-parent",
    readonly batch?: TBatch,
  ) {
    super(`Conversation "${conversationId}": ${reason}`);
    this.name = "RunConversationConflict";
    this.mode = batch?.mode;
  }
}

/** Branch-relative history, startup locks and delivery for one owner in one session. */
export interface RunConversations<R, S, TBatch> {
  /** Saved conversations joined with live activity. */
  inspect(branch: readonly SessionEntry[]): ReadonlyMap<
    string,
    {
      readonly saved?: SavedRunConversation<R, S>;
      readonly activity?: Activity;
      readonly mode?: RunBatchMode;
      readonly batch?: TBatch;
    }
  >;
  /** Reserve all targets until startup fails or the listed batch takes over. Do not await its result. */
  startReserved<T>(
    input: {
      readonly branch: readonly SessionEntry[];
      readonly targets: readonly {
        readonly conversationId: string;
        readonly parentCheckpointId: string | null;
      }[];
    },
    start: (assertCurrent: (branch: readonly SessionEntry[]) => void) => Promise<T>,
  ): Promise<T>;
  /** Decide each payload and reserve included ones for this call. */
  deliver(input: {
    readonly batch: TBatch;
    readonly callId: string;
    readonly branch: readonly SessionEntry[];
    readonly payloads: readonly {
      readonly payloadId: string;
      readonly conversationId: string;
      readonly parentCheckpointId: string | null;
    }[];
  }): ReadonlyMap<string, DeliveryDecision>;
  /** Every settled task of the batch is collected and its payload stored on this branch. */
  isCollected(batch: TBatch, branch: readonly SessionEntry[]): boolean;
  /** Wire to RunBatchOwnerOptions.reconcile. */
  reconcile(branch: readonly SessionEntry[], releaseUnstored: boolean, turnEnded?: boolean): void;
}
