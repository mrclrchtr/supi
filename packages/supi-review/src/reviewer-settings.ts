import {
  readStoredSupiConfigSection,
  removeSupiConfigKey,
  type SupiProjectTrust,
  supiProjectTrustOf,
  writeSupiConfig,
} from "@mrclrchtr/supi-core/config";
import { getSelectableModels } from "@mrclrchtr/supi-core/model-selection";
import type {
  ScopedFieldValue,
  SettingsAction,
  SettingsActionRequest,
  SettingsContext,
  SettingsModule,
  ValueSource,
} from "@mrclrchtr/supi-core/settings";
import { additionalRows, editAdditional } from "./additional-settings.ts";
import { packageProfiles } from "./package-profiles.ts";
import { discoverReviewProfiles } from "./profile-catalogue.ts";
import { record, SLOT_TIMEOUT } from "./reviewer-values.ts";
import { REVIEW_THINKING_LEVELS, resolveReviewThinkingLevel } from "./thinking.ts";

type Collection = "profileModels" | "additionalReviewers";

/** Read stored values even when untrusted, but only for the settings editor. */
function stored(section: string, { cwd, scope, ctx }: SettingsContext) {
  const global = readStoredSupiConfigSection(section, cwd, { scope: "global" }) ?? {};
  const project =
    scope === "project" ? (readStoredSupiConfigSection(section, cwd, { scope }) ?? {}) : {};
  const trust = supiProjectTrustOf(ctx, cwd);
  return {
    trust,
    scope,
    values: { ...global, ...project },
    source(key: Collection): ValueSource {
      return Object.hasOwn(project, key)
        ? "project"
        : Object.hasOwn(global, key)
          ? "global"
          : "default";
    },
  };
}

function profileEntry(value: unknown) {
  return typeof value === "string" ? { model: value } : record(value);
}

function editProfile(value: unknown, key: string, action: SettingsAction) {
  const match = /^profileModels\.([a-z][a-z0-9-]*)\.(model|thinkingLevel)$/.exec(key);
  if (!match?.[1] || !match[2]) throw new Error("Unknown profile setting.");
  const [, id, property] = match;
  const profiles = { ...record(value) };
  const entry = { ...profileEntry(profiles[id]) };
  if (action.kind === "unset" || action.value === "inherit") delete entry[property];
  else if (property === "thinkingLevel")
    entry.thinkingLevel = resolveReviewThinkingLevel(action.value);
  else if (action.value === "current" || /^\S+\/\S+$/.test(action.value))
    entry.model = action.value;
  else throw new Error("Choose current or a provider/model for this profile.");
  if (!Object.keys(entry).length) delete profiles[id];
  else profiles[id] = Object.keys(entry).length === 1 && entry.model ? entry.model : entry;
  return profiles;
}

function profileRows(
  id: string,
  data: ReturnType<typeof stored>,
  models: ReadonlySet<string>,
): ScopedFieldValue[] {
  const entry = profileEntry(record(data.values.profileModels)[id]);
  const model = String(entry.model ?? "inherit");
  const thinking = String(entry.thinkingLevel ?? "inherit");
  const subsection = `Profile models: ${id}`;
  const source = data.source("profileModels");
  return [
    {
      subsection,
      source,
      unsetLabel: false,
      field: {
        key: `profileModels.${id}.model`,
        kind: "modelPicker",
        label: "Model",
        includeDisabled: false,
        staticOptions: [
          { value: "inherit", label: "Inherit reviewer model" },
          { value: "current", label: "Current session model" },
        ],
      },
      displayValue:
        model === "inherit"
          ? `Inherit (${data.values.agentModel ?? "current"})`
          : model === "current" || models.has(model)
            ? model
            : `${model} (unavailable)`,
      editValue: model,
    },
    {
      subsection,
      source,
      unsetLabel: false,
      field: {
        key: `profileModels.${id}.thinkingLevel`,
        kind: "enum",
        label: "Thinking level",
        values: ["inherit", ...REVIEW_THINKING_LEVELS],
      },
      displayValue:
        thinking === "inherit"
          ? `Inherit (${data.values.reviewerThinkingLevel ?? "max"})`
          : thinking,
      editValue: thinking,
    },
  ];
}

