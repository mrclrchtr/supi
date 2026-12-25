import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createPiMock, getTool, makeCtx, markSupiProjectTrusted } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import codeIntelligenceExtension from "../../../../src/extension.ts";
import { clearMockRuntime } from "../../../helpers/register-mock-runtime.ts";

let tmpDir: string;
let homeRoot: string;
let agentDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(path.join(os.tmpdir(), "code-orientation-instructions-"));
  markSupiProjectTrusted(tmpDir);
  homeRoot = mkdtempSync(path.join(os.tmpdir(), "code-orientation-home-"));
  agentDir = path.join(homeRoot, ".pi/agent");
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  writeJson("package.json", { name: "ctx-ws" });
});

function extensionWithIsolatedHome(pi: ReturnType<typeof createPiMock>): void {
  codeIntelligenceExtension(pi);
}

afterEach(() => {
  vi.unstubAllEnvs();
  clearMockRuntime();
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(homeRoot, { recursive: true, force: true });
});

function writeJson(relPath: string, data: unknown): void {
  writeFile(relPath, JSON.stringify(data, null, 2));
}

function writeFile(relPath: string, content: string): void {
  const absPath = path.join(tmpDir, relPath);
  mkdirSync(path.dirname(absPath), { recursive: true });
  writeFileSync(absPath, content);
}

async function orientDirectory(
  pi: ReturnType<typeof createPiMock>,
  focus: string,
  options: { projectTrusted?: boolean } = {},
): Promise<{ text: string; details?: { data?: Record<string, unknown> } }> {
  const tool = getTool(pi, "code_orientation");
  const result = (await tool.execute(
    "orientation-instructions",
    { focus: { path: focus } },
    undefined,
    undefined,
    makeCtx({
      cwd: tmpDir,
      isProjectTrusted: () => options.projectTrusted ?? true,
    }),
  )) as { content: Array<{ text: string }>; details?: { data?: Record<string, unknown> } };
  return { text: result.content[0]?.text ?? "", details: result.details };
}

