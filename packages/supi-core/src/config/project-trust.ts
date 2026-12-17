// Trust gate for project-scoped SuPi config (.pi/supi/).

import {
  type ExtensionContext,
  getAgentDir,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
} from "@earendil-works/pi-coding-agent";

/**
 * Whether project SuPi config and resources under `.pi/supi/` may apply.
 *
 * `ctx.isProjectTrusted()` alone is not enough: Pi treats a project without
 * trust-requiring resources (such as `.pi/settings.json`) as trusted without asking, and
 * `.pi/supi/` is not such a resource. Such a project counts as trusted only with a saved
 * `/trust` decision for it or an ancestor in the active Pi agent directory.
 */
export function isSupiProjectConfigTrusted(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
): boolean {
  return resolveTrust(ctx.cwd, ctx.isProjectTrusted());
}

function resolveTrust(cwd: string, piTrusted: boolean): boolean {
  if (!piTrusted) return false;
  if (hasTrustRequiringProjectResources(cwd)) return true;
  try {
    return new ProjectTrustStore(getAgentDir()).get(cwd) === true;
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
): SupiProjectTrust {
  const cwd = ctx.cwd;
  const piTrusted = ctx.isProjectTrusted();
  let trusted: boolean | undefined;
  return {
    get trusted() {
      trusted ??= resolveTrust(cwd, piTrusted);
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
): SupiProjectTrust {
  return ctx ? supiProjectTrustFor(cwd, ctx.isProjectTrusted()) : UNTRUSTED_SUPI_PROJECT;
}

/**
 * {@link supiProjectTrust} for code that holds Pi's trust decision as a boolean instead of a
 * context, such as runtimes started with `ctx.isProjectTrusted()`.
 */
export function supiProjectTrustFor(cwd: string, piTrusted: boolean): SupiProjectTrust {
  return supiProjectTrust({ cwd, isProjectTrusted: () => piTrusted });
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
