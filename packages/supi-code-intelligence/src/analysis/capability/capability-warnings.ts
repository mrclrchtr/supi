/**
 * Capability Warning evaluation for reduced semantic and structural analysis.
 *
 * Normalizes LSP startup state and Tree-sitter health into a structured report
 * consumed by the startup notice, /supi-ci-status,
 * and code_health.
 */

import { getDefaultWorkspaceRuntime } from "@mrclrchtr/supi-code-runtime/api";
import { supiProjectTrustFor } from "@mrclrchtr/supi-core/config";
import {
  type AutomaticLspPathPolicy,
  createDefaultAutomaticLspPathPolicy,
  getExplicitlyDisabledLanguages,
  loadConfig,
  scanMissingServers,
} from "@mrclrchtr/supi-lsp/api";

/** One actionable warning about reduced Code intelligence capability. */
export interface CapabilityWarning {
  type: "language-disabled" | "missing-server" | "structural-unavailable" | "configuration-error";
  message: string;
  language?: string;
  detail?: string;
}

/** Current Capability Warnings and their aggregate presence flag. */
export interface CapabilityWarningReport {
  hasWarnings: boolean;
  warnings: CapabilityWarning[];
}

/** Narrow launch-failure evidence accepted from a controller, before extension normalization. */
interface MissingServerEvidence {
  name: string;
  command: string;
  foundExtensions?: string[];
  failureMessage?: string;
}
type NormalizedMissingServerEvidence = MissingServerEvidence & { foundExtensions: string[] };

/** Minimal LSP-controller surface needed to discover missing servers. */
export interface CapabilityWarningMissingServerSource {
  getMissingServers(): MissingServerEvidence[];
  /** Explicit disablement captured with the active LSP configuration snapshot. */
  getExplicitlyDisabledLanguages?(): readonly string[];
  /** Configuration validation failure that prevented automatic startup. */
  getConfigurationError?(): string | null;
}

/** Current runtime/config facts needed to evaluate Capability Warnings. */
export interface CapabilityWarningInput {
  explicitlyDisabledLanguages: string[];
  missingServers: NormalizedMissingServerEvidence[];
  structuralState: { kind: string; reason?: string };
  /** Configuration could not be validated for automatic capability work. */
  configurationError?: string;
}

/** Evaluate current capability/configuration facts into a structured warning report. */
export function evaluateCapabilityWarnings(input: CapabilityWarningInput): CapabilityWarningReport {
  const warnings: CapabilityWarning[] = [];

  if (input.configurationError) {
    warnings.push({
      type: "configuration-error",
      message: `Code intelligence configuration failed: ${input.configurationError}`,
    });
  }

  for (const language of input.explicitlyDisabledLanguages) {
    warnings.push({
      type: "language-disabled",
      language,
      message: `Semantic capability reduced: "${language}" servers are disabled via lsp.servers.${language}.enabled: false`,
    });
  }

  for (const server of input.missingServers) {
    warnings.push({
      type: server.failureMessage ? "configuration-error" : "missing-server",
      language: server.name,
      message:
        server.failureMessage ??
        `Cannot start "${server.name}" server — "${server.command}" not found on PATH`,
      detail:
        server.foundExtensions.length > 0
          ? `Affected file types: ${server.foundExtensions.join(", ")}`
          : undefined,
    });
  }

  if (input.structuralState.kind === "unavailable") {
    warnings.push({
      type: "structural-unavailable",
      message: `Structural capability unavailable: ${input.structuralState.reason ?? "Tree-sitter initialization failed"}`,
    });
  }

  return { hasWarnings: warnings.length > 0, warnings };
}

/** Per-session state for warning grace-period timing and deduplication. */
export class CapabilityWarningState {
  private lastWarningsHash: string | null = null;
  private forceEmitted = false;
  private readonly startedAt = Date.now();

