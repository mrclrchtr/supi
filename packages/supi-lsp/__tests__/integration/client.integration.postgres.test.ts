import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { describe, expect, it } from "vitest";
import { LspClient } from "../../src/client/client.ts";
import { loadConfig } from "../../src/config/config.ts";
import { hasServerCommand, waitFor } from "../helpers/integration-utils.ts";

const HAS_POSTGRES_LANGUAGE_SERVER = hasServerCommand("postgres-language-server");
const BROKEN_SQL = "SELEC broken FROM;\n";

describe.skipIf(!HAS_POSTGRES_LANGUAGE_SERVER)(
  "installed Postgres Language Server integration",
  () => {
    it("publishes syntax errors as unconfirmed push evidence", async () => {
      const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lsp-postgres-")));
      const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "lsp-postgres-home-"));
      // Never let the test reach a local database through the default connection.
      fs.writeFileSync(
        path.join(cwd, "postgres-language-server.jsonc"),
        JSON.stringify({ db: { disableConnection: true } }),
      );
      const sqlFile = path.join(cwd, "broken.sql");
      fs.writeFileSync(sqlFile, BROKEN_SQL);

      const config = loadConfig(cwd, { trust: fixedSupiProjectTrust(true), homeDir }).servers.sql;
      if (!config) throw new Error("The built-in SQL server is missing.");
      const client = new LspClient("sql", config, cwd);
      try {
        await client.start();
        expect(client.hasDiagnosticProvider).toBe(false);
        client.didOpen(sqlFile, BROKEN_SQL);

        const diagnostics = await waitFor(
          async () => client.getDiagnostics(sqlFile),
          (items) => items.length > 0,
          { timeoutMs: 10_000, retryDelayMs: 50, label: "Postgres syntax diagnostics" },
        );
        expect(diagnostics.some((item) => JSON.stringify(item.message).includes("SELEC"))).toBe(
          true,
        );

        const result = await client.syncAndWaitForDiagnostics(sqlFile, BROKEN_SQL, undefined, {
          contentIsAuthoritative: true,
        });
        expect(result.kind).not.toBe("completed");
      } finally {
        if (client.status === "running") await client.shutdown();
        fs.rmSync(cwd, { recursive: true, force: true });
        fs.rmSync(homeDir, { recursive: true, force: true });
      }
    }, 30_000);
  },
);
