import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  setToolsActive,
  type ToolActivationCause,
  type ToolActivationSetting,
} from "@mrclrchtr/supi-core/session";
import { AGENT_CANCEL_TOOL_NAME, AGENT_RESULT_TOOL_NAME } from "../tool/names.ts";

const COLLECTION_TOOL_NAMES = [AGENT_RESULT_TOOL_NAME, AGENT_CANCEL_TOOL_NAME];

/** One owner's demand for the collection tools; an unstated demand counts as needing them. */
interface CollectionToolDemand {
  readonly options: { readonly source: string; readonly collection?: unknown };
  readonly collectionToolsDemand?: {
    readonly active: boolean;
    readonly setting?: ToolActivationSetting;
  };
}

function demandCause(owner: CollectionToolDemand): ToolActivationCause {
  const setting = owner.collectionToolsDemand?.setting;
  return { owner: owner.options.source, ...(setting ? { setting } : {}) };
}

/**
 * Activate `agent_result` and `agent_cancel` while any collection owner needs them. Nothing
 * changes until an owner states a demand, so owners that never call `setCollectionToolsActive`
 * keep Pi's registration default.
 */
export function syncCollectionTools(
  pi: Pick<ExtensionAPI, "getActiveTools" | "setActiveTools">,
  owners: Iterable<CollectionToolDemand>,
): void {
  const collecting = [...owners].filter((owner) => owner.options.collection);
  if (collecting.every((owner) => owner.collectionToolsDemand === undefined)) return;
  const demanding = collecting.filter((owner) => owner.collectionToolsDemand?.active !== false);
  const active = demanding.length > 0;
  // Active: every owner that needs the tools; inactive: every owner that turned them off.
  setToolsActive(
    pi,
    COLLECTION_TOOL_NAMES,
    active,
    (active ? demanding : collecting).map(demandCause),
  );
}
