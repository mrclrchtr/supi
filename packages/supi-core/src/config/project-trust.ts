// Trust gate for project-scoped SuPi config (.pi/supi/).

import { join } from "node:path";
import {
  CONFIG_DIR_NAME,
  type ExtensionContext,
  getAgentDir,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
} from "@earendil-works/pi-coding-agent";

/** Options for resolving SuPi project trust. */
export interface SupiProjectTrustOptions {
  /** Home directory that holds the Pi agent directory; tests only. */
  homeDir?: string;
}

/**
 * Whether project SuPi config and resources under `.pi/supi/` may apply.
 *
 * `ctx.isProjectTrusted()` alone is not enough: Pi treats a project without
 * trust-requiring resources (such as `.pi/settings.json`) as trusted without asking, and
 * `.pi/supi/` is not such a resource. Such a project counts as trusted only with a saved
 * `/trust` decision for it or an ancestor. `homeDir` locates the Pi agent directory in
 * tests; otherwise Pi's agent directory is used.
 */
export function isSupiProjectConfigTrusted(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
  options: SupiProjectTrustOptions = {},
): boolean {
  return resolveTrust(ctx.cwd, ctx.isProjectTrusted(), options);
}

function resolveTrust(cwd: string, piTrusted: boolean, options: SupiProjectTrustOptions): boolean {
  if (!piTrusted) return false;
  if (hasTrustRequiringProjectResources(cwd)) return true;
  const agentDir = options.homeDir
    ? join(options.homeDir, CONFIG_DIR_NAME, "agent")
    : getAgentDir();
  try {
    return new ProjectTrustStore(agentDir).get(cwd) === true;
  } catch {
    return false;
  }
}

declare const supiProjectTrustBrand: unique symbol;

/**
 * Trust decision required by every SuPi config read that can apply project values.
 * Create it with {@link supiProjectTrust}, {@link supiProjectTrustFor}, or
 * {@link supiProjectTrustOf}, or use {@link UNTRUSTED_SUPI_PROJECT};
 * {@link fixedSupiProjectTrust} carries a decision that is already resolved. A plain
 * `ctx.isProjectTrusted()` boolean does not type-check.
 */
export interface SupiProjectTrust {
  readonly [supiProjectTrustBrand]: true;
  /** Whether all project values apply; otherwise only trust-exempt keys do. */
  readonly trusted: boolean;
}

/**
 * Trust of the context's project for SuPi config, following
 * {@link isSupiProjectConfigTrusted}. Pi's decision is read now; the file checks run on
 * the first `trusted` read and only when a read finds a project value that needs trust.
 */
export function supiProjectTrust(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
  options: SupiProjectTrustOptions = {},
): SupiProjectTrust {
  const cwd = ctx.cwd;
  const piTrusted = ctx.isProjectTrusted();
  let trusted: boolean | undefined;
  return {
    get trusted() {
      trusted ??= resolveTrust(cwd, piTrusted, options);
      return trusted;
    },
  } as SupiProjectTrust;
}

/**
 * Trust of the project at `cwd` for an optional context, such as a `/supi-settings` request
 * whose `cwd` can differ from `ctx.cwd`; without a context only trust-exempt keys apply.
 */
export function supiProjectTrustOf(
  ctx: Pick<ExtensionContext, "isProjectTrusted"> | undefined,
  cwd: string,
  options: SupiProjectTrustOptions = {},
): SupiProjectTrust {
  return ctx ? supiProjectTrustFor(cwd, ctx.isProjectTrusted(), options) : UNTRUSTED_SUPI_PROJECT;
}

/**
 * {@link supiProjectTrust} for code that holds Pi's trust decision as a boolean instead of a
 * context, such as runtimes started with `ctx.isProjectTrusted()`.
 */
export function supiProjectTrustFor(
  cwd: string,
  piTrusted: boolean,
  options: SupiProjectTrustOptions = {},
): SupiProjectTrust {
  return supiProjectTrust({ cwd, isProjectTrusted: () => piTrusted }, options);
}

/**
 * A trust decision that is already resolved by {@link isSupiProjectConfigTrusted}, or a fixed
 * decision in tests. Never wrap `ctx.isProjectTrusted()` with it.
 */
export function fixedSupiProjectTrust(trusted: boolean): SupiProjectTrust {
  return Object.freeze({ trusted }) as SupiProjectTrust;
}

/**
 * Trust for reads without a session context: only trust-exempt project keys apply. Use it
 * for keys that are all exempt, or where failing closed is intended.
 */
export const UNTRUSTED_SUPI_PROJECT: SupiProjectTrust = fixedSupiProjectTrust(false);
