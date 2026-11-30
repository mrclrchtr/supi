import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadSupiConfig } from "@mrclrchtr/supi-core/config";
import { defineConfigSettings, registerSettings } from "@mrclrchtr/supi-core/settings";
import { isThinkingLevel, PROFILE_THINKING_LEVELS } from "../profile-settings.ts";
import { isCanonicalModel } from "../profile-validation.ts";
import type { AgentThinkingLevel } from "../types.ts";

/** SuPi configuration section that holds the Plan Critique settings. */
const CONFIG_SECTION = "plan-critique";
/** Stored value that selects what the containing session currently uses. */
const CURRENT = "current";
/** Values accepted for the thinking level, in display order. */
const THINKING_VALUES: readonly string[] = [CURRENT, ...PROFILE_THINKING_LEVELS];

const MAX_SHOWN_VALUE_CHARS = 120;

/** Persisted Plan Critique settings. */
interface PlanCritiqueConfig extends Record<string, unknown> {
  /** `current` or a canonical `provider/model-id` reference. */
  model: string;
  /** `current` or a Pi thinking level. */
  thinking: string;
  /** Give the Plan Critic codemode scripting and auxiliary models. */
  codemode: boolean;
}

/** Defaults that work without configuration. */
const DEFAULTS: PlanCritiqueConfig = { model: CURRENT, thinking: CURRENT, codemode: true };

/** Validated settings of one Plan Critique. */
export interface PlanCritiqueSettings {
  /** Canonical `provider/model-id`; omitted uses the containing session's model. */
  readonly model?: string;
  /** Requested level, clamped to the model later; omitted uses the session's level. */
  readonly thinking?: AgentThinkingLevel;
  readonly codemode: boolean;
}

/**
 * Read and validate the Plan Critique settings; every Plan Critique reads them again.
 *
 * A stored value that is not supported is returned as `invalid`, a message for the user. It is
 * never replaced by a default: Pi's thinking clamp would turn an unknown level into the model's
 * lowest one, and the Plan Critic would run with a policy the user did not choose.
 */
export function loadPlanCritiqueSettings(
  cwd: string,
  homeDir?: string,
): PlanCritiqueSettings | { readonly invalid: string } {
  // Stored values can be hand-written; nothing about their types holds until checked.
  const raw: Record<string, unknown> = loadSupiConfig(CONFIG_SECTION, cwd, DEFAULTS, { homeDir });
  const model = trimmed(raw.model);
  if (typeof model !== "string" || !(model === CURRENT || isCanonicalModel(model))) {
    return invalid("model", raw.model, `Use "${CURRENT}" or provider/model-id.`);
  }
  const thinking = trimmed(raw.thinking);
  if (thinking !== CURRENT && !isThinkingLevel(thinking)) {
    return invalid("thinking", raw.thinking, `Use one of: ${THINKING_VALUES.join(", ")}.`);
  }
  if (typeof raw.codemode !== "boolean") {
    return invalid("codemode", raw.codemode, "Use true or false.");
  }
  return {
    ...(model === CURRENT ? {} : { model }),
    ...(thinking === CURRENT ? {} : { thinking }),
    codemode: raw.codemode,
  };
}

/**
 * Contribute the Plan Critique settings to `/supi-settings`, as a subsection of the Agent
 * section. The values apply to the next Plan Critique; nothing is refreshed after a change.
 */
export function registerPlanCritiqueSettings(pi: ExtensionAPI, homeDir?: string): void {
  registerSettings(pi, {
    ...defineConfigSettings({
      id: "agent-plan-critique",
      label: "Agent",
      section: CONFIG_SECTION,
      defaults: DEFAULTS,
      fields: [
        {
          kind: "modelPicker",
          key: "model",
          label: "Model",
          description: "Model the Plan Critic runs on; current uses the session's model.",
          includeDisabled: false,
          staticOptions: [{ value: CURRENT, label: "current session model" }],
        },
        {
          kind: "enum",
          key: "thinking",
          label: "Thinking level",
          description:
            "Pi reasoning level of the Plan Critic, clamped to its model; current uses the session's level.",
          values: [...THINKING_VALUES],
        },
        {
          kind: "boolean",
          key: "codemode",
          label: "Codemode",
          description:
            "Give the Plan Critic codemode scripting and auxiliary-model requests; may transmit repository content and incur provider costs.",
        },
      ],
      ...(homeDir ? { homeDir } : {}),
    }),
    subsection: "Plan Critique",
  });
}

function trimmed(value: unknown): unknown {
  return typeof value === "string" ? value.trim() : value;
}

function invalid(
  key: keyof PlanCritiqueSettings,
  value: unknown,
  expected: string,
): { readonly invalid: string } {
  // Stored values come from JSON; the cap keeps a pasted blob out of the notification.
  const shown = String(JSON.stringify(value)).slice(0, MAX_SHOWN_VALUE_CHARS);
  return { invalid: `Setting ${CONFIG_SECTION}.${key} is ${shown}. ${expected}` };
}