describe("code_orientation instruction files", () => {
  it("surfaces instruction files for directory focus near the top", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Foo instructions\n\n- Follow foo rules.\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");

    expect(result.text).toContain("## Instructions");
    expect(result.text).toContain("### packages/foo/CLAUDE.md");
    expect(result.text).toContain("Follow foo rules");
    expect(result.text.indexOf("## Instructions")).toBeLessThan(
      result.text.indexOf("## Direct files"),
    );
    expect(result.details?.data?.instructions).toMatchObject({
      files: [
        {
          path: "packages/foo/CLAUDE.md",
          directory: "packages/foo",
          shownLines: 3,
          totalLines: 3,
          truncated: false,
        },
      ],
    });
  });

  it("walks upward from cwd to focus and renders deepest instructions last", async () => {
    writeFile("packages/CLAUDE.md", "# Packages\n");
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");
    writeFile("packages/foo/src/CLAUDE.md", "# Source\n");
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo/src");

    const packagesIndex = result.text.indexOf("### packages/CLAUDE.md");
    const fooIndex = result.text.indexOf("### packages/foo/CLAUDE.md");
    const srcIndex = result.text.indexOf("### packages/foo/src/CLAUDE.md");
    expect(packagesIndex).toBeGreaterThanOrEqual(0);
    expect(fooIndex).toBeGreaterThan(packagesIndex);
    expect(srcIndex).toBeGreaterThan(fooIndex);
  });

  it("uses the first configured instruction file per directory", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Claude\n");
    writeFile("packages/foo/AGENTS.md", "# Agents\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");

    expect(result.text).toContain("# Claude");
    expect(result.text).not.toContain("# Agents");
  });

  it("respects code-intelligence.instructionFileNames", async () => {
    writeJson(".pi/supi/config.json", {
      "code-intelligence": { instructionFileNames: ["RULES.md"] },
    });
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Claude\n");
    writeFile("packages/foo/RULES.md", "# Rules\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");

    expect(result.text).toContain("### packages/foo/RULES.md");
    expect(result.text).toContain("# Rules");
    expect(result.text).not.toContain("# Claude");
  });

  it("rejects configured instruction names with directory components", async () => {
    writeJson(".pi/supi/config.json", {
      "code-intelligence": { instructionFileNames: ["../RULES.md"] },
    });
    writeFile("packages/RULES.md", "# Parent rules\n");
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");
    expect(result.text).not.toContain("## Instructions");
    expect(result.text).not.toContain("Parent rules");
  });

  it("ignores non-string configured instruction names", async () => {
    writeJson(".pi/supi/config.json", {
      "code-intelligence": { instructionFileNames: [null, 42, "CLAUDE.md"] },
    });
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Valid rules\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");
    expect(result.text).toContain("Valid rules");
  });

  it("rejects instruction symlinks whose real path leaves the workspace", async () => {
    const externalDir = mkdtempSync(path.join(os.tmpdir(), "external-instructions-"));
    const externalFile = path.join(externalDir, "CLAUDE.md");
    writeFileSync(externalFile, "# External secret\n");
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    symlinkSync(externalFile, path.join(tmpDir, "packages/foo/CLAUDE.md"));

    try {
      const pi = createPiMock();
      extensionWithIsolatedHome(pi);

      const result = await orientDirectory(pi, "packages/foo");
      expect(result.text).not.toContain("## Instructions");
      expect(result.text).not.toContain("External secret");
    } finally {
      rmSync(externalDir, { recursive: true, force: true });
    }
  });

  it("accepts instruction symlinks whose real path remains in the workspace", async () => {
    writeFile("shared/CLAUDE.md", "# Shared workspace rules\n");
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    symlinkSync(path.join(tmpDir, "shared/CLAUDE.md"), path.join(tmpDir, "packages/foo/CLAUDE.md"));

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");
    expect(result.text).toContain("### shared/CLAUDE.md");
    expect(result.text).toContain("Shared workspace rules");
  });

  it("rejects focused directory symlinks whose real path leaves the workspace", async () => {
    const externalDir = mkdtempSync(path.join(os.tmpdir(), "external-focus-"));
    writeFile("shared/CLAUDE.md", "# Bounced workspace rules\n");
    symlinkSync(path.join(tmpDir, "shared/CLAUDE.md"), path.join(externalDir, "CLAUDE.md"));
    mkdirSync(path.join(tmpDir, "packages"), { recursive: true });
    symlinkSync(externalDir, path.join(tmpDir, "packages/external"), "dir");

    try {
      const pi = createPiMock();
      extensionWithIsolatedHome(pi);

      const result = await orientDirectory(pi, "packages/external");
      expect(result.text).not.toContain("## Instructions");
      expect(result.text).not.toContain("Bounced workspace rules");
    } finally {
      rmSync(externalDir, { recursive: true, force: true });
    }
  });

  it("does not discover project instruction files before trust is granted", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Untrusted project instructions\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const untrusted = await orientDirectory(pi, "packages/foo", { projectTrusted: false });
    expect(untrusted.text).not.toContain("## Instructions");
    expect(untrusted.text).not.toContain("Untrusted project instructions");

    const trusted = await orientDirectory(pi, "packages/foo", { projectTrusted: true });
    expect(trusted.text).toContain("## Instructions");
    expect(trusted.text).toContain("Untrusted project instructions");

    await pi.emit("session_compact", {}, makeCtx({ cwd: tmpDir }));
    const untrustedAgain = await orientDirectory(pi, "packages/foo", { projectTrusted: false });
    expect(untrustedAgain.text).not.toContain("## Instructions");
  });
});

