import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { AGENT_RUNS_WORKING_EVENT, type AgentRunsWorkingEvent } from "@mrclrchtr/supi-core/session";
import type { BackgroundRunBatches } from "../background/controller.ts";
import type { AgentsProfilePages } from "../ui/agents-overlay-data.ts";
import { AgentRunRegistry } from "./agent-run-registry.ts";

interface SharedProcessState {
  readonly runtimes: Map<string, SharedRuntimeState>;
}

/**
 * Session-local state shared by every bundled runtime copy in one Pi runtime. Copies discover it
 * through the Pi event bus, so the shape must stay compatible across runtime versions.
 *
 * It is the once-per-runtime registration record for every shared surface (`/agents`, the
 * collection tools, `/supi-agent-cleanup`), not only the viewer. The `agents-viewer` names of its
 * process key and discovery channels are historical and stay unchanged so that older bundled
 * copies keep finding it.
 */
export interface SharedRuntimeState {
  readonly id: string;
  readonly registry: AgentRunRegistry;
  commandRegistered: boolean;
  removeDiscoveryListener?: () => void;
  profilePages?: { readonly owner: object; readonly provider: AgentsProfilePages };
  /** Background Run Batches of the current session; created when the first owner registers. */
  background?: BackgroundRunBatches;
  /** Whether an owner already registered `agent_result` and `agent_cancel` for this Pi runtime. */
  collectionToolsRegistered?: boolean;
  /** Whether an owner already registered `/supi-agent-cleanup` for this Pi runtime. */
  cleanupCommandRegistered?: boolean;
}

const sharedStateKey = Symbol.for("@mrclrchtr/supi-agent-runtime/agents-viewer");
const discoverChannel = "supi:agent-runtime:agents-viewer:discover";
const responseChannel = "supi:agent-runtime:agents-viewer:response";

function sharedProcessState(): SharedProcessState {
  const global = globalThis as unknown as Record<symbol, unknown>;
  const existing = global[sharedStateKey] as SharedProcessState | undefined;
  if (existing) return existing;
  const created: SharedProcessState = { runtimes: new Map() };
  global[sharedStateKey] = created;
  return created;
}

/** Find or create the shared state for the Pi runtime that owns this extension API. */
export function runtimeState(pi: ExtensionAPI): SharedRuntimeState {
  const processState = sharedProcessState();
  const discovered = findRuntimeState(pi);
  if (discovered) return discovered;

  const state: SharedRuntimeState = {
    id: randomUUID(),
    registry: new AgentRunRegistry(),
    commandRegistered: false,
  };
  state.registry.usageRecorder = (taskId) =>
    typeof pi.appendUsage === "function"
      ? (record) => pi.appendUsage({ ...record, note: taskId })
      : undefined;
  processState.runtimes.set(state.id, state);
  const removeActivitySignal = signalWorkingRuns(pi, state.registry);
  state.removeDiscoveryListener = pi.events.on(discoverChannel, (data) => {
    if (!isRequest(data)) return;
    pi.events.emit(responseChannel, { requestId: data.requestId, runtimeId: state.id });
  });
  pi.on("session_start", () => state.registry.openSession());
  pi.on("session_shutdown", async () => {
    state.profilePages = undefined;
    // Stop owned batches before the registry releases their runs; closing twice is harmless.
    await state.background?.close();
    state.background = undefined;
    await state.registry.clear();
    removeActivitySignal();
    state.removeDiscoveryListener?.();
    state.removeDiscoveryListener = undefined;
    processState.runtimes.delete(state.id);
  });
  return state;
}

/** Statuses of a run that still works on its task; `retrospecting` follows a ready result. */
const WORKING_STATUSES: ReadonlySet<string> = new Set(["starting", "running"]);

/**
 * Announce changes of the working Agent Run count as `AGENT_RUNS_WORKING_EVENT`. Only the copy
 * that creates the shared state emits, so every runtime copy is counted once.
 */
function signalWorkingRuns(pi: ExtensionAPI, registry: AgentRunRegistry): () => void {
  let reported = 0;
  return registry.subscribe((snapshot) => {
    const working = snapshot.runs.filter((run) => WORKING_STATUSES.has(run.status)).length;
    if (working === reported) return;
    reported = working;
    const payload: AgentRunsWorkingEvent = { source: "supi-agent-runtime", working };
    pi.events.emit(AGENT_RUNS_WORKING_EVENT, payload);
  });
}

function isRequest(data: unknown): data is { requestId: string } {
  return (
    typeof data === "object" &&
    data !== null &&
    "requestId" in data &&
    typeof data.requestId === "string"
  );
}

function isResponse(data: unknown): data is { requestId: string; runtimeId: string } {
  return isRequest(data) && "runtimeId" in data && typeof data.runtimeId === "string";
}

/** Find the shared state of this Pi runtime without creating one. */
export function findRuntimeState(pi: ExtensionAPI): SharedRuntimeState | undefined {
  const processState = sharedProcessState();
  const requestId = randomUUID();
  let discoveredId: string | undefined;
  const removeResponseListener = pi.events.on(responseChannel, (data) => {
    if (!isResponse(data) || data.requestId !== requestId) return;
    discoveredId = data.runtimeId;
  });
  pi.events.emit(discoverChannel, { requestId });
  removeResponseListener();
  return discoveredId ? processState.runtimes.get(discoveredId) : undefined;
}
