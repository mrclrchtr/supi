import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  type SupiProjectTrust,
  supiProjectTrustFor,
  UNTRUSTED_SUPI_PROJECT,
} from "@mrclrchtr/supi-core/config";
import { createFooterStatus, type FooterStatus } from "@mrclrchtr/supi-core/footer-registry";
import { setToolsActive, type ToolActivationCause } from "@mrclrchtr/supi-core/session";
import { BRAILLE_SPINNER_FRAMES } from "@mrclrchtr/supi-core/spinner-frames";
import type {
  ConsultingAgentAdapter,
  ConsultingAgentAvailability,
  ConsultingAvailability,
} from "./agents/types.ts";
import { CONSULTING_CONFIG_SECTION, loadConsultingConfig } from "./config.ts";
import { ConversationHandleStore } from "./conversation/handles.ts";
import { CONSULTING_FOOTER_KEY, CONSULTING_READY_ICON } from "./footer-constants.ts";
import { checkLegacyAntigravityConfig, checkLegacyDirectoriesConfig } from "./legacy-config.ts";
import { registerConsultingRunTool } from "./tool/consulting_run/register.ts";
import { CONSULTING_RUN_TOOL_NAME } from "./tool/consulting_run/spec.ts";

type FooterState = "idle" | "checking" | "ready";

/** Context needed to report availability and update the footer. */
export type ConsultingRefreshContext = {
  ui: Pick<ExtensionContext["ui"], "notify" | "setStatus">;
  /** Run mode; the checking spinner animates only in `"tui"`, elsewhere it shows one static frame. */
  mode?: ExtensionContext["mode"];
  isProjectTrusted?: ExtensionContext["isProjectTrusted"];
};

/** Session runtime for immutable availability and Conversation Handle state. */
export class ConsultingRuntime {
  readonly handles = new ConversationHandleStore();
  readonly adapter: ConsultingAgentAdapter;
  #pi: ExtensionAPI;
  #homeDir: string | undefined;
  #availability: ConsultingAgentAvailability | undefined;
  #refreshGeneration = 0;
  #refreshAbort: AbortController | undefined;
  #footerState: FooterState = "idle";
  /** Footer entry before the model name, with the same-key Pi status fallback. */
  readonly #footer: FooterStatus;
  #toolRegistered = false;
  #legacyConfigWarning: string | undefined;

