import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  isSupiProjectConfigTrusted,
  loadSupiConfig,
  loadSupiConfigSectionForScope,
} from "@mrclrchtr/supi-core/config";
import { setToolsActive } from "@mrclrchtr/supi-core/session";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";
import { CURRENT_SESSION_REVIEW_MODEL } from "./model.ts";
import {
  PLANNER_DEFAULT_THINKING_LEVEL,
  REVIEW_THINKING_LEVELS,
  REVIEWER_DEFAULT_THINKING_LEVEL,
  type ReviewThinkingLevel,
} from "./thinking.ts";
import { REVIEW_AUDIT_TOOL_NAME } from "./tool/review_audit/spec.ts";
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
  /** Canonical Planner model id, or `current` for the active session model. */
  plannerModel: string;
  /** Configured Reviewer thinking level; validated when Reviewer Sessions start. */
  reviewerThinkingLevel: string;
  /** Configured Planner thinking level; validated when Planner Drafts start. */
  plannerThinkingLevel: string;
  /** Explicit canonical Submission Recovery model id, or `disabled`. */
  recoveryModel: string;
  /** Record every reviewer's local replay and enable replay retrieval. */
  auditEnabled: boolean;
  /** Shell command run once before reviewers start. */
  bootstrapCommand: string;
  /** Default containing-Agent behavior after a review returns findings. */
  postReviewPolicy: PostReviewPolicy;
  /** Show the Review Indicator in the footer. */
  footerIndicator: boolean;
}

/** Shared SuPi configuration section owned by this package. */
export const REVIEW_CONFIG_SECTION = "review";
/** Availability-safe defaults; users can configure a separate lightweight Planner model. */
export const REVIEW_DEFAULTS: ReviewConfig = {
  agentToolEnabled: true,
  reviewerCodemodeEnabled: false,
  reviewerWebEnabled: false,
  agentModel: CURRENT_SESSION_REVIEW_MODEL,
  plannerModel: CURRENT_SESSION_REVIEW_MODEL,
  reviewerThinkingLevel: REVIEWER_DEFAULT_THINKING_LEVEL,
  plannerThinkingLevel: PLANNER_DEFAULT_THINKING_LEVEL,
  recoveryModel: "disabled",
  auditEnabled: false,
  bootstrapCommand: "",
  postReviewPolicy: "ask",
  footerIndicator: true,
};

/**
 * Review keys whose project values apply without project trust: they neither run commands,
 * share repository evidence, add provider cost, nor change what the containing Agent does.
 */
export const REVIEW_TRUST_EXEMPT_KEYS = [
  "agentToolEnabled",
  "auditEnabled",
  "footerIndicator",
] as const;

/** Review settings that apply the same in trusted and untrusted projects. */
export type TrustExemptReviewConfig = Pick<ReviewConfig, (typeof REVIEW_TRUST_EXEMPT_KEYS)[number]>;

/** Options for {@link loadReviewConfig}. */
export interface ReviewConfigLoadOptions {
  /**
   * Whether all project values apply; otherwise only {@link REVIEW_TRUST_EXEMPT_KEYS} do.
   * Resolve it with `isSupiProjectConfigTrusted()`, or use {@link resolveReviewConfig}.
   */
  projectTrusted: boolean;
  homeDir?: string;
}

/** Load merged and normalized review configuration. */
export function loadReviewConfig(cwd: string, options: ReviewConfigLoadOptions): ReviewConfig {
  const raw = loadSupiConfig(REVIEW_CONFIG_SECTION, cwd, REVIEW_DEFAULTS, {
    homeDir: options.homeDir,
    projectTrusted: options.projectTrusted,
    trustExemptProjectKeys: REVIEW_TRUST_EXEMPT_KEYS,
  });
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
    plannerModel: readModel(raw.plannerModel, REVIEW_DEFAULTS.plannerModel),
    reviewerThinkingLevel: readThinkingLevel(
      raw.reviewerThinkingLevel,
      REVIEW_DEFAULTS.reviewerThinkingLevel as ReviewThinkingLevel,
    ),
    plannerThinkingLevel: readThinkingLevel(
      raw.plannerThinkingLevel,
      REVIEW_DEFAULTS.plannerThinkingLevel as ReviewThinkingLevel,
    ),
    recoveryModel: readModel(raw.recoveryModel, REVIEW_DEFAULTS.recoveryModel),
    auditEnabled: readBoolean(raw.auditEnabled, REVIEW_DEFAULTS.auditEnabled),
    bootstrapCommand: readCommand(raw.bootstrapCommand),
    postReviewPolicy: readPostReviewPolicy(raw.postReviewPolicy),
    footerIndicator: readBoolean(raw.footerIndicator, REVIEW_DEFAULTS.footerIndicator),
  };
}

