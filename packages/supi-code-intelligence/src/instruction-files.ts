// Library entry point for instruction-file discovery shared with other SuPi packages.

import type { SupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { findAncestorInstructionFiles } from "./analysis/instruction-files.ts";
import { loadCodeIntelligenceConfig } from "./config.ts";

export { findAncestorInstructionFiles };

/**
 * Effective `instructionFileNames` for a workspace, in priority order. A project value
 * applies only under SuPi project trust; otherwise global configuration and defaults apply.
 */
export function resolveInstructionFileNames(
  cwd: string,
  trust: SupiProjectTrust,
  homeDir?: string,
): string[] {
  return [...loadCodeIntelligenceConfig(cwd, trust, homeDir).instructionFileNames];
}
