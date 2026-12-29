import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  defineSupiConfigSection,
  findIgnoredSupiProjectSettings,
  formatIgnoredSupiProjectSettingsNote,
  loadSupiConfig,
  type SupiProjectTrust,
  supiProjectTrust,
} from "@mrclrchtr/supi-core/config";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";
import { CURRENT_SESSION_REVIEW_MODEL } from "./model.ts";
import { withReviewerSettings } from "./reviewer-settings.ts";
import {
  REVIEW_THINKING_LEVELS,
  REVIEWER_DEFAULT_THINKING_LEVEL,
  type ReviewThinkingLevel,
} from "./thinking.ts";
import { REVIEW_AUDIT_TOOL_NAME } from "./tool/review_audit/spec.ts";
import { REVIEW_FEEDBACK_TOOL_NAME } from "./tool/review_feedback/spec.ts";
import { REVIEW_RUN_TOOL_NAME } from "./tool/review_run/spec.ts";

/** Supported containing-Agent behaviors after a review returns findings. */
export const POST_REVIEW_POLICIES = ["ask", "verify", "verify-and-fix", "fix", "report"] as const;
/** Configured default behavior after a review returns findings. */
export type PostReviewPolicy = (typeof POST_REVIEW_POLICIES)[number];

/** Persisted review settings. */
export interface ReviewConfig extends Record<string, unknown> {
  /** Enable tools that start reviews and retrieve audits. */
  agentToolEnabled: boolean;
  /** Enable Pi codemode scripting and scoped auxiliary models for Reviewer investigation. */
  reviewerCodemodeEnabled: boolean;
  /** Enable Reviewer Web Access: session-provided Web tools during Reviewer investigation. */
  reviewerWebEnabled: boolean;
  /** Canonical reviewer model id, or `current` for the active session model. */
  agentModel: string;
  /** Per-profile overrides, validated on selection. Inline tasks use agentModel. */
  profileModels?: Readonly<Record<string, string | { model?: string; thinkingLevel?: string }>>;
  /** Independent default for additional reviewers; never inherited from primary reviews. */
  additionalReviewerThinkingLevel: string;
  /** Background second opinions. Validate the selected JSON slot only when requested. */
  additionalReviewers?: readonly {
    model: string;
    thinkingLevel?: string;
    timeoutSeconds?: number;
  }[];
  /** Configured Reviewer thinking level; validated when Reviewer Sessions start. */
  reviewerThinkingLevel: string;
  /** Explicit canonical fallback inspection and submission model id, or `disabled`. */
  recoveryModel: string;
  /** Record every reviewer's local replay and enable replay retrieval. */
  auditEnabled: boolean;
  /** Shell command run once before reviewers start. */
  bootstrapCommand: string;
  /** Default containing-Agent behavior after a review returns findings. */
  postReviewPolicy: PostReviewPolicy;
  /**
   * Measure Reviews locally and enable review_feedback. Unless directed otherwise, the agent launches
   * every available authorized slot for fresh committed changes. Providers can receive
   * private evidence without another prompt. Retries and repeated Reviews can add billed calls.
   * Local reviewer replay is a separate opt-in.
   */
  pilotEnabled: boolean;
  /** Show the Review Indicator in the footer. */
  footerIndicator: boolean;
}

/** Shared SuPi configuration section owned by this package. */
export const REVIEW_CONFIG_SECTION = "review";
/** Availability-safe defaults. */
export const REVIEW_DEFAULTS: ReviewConfig = {
  agentToolEnabled: true,
  reviewerCodemodeEnabled: false,
  reviewerWebEnabled: false,
  agentModel: CURRENT_SESSION_REVIEW_MODEL,
  profileModels: {},
  additionalReviewers: [],
  additionalReviewerThinkingLevel: REVIEWER_DEFAULT_THINKING_LEVEL,
  reviewerThinkingLevel: REVIEWER_DEFAULT_THINKING_LEVEL,
  recoveryModel: "disabled",
  auditEnabled: false,
  bootstrapCommand: "",
  postReviewPolicy: "ask",
  pilotEnabled: false,
  footerIndicator: true,
};

/**
 * Review keys whose project values apply without project trust: they neither run commands,
 * share repository evidence, add provider cost, nor change what the containing Agent does.
 * An untrusted project may also turn the review tools off (`agentToolEnabled: false`).
 */
export const REVIEW_TRUST_EXEMPT_KEYS = ["auditEnabled", "footerIndicator"] as const;

/** The `review` section with its trust policy. */
export const REVIEW_CONFIG = defineSupiConfigSection({
  section: REVIEW_CONFIG_SECTION,
  defaults: REVIEW_DEFAULTS,
  trustExemptKeys: REVIEW_TRUST_EXEMPT_KEYS,
  disableOnlyKeys: ["agentToolEnabled"],
});

/** Review settings that control tool availability and display. */
export type ReviewAvailabilityConfig = Pick<
  ReviewConfig,
  "agentToolEnabled" | "auditEnabled" | "pilotEnabled" | "footerIndicator"
