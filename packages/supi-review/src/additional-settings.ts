import type { ScopedFieldValue, SettingsAction, ValueSource } from "@mrclrchtr/supi-core/settings";
import { SLOT_TIMEOUT, record as slotRecord, validSlotTimeout } from "./reviewer-values.ts";
import { REVIEW_THINKING_LEVELS, resolveReviewThinkingLevel } from "./thinking.ts";

type AdditionalRow = ScopedFieldValue & { subsection: string };
const addKey = "additionalReviewers.add";

function slotString(value: unknown) {
  return typeof value === "string" ? value.trim() : undefined;
}

function modelLabel(model: string, available: ReadonlySet<string>) {
  return model !== "disabled" && !available.has(model) ? `${model} (unavailable)` : model;
}

/** Render the list in place, retaining disabled slot numbers and out-of-scope model IDs. */
export function additionalRows(
  value: unknown,
  defaultLevel: string,
  available: ReadonlySet<string> = new Set(),
  source: ValueSource = "global",
): AdditionalRow[] {
  const rows: AdditionalRow[] = [];
  const slots: unknown[] = Array.isArray(value) ? value : [];
  for (const [index, raw] of slots.entries()) {
    const slot = slotRecord(raw);
    const prefix = `additionalReviewers.${index + 1}`;
    const subsection = `Additional reviewer ${index + 1}`;
    const model = slotString(slot.model) || "disabled";
    rows.push({
      subsection,
      field: {
        key: `${prefix}.model`,
        kind: "modelPicker",
        label: "Model",
      },
      source,
      displayValue: modelLabel(model, available),
      editValue: model,
    });
    if (model === "disabled") continue;
    const level =
      slot.thinkingLevel === undefined ? undefined : (slotString(slot.thinkingLevel) ?? "invalid");
    const timeout = String(slot.timeoutSeconds ?? SLOT_TIMEOUT.default);
    rows.push(
      {
        subsection,
        field: {
          key: `${prefix}.thinkingLevel`,
          kind: "enum",
          label: "Thinking level",
          values: ["inherit", ...REVIEW_THINKING_LEVELS],
        },
        source: level === undefined ? "default" : source,
        displayValue: level ?? `Inherit (${defaultLevel})`,
        editValue: level ?? "inherit",
      },
      {
        subsection,
        field: {
          key: `${prefix}.timeoutSeconds`,
          kind: "number",
          label: "Timeout (seconds)",
          description: `${SLOT_TIMEOUT.min} to ${SLOT_TIMEOUT.max} seconds. Default: ${SLOT_TIMEOUT.default}.`,
        },
        source: slot.timeoutSeconds === undefined ? "default" : source,
        displayValue: timeout,
        editValue: timeout,
      },
    );
  }
  rows.unshift({
    subsection: "Additional reviewers",
    field: { key: addKey, kind: "modelPicker", label: "Add reviewer", includeDisabled: false },
    source: "default",
    displayValue: "Choose model…",
    editValue: "",
  });
  return rows;
}

function selectedModel(value: string) {
  const model = value.trim();
  if (!/^\S+\/\S+$/.test(model))
    throw new Error("Choose a provider/model for the additional reviewer.");
  return model;
}

function editOverride(slot: Record<string, unknown>, key: string, action: SettingsAction) {
  if (!slot.model || slot.model === "disabled") throw new Error("Choose a reviewer model first.");
  if (action.kind === "unset" || (key === "thinkingLevel" && action.value === "inherit")) {
    delete slot[key];
  } else if (key === "thinkingLevel") {
    slot.thinkingLevel = resolveReviewThinkingLevel(action.value);
  } else {
    const seconds = Number(action.value);
    if (!/^\d+$/.test(action.value.trim()) || !validSlotTimeout(seconds)) {
      throw new Error(
        `Additional reviewer timeout must be an integer from ${SLOT_TIMEOUT.min} to ${SLOT_TIMEOUT.max} seconds.`,
      );
    }
    slot.timeoutSeconds = seconds;
  }
}

/** Apply one settings action without mutating the stored array or renumbering later slots. */
export function editAdditional(value: unknown, fieldKey: string, action: SettingsAction): unknown {
  const slots: unknown[] = Array.isArray(value) ? [...value] : [];
  if (fieldKey === addKey) {
    if (action.kind === "unset") return value;
    return [...slots, { model: selectedModel(action.value) }];
  }
  const match = /^additionalReviewers\.([1-9]\d*)\.(model|thinkingLevel|timeoutSeconds)$/.exec(
    fieldKey,
  );
  if (!match?.[2] || Number(match[1]) > slots.length)
    throw new Error("Unknown additional reviewer setting.");
  const index = Number(match[1]) - 1;
  const slot = { ...slotRecord(slots[index]) };
  if (match[2] !== "model") {
    editOverride(slot, match[2], action);
    slots[index] = slot;
  } else if (action.kind === "unset" || action.value === "disabled") {
    slots[index] = { model: "disabled" };
    while (slotRecord(slots.at(-1)).model === "disabled") slots.pop();
  } else {
    const model = selectedModel(action.value);
    slots[index] = slot.model === "disabled" ? { model } : { ...slot, model };
  }
  return slots;
}
