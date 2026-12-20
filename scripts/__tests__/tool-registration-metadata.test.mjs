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
import { reviewChildSpecs, toolDirectories } from "./helpers/tool-audit.mjs";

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

// Use the audit tables as the independent expectation, not another list of tool names.
function table(header) {
  const doc = new URL("../../docs/conventions/tool-architecture.md", import.meta.url);
  const blocks = readFileSync(doc, "utf8").split(/\r?\n\s*\r?\n/);
  const block = blocks.find((text) => text.startsWith(header));
  expect(block, `Missing tool-architecture.md table: ${header}`).toBeDefined();
  return block
    .split(/\r?\n/)
    .slice(2)
    .map((row) =>
      row
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim().replaceAll("`", "")),
    );
}

function documentedAnnotations() {
  const annotations = new Map();
  for (const [names, ...cells] of table("| Tool | RO | Destr. | Idem. | Open |")) {
    const hints = Object.fromEntries(
      HINTS.map((hint, index) => {
        expect(["✓", "–"], `${names} ${hint}`).toContain(cells[index]);
        return [hint, cells[index] === "✓"];
      }),
    );
    for (const name of names.split(/,\s*/)) {
      expect(annotations.has(name), `Duplicate annotation row for ${name}`).toBe(false);
      annotations.set(name, hints);
    }
  }
  return annotations;
}

// Use registration where available and the actual specs for child-only and CLI-gated tools.
async function checkAnnotations(registered) {
  const expected = documentedAnnotations();
  const tools = [...registered, ...(await reviewChildSpecs())];
  for (const { pkg, name, path } of toolDirectories) {
    if (tools.some((tool) => tool.name === name)) continue;
    // Private offline fixtures are outside the published metadata contract.
    if (JSON.parse(readFileSync(join(PACKAGES, pkg, "package.json"), "utf8")).private) continue;
    const module = await import(`${path}/spec.ts`);
    const spec = Object.values(module).find((value) => value?.name === name);
    expect(spec, `${pkg}/${name} spec`).toBeDefined();
    tools.push(spec);
  }
  for (const { name, annotations } of tools) {
    expect(expected.has(name), `Undocumented annotations for ${name}`).toBe(true);
    expect(annotations, `${name} annotations`).toMatchObject(expected.get(name));
    expected.delete(name);
  }
  expect([...expected.keys()], "Stale annotation rows").toEqual([]);
}

function documentedNamespaces() {
  const namespaces = new Map();
  for (const [namespace, pkg, names] of table("| Namespace | Package | Tools |")) {
    for (const pattern of names.split(/,\s*/)) {
      const matches = toolDirectories.filter(
        ({ pkg: owner, name }) =>
          owner === pkg &&
          (pattern.endsWith("*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern),
      );
      expect(matches, `Unknown namespace entry ${pkg}/${pattern}`).not.toHaveLength(0);
      for (const { name } of matches) {
        expect(namespaces.has(name), `Duplicate namespace for ${name}`).toBe(false);
        namespaces.set(name, namespace);
      }
    }
  }
  return namespaces;
}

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

      const expectedNamespaces = documentedNamespaces();
      await checkAnnotations(supi);
      const namespaces = new Map();
      for (const tool of supi) {
        const owner = getToolOwner(tool.name);
        expect(owner, `${tool.name} owner`).toMatch(/^supi-/);
        expect(audited, `${tool.name} missing from schema and prompt audits`).toContain(
          `${owner}/${tool.name}`,
        );
        if (tool.exposure === "model-only") {
          // Codemode never lists model-only tools, so they stay ungrouped.
          expect(tool.namespace, `${tool.name} namespace`).toBeUndefined();
          continue;
        }
        expect(tool.namespace?.description, `${tool.name} namespace`).toEqual(expect.any(String));
        expect(tool.namespace.name, `${tool.name} namespace`).toBe(
          expectedNamespaces.get(tool.name),
        );
        expectedNamespaces.delete(tool.name);
        const shared = namespaces.get(tool.namespace.name) ?? tool.namespace;
        expect(tool.namespace, `${tool.name} shares its package namespace`).toBe(shared);
        namespaces.set(tool.namespace.name, shared);
      }
      expect([...expectedNamespaces], "Unregistered documented namespaces").toEqual([]);
    } finally {
      session?.dispose();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