>;

/** Options for {@link loadReviewConfig}. */
export interface ReviewConfigLoadOptions {
  /** Trust of the project; without it only {@link REVIEW_TRUST_EXEMPT_KEYS} apply. */
  trust: SupiProjectTrust;
}

/** Load merged and normalized review configuration. */
export function loadReviewConfig(cwd: string, options: ReviewConfigLoadOptions): ReviewConfig {
  const raw = loadSupiConfig(REVIEW_CONFIG, cwd, options.trust);
  const readModel = (value: unknown, fallback: string) =>
    typeof value === "string" && value.trim() ? value.trim() : fallback;
  const readThinkingLevel = (value: unknown, fallback: ReviewThinkingLevel) =>
    value === undefined ? fallback : typeof value === "string" ? value.trim() : String(value);
  const readBoolean = (value: unknown, fallback: boolean) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") return value.trim().toLowerCase() === "true";
    return fallback;
  };
  const readCommand = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const readPostReviewPolicy = (value: unknown) =>
    POST_REVIEW_POLICIES.find((policy) => policy === value) ?? REVIEW_DEFAULTS.postReviewPolicy;
  return {
    agentToolEnabled: readBoolean(raw.agentToolEnabled, REVIEW_DEFAULTS.agentToolEnabled),
    reviewerCodemodeEnabled: readBoolean(
      raw.reviewerCodemodeEnabled,
      REVIEW_DEFAULTS.reviewerCodemodeEnabled,
    ),
    reviewerWebEnabled: readBoolean(raw.reviewerWebEnabled, REVIEW_DEFAULTS.reviewerWebEnabled),
    agentModel: readModel(raw.agentModel, REVIEW_DEFAULTS.agentModel),
    profileModels: raw.profileModels,
    additionalReviewers: raw.additionalReviewers,
    additionalReviewerThinkingLevel: readThinkingLevel(
      raw.additionalReviewerThinkingLevel,
      REVIEWER_DEFAULT_THINKING_LEVEL,
    ),
    reviewerThinkingLevel: readThinkingLevel(
      raw.reviewerThinkingLevel,
      REVIEW_DEFAULTS.reviewerThinkingLevel as ReviewThinkingLevel,
    ),
    recoveryModel: readModel(raw.recoveryModel, REVIEW_DEFAULTS.recoveryModel),
    auditEnabled: readBoolean(raw.auditEnabled, REVIEW_DEFAULTS.auditEnabled),
    bootstrapCommand: readCommand(raw.bootstrapCommand),
    postReviewPolicy: readPostReviewPolicy(raw.postReviewPolicy),
    pilotEnabled: readBoolean(raw.pilotEnabled, REVIEW_DEFAULTS.pilotEnabled),
    footerIndicator: readBoolean(raw.footerIndicator, REVIEW_DEFAULTS.footerIndicator),
  };
}

/** Load the review settings that control tool availability and display. */
export function loadReviewAvailabilityConfig(
  cwd: string,
  trust: SupiProjectTrust,
): ReviewAvailabilityConfig {
  const { agentToolEnabled, auditEnabled, pilotEnabled, footerIndicator } = loadReviewConfig(cwd, {
    trust,
  });
  return { agentToolEnabled, auditEnabled, pilotEnabled, footerIndicator };
}

/** Effective review configuration of one session context. */
export interface ResolvedReviewConfig {
  config: ReviewConfig;
  /** Project keys that do not apply because the project is not trusted. */
  ignoredProjectKeys: readonly string[];
}

/**
 * Load review configuration for a session context. Project values outside
 * {@link REVIEW_TRUST_EXEMPT_KEYS} apply only when `isSupiProjectConfigTrusted()` accepts the
 * project; the shared session notice of supi-core reports the ignored ones.
 */
export function resolveReviewConfig(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
): ResolvedReviewConfig {
  const trust = supiProjectTrust(ctx);
  const prefix = `${REVIEW_CONFIG_SECTION}.`;
  const ignoredProjectKeys = findIgnoredSupiProjectSettings(ctx, {
    sections: [REVIEW_CONFIG_SECTION],
  }).map((setting) => setting.slice(prefix.length));
  return { config: loadReviewConfig(ctx.cwd, { trust }), ignoredProjectKeys };
}

/** Explain project review settings that an untrusted project sets but that do not apply. */
export function formatIgnoredReviewSettingsNote(keys: readonly string[]): string {
  return formatIgnoredSupiProjectSettingsNote(keys.map((key) => `${REVIEW_CONFIG_SECTION}.${key}`));
}

