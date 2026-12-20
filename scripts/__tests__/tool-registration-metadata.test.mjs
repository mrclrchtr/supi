// Registered SuPi tools carry the namespace and annotation metadata that codemode and
// permission extensions read from `pi.getAllTools()`, and declare the owner package that
// `context_report` attributes them to. Spec-level hints are checked in
// tool-schema-integrity.test.mjs; this test covers what registration actually forwards.

import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { quietMaxListenersWarnings } from "../quiet-max-listeners.mjs";
import { toolDirectories } from "./helpers/tool-audit.mjs";

const PACKAGES = new URL("../../packages", import.meta.url).pathname;
/** Registered tools this session cannot load, with where they are checked instead. */
const EXCLUDED_TOOLS = {
  "supi-consulting/consulting_run":
    "registers consulting_run only after Antigravity CLI discovery; consulting-run.integration.test.ts checks its owner",
};

/** Extension packages whose source registers a tool. */
function toolPackages() {
  return globSync("*/package.json", { cwd: PACKAGES })
    .map((file) => file.split("/")[0])
    .filter((pkg) => {
      const manifest = JSON.parse(readFileSync(join(PACKAGES, pkg, "package.json"), "utf8"));
      if (!manifest.pi?.extensions?.length) return false;
      return globSync("src/**/*.ts", { cwd: join(PACKAGES, pkg) }).some((file) =>
        /\.registerTool[(<]/.test(readFileSync(join(PACKAGES, pkg, file), "utf8")),
      );
    })
    .sort();
}
const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];

describe("registered tool metadata", () => {
  it("forwards annotations and owners to every tool and one shared namespace to script-callable tools", {
    timeout: 30_000,
  }, async () => {
    quietMaxListenersWarnings();
    const packages = toolPackages();
    const audited = new Set(toolDirectories.map(({ pkg, name }) => `${pkg}/${name}`));
    const excludedPackages = new Set();
    for (const [tool, reason] of Object.entries(EXCLUDED_TOOLS)) {
      const pkg = tool.split("/")[0];
      excludedPackages.add(pkg);
      expect(packages, `stale exclusion ${tool}: ${reason}`).toContain(pkg);
      expect(audited, `excluded ${tool} missing from schema and prompt audits`).toContain(tool);
    }
    const { getToolOwner } = await import(`${PACKAGES}/supi-core/src/context.ts`);
    const factories = await Promise.all(
      packages
        .filter((pkg) => !excludedPackages.has(pkg))
        .map(async (pkg) => (await import(`${PACKAGES}/${pkg}/src/extension.ts`)).default),
    );
    const directory = mkdtempSync(join(tmpdir(), "supi-tool-metadata-"));
    const cwd = join(directory, "workspace");
    const agentDir = join(directory, "agent");
    mkdirSync(cwd);
    mkdirSync(agentDir);
    let session;
    try {
      const settingsManager = SettingsManager.inMemory({
        defaultTools: ["+codemode"],
        compaction: { enabled: false },
        retry: { enabled: false },
      });
      const resourceLoader = new DefaultResourceLoader({
        cwd,
        agentDir,
        settingsManager,
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        extensionFactories: [createCodemodeExtension(), ...factories],
      });
      await resourceLoader.reload();
      const modelRuntime = await ModelRuntime.create({
        authPath: join(agentDir, "auth.json"),
        modelsPath: null,
        allowModelNetwork: false,
        refreshOnCreate: false,
      });
      ({ session } = await createAgentSession({
        cwd,
        agentDir,
        model: modelRuntime.getModels()[0],
        modelRuntime,
        settingsManager,
        resourceLoader,
        sessionManager: SessionManager.inMemory(cwd),
      }));
      // ask_user registers only in TUI sessions.
      await session.bindExtensions({ mode: "tui" });

      const tools = session.getAllTools().filter((tool) => tool.sourceInfo.source !== "builtin");
      const supi = tools.filter((tool) => tool.name !== "codemode");
      expect(supi.length).toBeGreaterThanOrEqual(20);

      const namespaces = new Map();
      for (const tool of supi) {
        const owner = getToolOwner(tool.name);
        expect(owner, `${tool.name} owner`).toMatch(/^supi-/);
        expect(audited, `${tool.name} missing from schema and prompt audits`).toContain(
          `${owner}/${tool.name}`,
        );
        for (const hint of HINTS) {
          expect(typeof tool.annotations?.[hint], `${tool.name} ${hint}`).toBe("boolean");
        }
        if (tool.exposure === "model-only") {
          // Codemode never lists model-only tools, so they stay ungrouped.
          expect(tool.namespace, `${tool.name} namespace`).toBeUndefined();
          continue;
        }
        expect(tool.namespace?.description, `${tool.name} namespace`).toEqual(expect.any(String));
        const shared = namespaces.get(tool.namespace.name) ?? tool.namespace;
        expect(tool.namespace, `${tool.name} shares its package namespace`).toBe(shared);
        namespaces.set(tool.namespace.name, shared);
      }
      expect([...namespaces.keys()].sort((a, b) => a.localeCompare(b))).toEqual([
        "batch",
        "cache",
        "code",
        "context",
        "debug",
        "recovery",
        "review",
        "web",
      ]);
    } finally {
      session?.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
