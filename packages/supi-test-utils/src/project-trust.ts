// Fixture helper for project trust of SuPi project config.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Make `cwd` a project whose SuPi project config applies when the context reports Pi trust:
 * write `.pi/settings.json`, a Pi trust-requiring resource. Without it, SuPi ignores project
 * values that need trust, because Pi trusts such a project only by default.
 */
export function markSupiProjectTrusted(cwd: string): void {
  const settings = join(cwd, ".pi", "settings.json");
  if (existsSync(settings)) return;
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  writeFileSync(settings, "{}\n");
}