  constructor(options: { pi: ExtensionAPI; adapter: ConsultingAgentAdapter; homeDir?: string }) {
    this.#pi = options.pi;
    this.adapter = options.adapter;
    this.#homeDir = options.homeDir;
    this.#footer = createFooterStatus({
      pi: options.pi,
      key: CONSULTING_FOOTER_KEY,
      placement: "model-start",
      priority: 110,
      render: (frame) => this.#footerIcon(frame) ?? "",
    });
  }

  /** The immutable discovery result, if session discovery has completed. */
  get availability(): ConsultingAgentAvailability | undefined {
    return this.#availability;
  }

  /** Whether the discovered Consultation tool is ready for use. */
  get isReady(): boolean {
    return this.#footerState === "ready";
  }

  /** Rebuild handles from the current Pi branch. */
  rebuildHandles(branch: readonly unknown[]): void {
    this.handles.rebuild(branch);
  }

  /** Start availability discovery without making Pi session startup wait. */
  startRefresh(cwd: string, context?: ConsultingRefreshContext): Promise<void> {
    return this.refresh(cwd, context).catch((error) => {
      try {
        // biome-ignore lint/suspicious/noConsole: unexpected failures must stay visible.
        console.warn(`[supi-consulting] Availability check failed: ${formatRefreshError(error)}`);
        context?.ui.notify("Consulting availability check failed. Reload Pi to retry.", "warning");
      } catch {
        // Pi may be shutting down while the refresh completes.
      }
    });
  }

  /** Discover or reuse availability and synchronize the active tool. */
  async refresh(cwd: string, context?: ConsultingRefreshContext): Promise<void> {
    const generation = ++this.#refreshGeneration;
    this.#refreshAbort?.abort();
    const abortController = new AbortController();
    this.#refreshAbort = abortController;
    if (context) this.#footer.bind(context);
    this.#setFooterState("idle");
    const trust = context?.isProjectTrusted
      ? supiProjectTrustFor(cwd, context.isProjectTrusted(), { homeDir: this.#homeDir })
      : UNTRUSTED_SUPI_PROJECT;
    this.#warnAboutLegacyConfig(cwd, trust, context);
    const config = loadConsultingConfig(cwd, trust, this.#homeDir);
    const cause: ToolActivationCause = {
      owner: "supi-consulting",
      setting: {
        section: CONSULTING_CONFIG_SECTION,
        key: "agentToolEnabled",
        cwd,
        homeDir: this.#homeDir,
        trust,
      },
    };
    if (!config.agentToolEnabled) {
      this.#deactivateTool(cause);
      return;
    }
    this.#setFooterState("checking");

    let availability: ConsultingAvailability =
      this.#availability ??
      (await this.adapter.discover({ signal: abortController.signal }).catch(() => ({
        status: "unavailable",
        reason: "discovery",
        warning:
          "Consulting Agent availability discovery failed. Check the installation, then reload Pi.",
      })));
    if (generation !== this.#refreshGeneration || abortController.signal.aborted) return;
    if (availability.status === "available") {
      try {
        availability = freezeAvailability(availability, this.adapter.identity);
        this.#availability = availability;
        this.#activateTool(availability, cause);
      } catch (error) {
        this.#setFooterState("idle");
        throw error;
      }
      this.#setFooterState("ready");
      return;
    }
    this.#setFooterState("idle");
    this.#deactivateTool(cause);
    notifyRefreshWarning(context, availability.warning);
  }

  /** Stop in-flight discovery and clear session-local state. */
  async shutdown(): Promise<void> {
    this.#refreshGeneration += 1;
    this.#refreshAbort?.abort();
    this.#refreshAbort = undefined;
    this.#footerState = "idle";
    this.#footer.dispose();
    this.#deactivateTool();
    this.#legacyConfigWarning = undefined;
    this.handles.clear();
    await Promise.resolve();
  }

  /** Warn once per distinct finding set; refreshes with unchanged configuration stay quiet. */
  #warnAboutLegacyConfig(
    cwd: string,
    trust: SupiProjectTrust,
    context: ConsultingRefreshContext | undefined,
  ): void {
    // Without a UI, keep the warning pending for the next refresh that can show it.
    if (!context) return;
    let warning: string | undefined;
    try {
      const options = { cwd, homeDir: this.#homeDir, trust };
      const warnings = [
        checkLegacyAntigravityConfig(options),
        checkLegacyDirectoriesConfig(options),
      ];
      warning = warnings.filter(Boolean).join("\n") || undefined;
    } catch {
      // Legacy detection is advisory and must not block availability discovery.
      return;
    }
    if (warning === this.#legacyConfigWarning) return;
    this.#legacyConfigWarning = warning;
    if (warning) notifyRefreshWarning(context, warning);
  }

  #activateTool(availability: ConsultingAgentAvailability, cause: ToolActivationCause): void {
    if (!this.#toolRegistered) {
      registerConsultingRunTool({
        pi: this.#pi,
        adapter: this.adapter,
        availability,
        handles: this.handles,
        homeDir: this.#homeDir,
      });
      this.#toolRegistered = true;
    }
    setToolsActive(this.#pi, [CONSULTING_RUN_TOOL_NAME], true, cause);
  }

  #deactivateTool(cause?: ToolActivationCause): void {
    setToolsActive(this.#pi, [CONSULTING_RUN_TOOL_NAME], false, cause);
  }

  /** The checking spinner, or its first frame outside the TUI, or the settled ready icon. */
  #footerIcon(frame: string | undefined): string | undefined {
    if (this.#footerState === "checking") return frame ?? BRAILLE_SPINNER_FRAMES[0];
    return this.#footerState === "ready" ? CONSULTING_READY_ICON : undefined;
  }

  #setFooterState(state: FooterState): void {
    this.#footerState = state;
    this.#footer.setAnimating(state === "checking");
  }
}

function freezeAvailability(
  availability: ConsultingAgentAvailability,
  expectedAgent: string,
): ConsultingAgentAvailability {
  if (
    availability.agent !== expectedAgent ||
    !availability.agentVersion ||
    availability.catalogue.length === 0 ||
    availability.catalogue.some((model) => typeof model !== "string" || model.length === 0)
  ) {
    throw new Error("Consulting Agent returned an invalid availability snapshot.");
  }
  return Object.freeze({
    ...availability,
    catalogue: Object.freeze([...availability.catalogue]),
  });
}

function formatRefreshError(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof error.message === "string"
        ? error.message
        : String(error);
  return message.replace(/\s+/g, " ").trim().slice(0, 200) || "unknown error";
}

function notifyRefreshWarning(
  context: ConsultingRefreshContext | undefined,
  message: string,
): void {
  try {
    context?.ui.notify(message, "warning");
  } catch {
    // Pi may be shutting down while the refresh reports its result.
  }
}