/** Apply configured Review tool availability to the current Pi session; returns the config used. */
export function syncReviewAgentTools(
  pi: ExtensionAPI,
  cwd: string,
  trust: SupiProjectTrust,
): ReviewAvailabilityConfig {
  const config = loadReviewAvailabilityConfig(cwd, trust);
  const setting = (key: string) => ({
    owner: "supi-review",
    setting: { section: REVIEW_CONFIG_SECTION, key, cwd, trust },
  });
  setToolsActive(pi, [REVIEW_RUN_TOOL_NAME], config.agentToolEnabled, setting("agentToolEnabled"));
  // review_audit needs both settings; with agentToolEnabled off, that one alone decides.
  setToolsActive(
    pi,
    [REVIEW_AUDIT_TOOL_NAME],
    config.agentToolEnabled && config.auditEnabled,
    config.agentToolEnabled
      ? [setting("agentToolEnabled"), setting("auditEnabled")]
      : setting("agentToolEnabled"),
  );
  // review_feedback follows Agent tools and the local pilot setting.
  setToolsActive(
    pi,
    [REVIEW_FEEDBACK_TOOL_NAME],
    config.agentToolEnabled && config.pilotEnabled,
    config.agentToolEnabled
      ? [setting("agentToolEnabled"), setting("pilotEnabled")]
      : setting("agentToolEnabled"),
  );
  return config;
}

/**
 * Contribute the Review page to `/supi-settings`. `afterSync` receives the
 * config and session cwd each time a persisted change re-applies Review tool availability.
 */
export function registerReviewSettings(
  pi: ExtensionAPI,
  afterSync?: (config: ReviewAvailabilityConfig, cwd: string, trust: SupiProjectTrust) => void,
): void {
  const currentOption = {
    value: CURRENT_SESSION_REVIEW_MODEL,
    label: "current session model",
  };
  const refresh = (cwd: string, trust: SupiProjectTrust) => {
    const config = syncReviewAgentTools(pi, cwd, trust);
    afterSync?.(config, cwd, trust);
  };
  const fixed = defineConfigSettings({
    id: REVIEW_CONFIG_SECTION,
    label: "Review",
    section: REVIEW_CONFIG_SECTION,
    defaults: REVIEW_DEFAULTS,
    fields: [
      {
        kind: "boolean",
        key: "agentToolEnabled",
        label: "Agent tools",
        description:
          "Enable review start and audit tools for agents, and the agent_result and agent_cancel tools that collect Background Reviews.",
      },
      {
        kind: "boolean",
        key: "reviewerCodemodeEnabled",
        label: "Reviewer codemode",
        description:
          "Enable codemode scripting and auxiliary-model requests during Reviewer investigation; may transmit repository evidence and incur provider costs.",
      },
      {
        kind: "boolean",
        key: "reviewerWebEnabled",
        label: "Reviewer web access",
        description:
          "Give Reviewers the Web tools this session provides (supi-web) during investigation; queries and URLs reach external services.",
      },
      {
        kind: "modelPicker",
        key: "agentModel",
        label: "Reviewer model",
        description: "Default reviewer for tasks without a profile model override.",
        includeDisabled: false,
        staticOptions: [currentOption],
      },
      {
        kind: "enum",
        key: "reviewerThinkingLevel",
        label: "Reviewer thinking level",
        description:
          "Default thinking level for primary tasks without a profile override. Additional reviewers have a separate default.",
        values: [...REVIEW_THINKING_LEVELS],
      },
      {
        kind: "modelPicker",
        key: "recoveryModel",
        label: "Recovery model",
        description:
          "Retries an early primary failure with inspection tools or submits from retained evidence, including guarded second opinions.",
        includeDisabled: true,
      },
      {
        kind: "string",
        key: "bootstrapCommand",
        label: "Bootstrap command",
        description:
          "Run once in the frozen Review Workspace before reviewers start. Empty lets reviewers bootstrap when needed.",
      },
      {
        kind: "enum",
        key: "postReviewPolicy",
        label: "After review",
        description: "Default Agent behavior when a completed review returns findings.",
        values: [...POST_REVIEW_POLICIES],
      },
      {
        kind: "boolean",
        key: "pilotEnabled",
        label: "Review pilot",
        description:
          "Measure Reviews locally and enable review_feedback (needs Agent tools). Unless you direct otherwise, the agent launches every available authorized slot for fresh committed changes. Providers can receive private evidence without another prompt. Retries and repeated Reviews can add billed calls. Local replay is separate.",
      },
      {
        kind: "boolean" as const,
        key: "auditEnabled",
        label: "Local reviewer replay",
        description: "Record every reviewer's raw messages and tool output for seven days.",
      },
      {
        kind: "boolean",
        key: "footerIndicator",
        label: "Footer indicator",
        description:
          "Show running Reviews, Background Reviews awaiting collection, and the Task Verdict counts of the latest Review in the footer.",
      },
      {
        kind: "enum",
        key: "additionalReviewerThinkingLevel",
        label: "Default thinking level",
        description: "Default for additional reviewers only, limited by each model's capabilities.",
        values: [...REVIEW_THINKING_LEVELS],
      },
    ],
    afterPersist: ({ cwd, trust }) => refresh(cwd, trust),
  });
  registerSettings(pi, withReviewerSettings(fixed, refresh));
}