describe("code_orientation instruction-file limits and deduplication", () => {
  it("does not surface instruction files for file focus", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Foo instructions\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo/src/index.ts");

    expect(result.text).not.toContain("## Instructions");
    expect(result.details?.data?.instructions).toBeUndefined();
  });

  it("supplies an instruction file longer than 200 lines in full when it fits the output limit", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    const lines = Array.from({ length: 500 }, (_, index) => `line ${index + 1}`);
    writeFile("packages/foo/CLAUDE.md", lines.join("\n"));

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");

    expect(result.text).toContain("line 500");
    expect(result.text).not.toContain("truncated to");
    expect(result.details?.data?.instructions).toMatchObject({
      files: [{ shownLines: 500, totalLines: 500, truncated: false }],
    });
  });

  it("skips native-loaded context paths", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    const nativePath = path.join(tmpDir, "packages/foo/CLAUDE.md");
    const rootPath = path.join(tmpDir, "CLAUDE.md");
    writeFile("packages/foo/CLAUDE.md", "# Native\n");
    writeFile("CLAUDE.md", "# Root\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    await pi.emit(
      "before_agent_start",
      {
        systemPromptOptions: {
          contextFiles: [
            { path: rootPath, content: "# Root" },
            { path: nativePath, content: "# Native" },
          ],
        },
      },
      makeCtx({ cwd: tmpDir }),
    );

    const result = await orientDirectory(pi, "packages/foo");

    expect(result.text).not.toContain("## Instructions");
    expect(result.text).toContain(
      "Instruction files already supplied in this session, not repeated: `packages/foo/CLAUDE.md`.",
    );
  });

  it("skips instruction files the agent already read in full until compaction", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeJson("packages/bar/package.json", { name: "bar" });
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");
    writeFile("packages/bar/CLAUDE.md", "# Bar\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    const ctx = makeCtx({ cwd: tmpDir });
    await pi.emit("session_start", {}, ctx);
    await pi.emit("tool_result", readResult("packages/foo/CLAUDE.md"), ctx);
    await pi.emit("tool_result", readResult("packages/bar/CLAUDE.md", { limit: 1 }), ctx);

    expect((await orientDirectory(pi, "packages/foo")).text).not.toContain("## Instructions");
    expect((await orientDirectory(pi, "packages/bar")).text).toContain(
      "### packages/bar/CLAUDE.md",
    );

    await pi.emit("session_compact", {}, ctx);

    expect((await orientDirectory(pi, "packages/foo")).text).toContain(
      "### packages/foo/CLAUDE.md",
    );
  });

  it("still surfaces instruction files whose read was truncated, failed, or nested", async () => {
    for (const name of ["foo", "bar", "baz"]) {
      writeJson(`packages/${name}/package.json`, { name });
      writeFile(`packages/${name}/CLAUDE.md`, `# ${name}\n`);
    }

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    const ctx = makeCtx({ cwd: tmpDir });
    await pi.emit("session_start", {}, ctx);
    await pi.emit(
      "tool_result",
      { ...readResult("packages/foo/CLAUDE.md"), details: { truncation: { truncated: true } } },
      ctx,
    );
    await pi.emit("tool_result", { ...readResult("packages/bar/CLAUDE.md"), isError: true }, ctx);
    await pi.emit(
      "tool_result",
      { ...readResult("packages/baz/CLAUDE.md"), parentToolCallId: "codemode-1" },
      ctx,
    );

    expect((await orientDirectory(pi, "packages/foo")).text).toContain(
      "### packages/foo/CLAUDE.md",
    );
    expect((await orientDirectory(pi, "packages/bar")).text).toContain(
      "### packages/bar/CLAUDE.md",
    );
    expect((await orientDirectory(pi, "packages/baz")).text).toContain(
      "### packages/baz/CLAUDE.md",
    );
  });

  it("distinguishes literal @ paths from plain paths when tracking full reads", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeJson("packages/bar/package.json", { name: "bar" });
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");
    writeFile("packages/bar/CLAUDE.md", "# Bar\n");
    writeFile("@packages/foo/CLAUDE.md", "# Literal foo\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    const ctx = makeCtx({ cwd: tmpDir });
    await pi.emit("session_start", {}, ctx);
    await pi.emit("tool_result", readResult("@packages/foo/CLAUDE.md"), ctx);
    await pi.emit("tool_result", readResult(path.join(tmpDir, "packages/bar/CLAUDE.md")), ctx);

    expect((await orientDirectory(pi, "@packages/foo")).text).toContain(
      "not repeated: `@packages/foo/CLAUDE.md`",
    );
    expect((await orientDirectory(pi, "packages/foo")).text).toContain(
      "### packages/foo/CLAUDE.md",
    );
    expect((await orientDirectory(pi, "packages/bar")).text).not.toContain("## Instructions");
  });

  it("deduplicates surfaced directories until compaction", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const first = await orientDirectory(pi, "packages/foo");
    expect(first.text).toContain("## Instructions");
    expect(first.text).not.toContain("not repeated");
    const second = await orientDirectory(pi, "packages/foo");
    expect(second.text).not.toContain("## Instructions");
    expect(second.text).toContain("not repeated: `packages/foo/CLAUDE.md`");

    await pi.emit("session_compact", {}, makeCtx({ cwd: tmpDir }));

    expect((await orientDirectory(pi, "packages/foo")).text).toContain("## Instructions");
  });
});

