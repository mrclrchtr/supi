// Live freshness of semantic queries after source changes that bypass the
// write tools (shell commands, external editors). TypeScript 7 on Linux and
// pyright do not watch the disk themselves, and TypeScript 7 on macOS ignores
// unreported new files for many seconds, so these checks fail unless the
// runtime reports the changes as watched-file events before each query.

import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { fixedSupiProjectTrust } from "@mrclrchtr/supi-core/config";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import type { Diagnostic, LspConfig, Position } from "../../src/config/types.ts";
import { LspManager } from "../../src/manager/manager.ts";
import { createWorkspaceLspRuntimeOwner } from "../../src/session/runtime-registry.ts";
import type { WorkspaceLspRuntime } from "../../src/session/workspace-lsp-runtime.ts";
import {
  hasServerCommand,
  PYTHON_SERVER_COMMAND,
  waitFor,
  waitForConfirmedDiagnostics,
} from "../helpers/integration-utils.ts";

const require = createRequire(import.meta.url);
const NATIVE_TYPESCRIPT = path.dirname(require.resolve("@typescript/native/package.json"));

/** Shorter than the slowest server-side watcher, so a missing notification fails. */
const FRESHNESS_TIMEOUT_MS = 5_000;

interface ExternalChangeCase {
  readonly name: string;
  readonly available: boolean;
  readonly files: Readonly<Record<string, string>>;
  readonly config: (root: string) => LspConfig;
  readonly dependency: string;
  readonly consumer: string;
  /** Position of the dependency symbol use in the consumer. */
  readonly usage: Position;
  readonly retypedDependency: string;
  readonly created: { readonly name: string; readonly text: string };
  readonly deleted: string;
}

const CASES: readonly ExternalChangeCase[] = [
  {
    name: "TypeScript 7 native",
    available: true,
    files: {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { strict: true, noEmit: true, target: "ES2022", module: "preserve" },
        include: ["*.ts"],
      }),
      "value.ts": "export const value: number = 1;\n",
      "consumer.ts": 'import { value } from "./value";\nexport const total: number = value;\n',
      "other.ts": 'import { value } from "./value";\nexport const other = value;\n',
    },
    config: (root) => {
      const link = path.join(root, "node_modules", "typescript");
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(NATIVE_TYPESCRIPT, link, "dir");
      const typescript = loadConfig(root, { trust: fixedSupiProjectTrust(true) }).servers
        .typescript;
      if (!typescript) throw new Error("Missing TypeScript route");
      return { servers: { typescript } };
    },
    dependency: "value.ts",
    consumer: "consumer.ts",
    usage: { line: 1, character: 29 },
    retypedDependency: 'export const value: string = "text";\n',
    created: {
      name: "created.ts",
      text: 'import { value } from "./value";\nexport const created = value;\n',
    },
    deleted: "other.ts",
  },
  {
    name: path.basename(PYTHON_SERVER_COMMAND).replace(/-langserver$/, ""),
    available: hasServerCommand(PYTHON_SERVER_COMMAND),
    files: {
      "pyrightconfig.json": "{}",
      "value.py": "VALUE: int = 1\n",
      "consumer.py": "from value import VALUE\n\ntotal: int = VALUE\n",
      "other.py": "from value import VALUE\n\nother = VALUE\n",
    },
    config: () => ({
      servers: {
        python: {
          command: PYTHON_SERVER_COMMAND,
          args: ["--stdio"],
          fileTypes: ["py", "pyi"],
          rootMarkers: ["pyrightconfig.json"],
        },
      },
    }),
    dependency: "value.py",
    consumer: "consumer.py",
    usage: { line: 2, character: 13 },
    retypedDependency: 'VALUE: str = "text"\n',
    created: { name: "created.py", text: "from value import VALUE\n\ncreated = VALUE\n" },
    deleted: "other.py",
  },
];

let root: string | undefined;
let shutdown: (() => Promise<void>) | undefined;

afterEach(async () => {
  await shutdown?.();
  shutdown = undefined;
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function hasTypeError(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some(
    (diagnostic) => diagnostic.severity === 1 && /not assignable/.test(String(diagnostic.message)),
  );
}

async function referenceFiles(
  runtime: WorkspaceLspRuntime,
  file: string,
  position: Position,
): Promise<string[]> {
  const result = await runtime.references(file, position);
  if (result.kind === "unavailable") return [];
  return [...new Set((result.data ?? []).map((location) => path.basename(location.uri)))];
}

describe("semantic queries after source changes outside the write tools", () => {
  for (const testCase of CASES) {
    it.skipIf(!testCase.available)(
      `${testCase.name}: reports changed, created, and deleted unopened files`,
      async () => {
        root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-external-changes-")));
        for (const [name, text] of Object.entries(testCase.files)) {
          fs.writeFileSync(path.join(root, name), text);
        }
        const owner = createWorkspaceLspRuntimeOwner(new LspManager(testCase.config(root), root));
        shutdown = owner.shutdown;
        const runtime = owner.runtime;
        const consumer = path.join(root, testCase.consumer);

        await expect(
          runtime.waitUntilReadyForFile(consumer, { timeoutMs: 30_000 }),
        ).resolves.toMatchObject({ kind: "ready" });
        const baseline = await waitForConfirmedDiagnostics(runtime, consumer, "baseline");
        expect(baseline).toMatchObject({ kind: "completed", data: [] });

        // The dependency stays unopened: only a watched-file event can refresh it.
        fs.writeFileSync(path.join(root, testCase.dependency), testCase.retypedDependency);
        await waitFor(
          async () => {
            await runtime.waitUntilReadyForFile(consumer);
            return runtime.fileDiagnostics(consumer);
          },
          (result) => result.kind === "completed" && hasTypeError(result.data),
          { timeoutMs: FRESHNESS_TIMEOUT_MS, label: "diagnostics after a changed dependency" },
        );

        fs.writeFileSync(path.join(root, testCase.created.name), testCase.created.text);
        fs.rmSync(path.join(root, testCase.deleted));
        const references = await waitFor(
          async () => {
            await runtime.waitUntilReadyForFile(consumer);
            return referenceFiles(runtime, consumer, testCase.usage);
          },
          (files) => files.includes(testCase.created.name) && !files.includes(testCase.deleted),
          { timeoutMs: FRESHNESS_TIMEOUT_MS, label: "references after created and deleted files" },
        );
        expect(references).toContain(testCase.consumer);
      },
      // Allow cold startup (30s), baseline diagnostics (10s) and both strict freshness checks.
      60_000,
    );
  }
});