/** Only the entire list/map inherits across scopes. Per-entry defaults never read a global entry. */
function collectionRows(
  key: Collection,
  rows: ScopedFieldValue[],
  data: ReturnType<typeof stored>,
): ScopedFieldValue[] {
  const source = data.source(key);
  const ignored = source === "project" && !data.trust.trusted;
  const profiles = key === "profileModels";
  const inherit = source === "project";
  const label = inherit
    ? profiles
      ? "Inherit global profile models"
      : "Inherit global list"
    : profiles
      ? "Reset profile models"
      : "Reset reviewer list";
  const reset: ScopedFieldValue = {
    field: {
      kind: "enum",
      key,
      label,
      values: [],
      description: inherit
        ? "Remove all project overrides in this section and use the global configuration."
        : "Remove all global overrides in this section. Project overrides are unchanged.",
    },
    source,
    subsection: profiles ? "Profile models" : "Additional reviewers",
    editValue: "",
    displayValue: inherit ? "Inherit…" : "Reset…",
    unsetLabel: label,
  };
  const index = profiles ? 0 : 1;
  if (source === data.scope) rows.splice(index, 0, reset);
  const clear = clearAction(key, data);
  if (clear) rows.splice(index, 0, clear);
  return rows.map((row) => ({
    ...row,
    unsetLabel:
      row.unsetLabel ??
      (row.field.kind === "number" ? `Use default (${SLOT_TIMEOUT.default} seconds)` : false),
    ignoredUntrusted: ignored,
    displayValue: ignored
      ? `${row.displayValue} (project, ignored: not trusted)`
      : row === reset || row.field.key.endsWith(".add") || row === clear
        ? row.displayValue
        : `${row.displayValue} (${row.source})`,
  }));
}

function clearAction(
  key: Collection,
  data: ReturnType<typeof stored>,
): ScopedFieldValue | undefined {
  const profiles = key === "profileModels";
  const collection = data.values[key];
  const populated = profiles
    ? Object.keys(record(collection)).length > 0
    : Array.isArray(collection) && collection.length > 0;
  if (data.scope === "project" && populated) {
    const clearLabel = profiles ? "Clear profile overrides" : "Clear reviewer list";
    // The action belongs to the project even when the displayed entries are inherited.
    return {
      field: {
        kind: "enum",
        key: `${key}.clear`,
        label: clearLabel,
        values: [],
        description: profiles
          ? "Use the primary defaults for all profiles in this project, ignoring global profile overrides."
          : "Use no additional reviewers in this project, ignoring the global list.",
      },
      source: "project",
      subsection: profiles ? "Profile models" : "Additional reviewers",
      editValue: "",
      displayValue: "Clear…",
      unsetLabel: clearLabel,
    };
  }
  return undefined;
}

function persistCollection(
  section: string,
  key: Collection,
  request: SettingsActionRequest,
  data: ReturnType<typeof stored>,
) {
  const { cwd, scope, fieldKey, action } = request;
  const location = { section, cwd, scope };
  if (fieldKey === `${key}.clear`) {
    if (scope !== "project" || action.kind !== "unset")
      throw new Error("Clear is a project-only action.");
    writeSupiConfig(location, { [key]: key === "profileModels" ? {} : [] });
  } else if (fieldKey === key) {
    if (action.kind !== "unset") throw new Error("Only reset is supported for a collection.");
    removeSupiConfigKey(location, key);
  } else {
    const edit = key === "additionalReviewers" ? editAdditional : editProfile;
    writeSupiConfig(location, { [key]: edit(data.values[key], fieldKey, action) });
  }
}

/** Keep one Review module so a fresh read can add or remove groups while the overlay is open. */
export function withReviewerSettings(
  fixed: SettingsModule,
  refresh: (cwd: string, trust: SupiProjectTrust) => void,
): SettingsModule {
  return {
    ...fixed,
    async read(request) {
      const { rows } = await fixed.read(request);
      const data = stored(fixed.id, request);
      const level = rows.find((row) => row.field.key === "additionalReviewerThinkingLevel");
      if (level) level.subsection = "Additional reviewers";
      const models = new Set(
        request.ctx ? getSelectableModels(request.ctx).map((model) => model.canonicalId) : [],
      );
      const slots = additionalRows(
        data.values.additionalReviewers,
        level?.editValue ?? "max",
        models,
        data.source("additionalReviewers"),
      );
      const profiles = await discoverReviewProfiles(request.cwd, data.trust);
      const ids = new Set([...packageProfiles, ...profiles].map((profile) => profile.id));
      return {
        rows: [
          ...rows,
          ...collectionRows("additionalReviewers", slots, data),
          ...collectionRows(
            "profileModels",
            Array.from(ids).flatMap((id) => profileRows(id, data, models)),
            data,
          ),
        ],
      };
    },
    async apply(request) {
      const { cwd, fieldKey } = request;
      const key = fieldKey.split(".")[0];
      if (key !== "additionalReviewers" && key !== "profileModels") return fixed.apply(request);
      const data = stored(fixed.id, request);
      persistCollection(fixed.id, key, request, data);
      refresh(cwd, data.trust);
      return {};
    },
  };
}