  /**
   * Return warnings that should be emitted now.
   *
   * Changed warning sets may emit again; identical sets are suppressed. Empty
   * reports do not consume emission state, and startup honors a grace period.
   */
  getPendingWarnings(
    report: CapabilityWarningReport,
    gracePeriodMs: number = 5_000,
  ): CapabilityWarning[] {
    if (Date.now() - this.startedAt < gracePeriodMs) return [];
    if (!report.hasWarnings || report.warnings.length === 0) return [];
    if (this.forceEmitted) return [];

    const nextHash = this.computeHash(report);
    if (nextHash === this.lastWarningsHash) return [];

    this.lastWarningsHash = nextHash;
    return report.warnings;
  }

  /** Whether any warning set has been emitted in this session. */
  get hasEmitted(): boolean {
    return this.lastWarningsHash !== null;
  }

  /** Force warnings to be considered emitted. Useful for tests. */
  markEmitted(): void {
    this.forceEmitted = true;
    this.lastWarningsHash = "emitted";
  }

  /** Reset warning emission state. */
  reset(): void {
    this.forceEmitted = false;
    this.lastWarningsHash = null;
  }

  private computeHash(report: CapabilityWarningReport): string {
    return report.warnings
      .map((warning) => `${warning.type}:${warning.language ?? ""}:${warning.message}`)
      .sort((left, right) => left.localeCompare(right))
      .join("|");
  }
}

/** Options for trust-aware capability configuration reads. */
export interface CapabilityWarningConfigOptions {
  /** Pi's trust decision for the project (`ctx.isProjectTrusted()`). */
  readonly projectTrusted?: boolean;
  readonly homeDir?: string;
  /** Reuse the active automatic policy instead of reading a new snapshot. */
  readonly automaticPathPolicy?: AutomaticLspPathPolicy;
}

/** Gather current runtime/config facts for Capability Warning evaluation. */
export function gatherCapabilityWarningInput(
  cwd: string,
  lspController: CapabilityWarningMissingServerSource | null,
  options: CapabilityWarningConfigOptions = {},
): CapabilityWarningInput {
  // Pi's trust gates the runtime; project SuPi config also needs a saved trust decision.
  const trust = supiProjectTrustFor(cwd, options.projectTrusted === true, {
    homeDir: options.homeDir,
  });
  const structuralState = getDefaultWorkspaceRuntime().getWorkspace(cwd).structural.state;
  let explicitlyDisabledLanguages: string[] = [];
  let missingServers: NormalizedMissingServerEvidence[] = [];
  let configurationError: string | undefined;

  try {
    if (lspController) {
      explicitlyDisabledLanguages = [...(lspController.getExplicitlyDisabledLanguages?.() ?? [])];
      missingServers = normalizeMissingServers(lspController.getMissingServers());
      configurationError = lspController.getConfigurationError?.() ?? undefined;
    } else {
      // Build and validate the policy before scanning. A failed policy must
      // not fall through to an unprotected workspace scan.
      const automaticPathPolicy =
        options.automaticPathPolicy ??
        createDefaultAutomaticLspPathPolicy(cwd, { trust, homeDir: options.homeDir });
      const config = loadConfig(cwd, { trust, homeDir: options.homeDir });
      explicitlyDisabledLanguages = getExplicitlyDisabledLanguages(cwd, {
        trust,
        homeDir: options.homeDir,
      });
      missingServers = scanMissingServers(config, cwd, undefined, automaticPathPolicy);
    }
  } catch (error: unknown) {
    configurationError = error instanceof Error ? error.message : String(error);
  }

  return {
    explicitlyDisabledLanguages,
    missingServers,
    structuralState,
    ...(configurationError ? { configurationError } : {}),
  };
}

function normalizeMissingServers(raw: MissingServerEvidence[]): NormalizedMissingServerEvidence[] {
  return raw.map((entry) => ({
    name: entry.name,
    command: entry.command,
    foundExtensions: entry.foundExtensions ?? [],
    ...(entry.failureMessage ? { failureMessage: entry.failureMessage } : {}),
  }));
}