/** Load the review settings that do not depend on project trust. */
export function loadTrustExemptReviewConfig(
  cwd: string,
  homeDir?: string,
): TrustExemptReviewConfig {
  const { agentToolEnabled, auditEnabled, footerIndicator } = loadReviewConfig(cwd, {
    projectTrusted: false,
    homeDir,
  });
  return { agentToolEnabled, auditEnabled, footerIndicator };
}

/** Effective review configuration of one session context. */
export interface ResolvedReviewConfig {
  config: ReviewConfig;
  /** Project keys that do not apply because the project is not trusted. */
  ignoredProjectKeys: readonly string[];
}

type ReviewConfigContext = Pick<ExtensionContext, "cwd" | "isProjectTrusted" | "hasUI"> & {
  ui: Pick<ExtensionContext["ui"], "notify">;
  sessionManager: Pick<ExtensionContext["sessionManager"], "getSessionId">;
};

const sessionsNotifiedOfIgnoredSettings = new Set<string>();

/**
 * Load review configuration for a session context. Project values outside
 * {@link REVIEW_TRUST_EXEMPT_KEYS} apply only when `isSupiProjectConfigTrusted()` accepts
 * the project; the user is warned once per session about ignored ones.
 */
export function resolveReviewConfig(
  ctx: ReviewConfigContext,
  homeDir?: string,
): ResolvedReviewConfig {
  const project = loadSupiConfigSectionForScope(REVIEW_CONFIG_SECTION, ctx.cwd, {
    scope: "project",
  });
  const trustExemptKeys: readonly string[] = REVIEW_TRUST_EXEMPT_KEYS;
  const gatedKeys = Object.keys(project ?? {}).filter((key) => !trustExemptKeys.includes(key));
  const projectTrusted = gatedKeys.length === 0 || isSupiProjectConfigTrusted(ctx, { homeDir });
  const ignoredProjectKeys = projectTrusted ? [] : gatedKeys;
  if (ignoredProjectKeys.length > 0 && ctx.hasUI) {
    const sessionId = ctx.sessionManager.getSessionId();
    if (!sessionsNotifiedOfIgnoredSettings.has(sessionId)) {
      sessionsNotifiedOfIgnoredSettings.add(sessionId);
      ctx.ui.notify(formatIgnoredReviewSettingsNote(ignoredProjectKeys), "warning");
    }
  }
  return { config: loadReviewConfig(ctx.cwd, { projectTrusted, homeDir }), ignoredProjectKeys };
}

/** Explain project review settings that an untrusted project sets but that do not apply. */
export function formatIgnoredReviewSettingsNote(keys: readonly string[]): string {
  return `Project review settings ignored because this project is not trusted: ${keys.join(", ")}. Global settings apply instead. To apply them, save a trust decision with /trust in interactive Pi.`;
}

/** Apply configured Review tool availability to the current Pi session; returns the config used. */
export function syncReviewAgentTools(
  pi: ExtensionAPI,
  cwd: string,
  homeDir?: string,
): TrustExemptReviewConfig {
  const config = loadTrustExemptReviewConfig(cwd, homeDir);
  const setting = (key: string) => ({
    owner: "supi-review",
    setting: { section: REVIEW_CONFIG_SECTION, key, cwd, homeDir },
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
  return config;
}

/**
 * Contribute reviewer and Planner model pickers to `/supi-settings`. `afterSync` receives the
 * config and session cwd each time a persisted change re-applies Review tool availability.
 */
export function registerReviewSettings(
  pi: ExtensionAPI,
  homeDir?: string,
  afterSync?: (config: TrustExemptReviewConfig, cwd: string) => void,
): void {
  const currentOption = {
    value: CURRENT_SESSION_REVIEW_MODEL,
    label: "current session model",
  };
  registerSettings(
    pi,
    defineConfigSettings({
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
          description: "Model shared by all tasks in an agent-triggered review run.",
          includeDisabled: false,
          staticOptions: [currentOption],
        },
        {
          kind: "enum",
          key: "reviewerThinkingLevel",
          label: "Reviewer thinking level",
          description: "Pi reasoning level for Reviewer Sessions.",
          values: [...REVIEW_THINKING_LEVELS],
        },
        {
          kind: "modelPicker",
          key: "plannerModel",
          label: "Planner model",
          description: "Powers the optional Planner Draft in /supi-review.",
          includeDisabled: false,
          staticOptions: [currentOption],
        },
        {
          kind: "enum",
          key: "plannerThinkingLevel",
          label: "Planner thinking level",
          description: "Pi reasoning level for Planner Drafts.",
          values: [...REVIEW_THINKING_LEVELS],
        },
        {
          kind: "modelPicker",
          key: "recoveryModel",
          label: "Recovery model",
          description:
            "Optional explicit model for the final same-session Submission Recovery Turn.",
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
      ],
      afterPersist: ({ cwd }) => {
        const config = syncReviewAgentTools(pi, cwd, homeDir);
        afterSync?.(config, cwd);
      },
      ...(homeDir ? { homeDir } : {}),
    }),
  );
}
