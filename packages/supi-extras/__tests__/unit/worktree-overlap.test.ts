import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiMock, getHandlerOrThrow, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import worktreeOverlap, {
  parseWorktreeBehind,
  readWorktreeBehind,
} from "../../src/worktree-overlap.ts";

describe("parseWorktreeBehind", () => {
  it("reads the devkit JSON contract and rejects other output", () => {
    expect(
      parseWorktreeBehind(
        '{"behind":2,"overlap":[{"commit":"abc","subject":"feat: x","files":["a.ts"]}]}',
      ),
    ).toEqual({ behind: 2, overlap: [{ commit: "abc", subject: "feat: x", files: ["a.ts"] }] });
    expect(parseWorktreeBehind("✗ Unknown option '--json'")).toBeNull();
    expect(parseWorktreeBehind('{"behind":1,"overlap":[{"commit":"abc"}]}')).toBeNull();
  });
});

describe("worktree overlap notice", () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "supi-overlap-"));
    execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "ignore" });
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  /** Install a fake repository-local devkit that prints `out.json` from the repository root. */
  function installDevkit(): void {
    const bin = join(repo, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    const devkit = join(bin, "devkit");
    writeFileSync(devkit, '#!/bin/sh\ncat "$(dirname "$0")/../../out.json"\n');
    chmodSync(devkit, 0o755);
  }

  function devkitReports(behind: number, overlap: unknown[]): void {
    writeFileSync(join(repo, "out.json"), JSON.stringify({ behind, overlap }));
  }

  function setup() {
    const pi = createPiMock();
    worktreeOverlap(pi);
    const ctx = makeCtx({ cwd: repo });
    const prompt = () => getHandlerOrThrow(pi, "before_agent_start")({}, ctx);
    const compact = () => getHandlerOrThrow(pi, "session_compact")({}, ctx);
    return { prompt, compact };
  }

  const featA = { commit: "a".repeat(40), subject: "feat: a", files: ["src/a.ts"] };

  it("stays silent without a repository-local devkit", async () => {
    expect(await readWorktreeBehind(repo)).toBeNull();
    expect(await setup().prompt()).toBeUndefined();
  });

  it("stays silent when main is behind without overlap", async () => {
    installDevkit();
    devkitReports(3, []);
    expect(await setup().prompt()).toBeUndefined();
  });

  it("reports new overlap once, again when it grows, and again after compaction", async () => {
    installDevkit();
    devkitReports(1, [featA]);
    const { prompt, compact } = setup();

    const first = (await prompt()) as { message: { content: string; details: unknown } };
    expect(first.message.content).toContain("aaaaaaaaaa feat: a: src/a.ts");
    expect(first.message.details).toEqual({ behind: 1, overlap: [featA] });
    expect(first.message.content).toContain("git rebase main");
    expect(await prompt()).toBeUndefined();

    devkitReports(1, [{ ...featA, files: ["src/a.ts", "src/b.ts"] }]);
    const grown = (await prompt()) as { message: { content: string } };
    expect(grown.message.content).toContain("src/a.ts, src/b.ts");

    await compact();
    expect(await prompt()).toBeDefined();
  });
});
