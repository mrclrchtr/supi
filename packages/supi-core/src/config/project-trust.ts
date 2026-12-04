// Trust gate for project-scoped SuPi config (.pi/supi/config.json).

import { join } from "node:path";
import {
  CONFIG_DIR_NAME,
  type ExtensionContext,
  getAgentDir,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
} from "@earendil-works/pi-coding-agent";
import type { SupiConfigOptions } from "./config.ts";

/**
 * Whether project SuPi config that runs commands, shares data, or adds cost may apply.
 *
 * `ctx.isProjectTrusted()` alone is not enough: Pi treats a project without
 * trust-requiring resources (such as `.pi/settings.json`) as trusted without asking, and
 * `.pi/supi/config.json` is not such a resource. Such a project counts as trusted only
 * with a saved `/trust` decision for it or an ancestor. `homeDir` locates the Pi agent
 * directory in tests; otherwise Pi's agent directory is used.
 */
export function isSupiProjectConfigTrusted(
  ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">,
  options: SupiConfigOptions = {},
): boolean {
  if (!ctx.isProjectTrusted()) return false;
  if (hasTrustRequiringProjectResources(ctx.cwd)) return true;
  const agentDir = options.homeDir
    ? join(options.homeDir, CONFIG_DIR_NAME, "agent")
    : getAgentDir();
  try {
    return new ProjectTrustStore(agentDir).get(ctx.cwd) === true;
  } catch {
    return false;
  }
}
