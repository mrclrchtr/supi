import { join } from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { loadConfig } from "@mrclrchtr/supi-lsp/api";

/** Return entries that disable the built-in servers in an isolated test project. */
export function disabledDefaultServers(cwd: string) {
  const defaultServerNames = Object.keys(
    loadConfig(cwd, { trust: fixedSupiProjectTrust(true), homeDir: join(cwd, ".test-home") })
      .servers,
  );
  return Object.fromEntries(defaultServerNames.map((name) => [name, { enabled: false } as const]));
}