describe("code_orientation instruction-file reconstruction", () => {
  it("reconstructs surfaced directories from code_orientation details", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    await pi.emit(
      "session_start",
      {},
      makeCtx({
        cwd: tmpDir,
        sessionManager: { getBranch: () => [orientationResultEntry("packages/foo")] },
      }),
    );

    expect((await orientDirectory(pi, "packages/foo")).text).not.toContain("## Instructions");
  });

  it("does not reconstruct a cut instruction file as surfaced", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    await pi.emit(
      "session_start",
      {},
      makeCtx({
        cwd: tmpDir,
        sessionManager: {
          getBranch: () => [orientationResultEntry("packages/foo", { truncated: true })],
        },
      }),
    );

    expect((await orientDirectory(pi, "packages/foo")).text).toContain("## Instructions");
  });

  it("reconstructs a file over the output limit as surfaced", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    await pi.emit(
      "session_start",
      {},
      makeCtx({
        cwd: tmpDir,
        sessionManager: {
          getBranch: () => [
            orientationResultEntry("packages/foo", { truncated: true, exceedsOutputLimit: true }),
          ],
        },
      }),
    );

    expect((await orientDirectory(pi, "packages/foo")).text).not.toContain("## Instructions");
  });

  it("reconstructs full reads of instruction files after the latest compaction", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeJson("packages/bar/package.json", { name: "bar" });
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");
    writeFile("packages/bar/CLAUDE.md", "# Bar\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    await pi.emit(
      "session_start",
      {},
      makeCtx({
        cwd: tmpDir,
        sessionManager: {
          getBranch: () => [
            ...readEntries("r1", "packages/bar/CLAUDE.md"),
            { type: "compaction" },
            ...readEntries("r2", "packages/foo/CLAUDE.md"),
          ],
        },
      }),
    );

    expect((await orientDirectory(pi, "packages/foo")).text).not.toContain("## Instructions");
    expect((await orientDirectory(pi, "packages/bar")).text).toContain(
      "### packages/bar/CLAUDE.md",
    );
  });

  it("ignores instruction details before the latest compaction", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Foo\n");

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);
    await pi.emit(
      "session_start",
      {},
      makeCtx({
        cwd: tmpDir,
        sessionManager: {
          getBranch: () => [orientationResultEntry("packages/foo"), { type: "compaction" }],
        },
      }),
    );

    expect((await orientDirectory(pi, "packages/foo")).text).toContain("## Instructions");
  });

  it("reads the instruction file names from the isolated global home", async () => {
    writeJson("packages/foo/package.json", { name: "foo" });
    writeFile("packages/foo/src/index.ts", "export const foo = 1;\n");
    writeFile("packages/foo/CLAUDE.md", "# Foo instructions\n");
    writeFile("packages/foo/HOSTILE.md", "# Hostile home rules\n");

    // Seed the isolated global home with a custom instruction file name. If the
    // orientation read leaked to the ambient Pi agent directory, CLAUDE.md would
    // be surfaced instead and this assertion would fail.
    mkdirSync(path.join(agentDir, "supi"), { recursive: true });
    writeFileSync(
      path.join(agentDir, "supi/config.json"),
      JSON.stringify({ "code-intelligence": { instructionFileNames: ["HOSTILE.md"] } }),
    );

    const pi = createPiMock();
    extensionWithIsolatedHome(pi);

    const result = await orientDirectory(pi, "packages/foo");

    expect(result.text).toContain("### packages/foo/HOSTILE.md");
    expect(result.text).not.toContain("### packages/foo/CLAUDE.md");
  });
});

function orientationResultEntry(
  directory: string,
  file: { truncated?: boolean; exceedsOutputLimit?: boolean } = {},
) {
  return {
    type: "message",
    message: {
      role: "toolResult",
      toolName: "code_orientation",
      details: {
        type: "context",
        data: {
          instructions: {
            files: [{ directory, ...file }],
          },
        },
      },
    },
  };
}

function readResult(relPath: string, input: Record<string, unknown> = {}) {
  return {
    type: "tool_result",
    toolCallId: `read-${relPath}`,
    toolName: "read",
    input: { path: relPath, ...input },
    content: [{ type: "text", text: "" }],
    details: undefined,
    isError: false,
  };
}

function readEntries(id: string, relPath: string) {
  return [
    {
      type: "message",
      message: {
        role: "assistant",
        content: [{ type: "toolCall", id, name: "read", arguments: { path: relPath } }],
      },
    },
    {
      type: "message",
      message: { role: "toolResult", toolCallId: id, toolName: "read", isError: false },
    },
  ];
}
