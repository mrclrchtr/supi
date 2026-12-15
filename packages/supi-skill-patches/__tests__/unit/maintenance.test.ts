import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  normalizePatchText,
  validatePatchBundle,
  writeCombinedPatch,
} from "../../src/patch-bundle.ts";
import { validateSkillMirror } from "../../src/skill-mirror.ts";

describe("skill patch maintenance", () => {
  it("normalizes patch text to match the repo whitespace hook", () => {
    expect(
      normalizePatchText("diff --git a/f b/f\nindex 1..2 100644\n@@ -1 +1 @@\n-a \n+a\n \n"),
    ).toBe("diff --git a/f b/f\nindex 1..2 100644\n@@ -1 +1 @@\n-a\n+a\n\n");
    // Stable across repeated calls: composing regenerates identical bytes.
    expect(normalizePatchText(normalizePatchText(" a \nb \n"))).toBe(
      normalizePatchText(" a \nb \n"),
    );
  });

  it("repairs dirty fragments without rewriting canonical files or changing the patch hash", ({
    onTestFinished,
  }) => {
    const root = mkdtempSync(join(tmpdir(), "skill-patches-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "files"));
    const dirty = join(root, "files", "a.patch");
    const clean = join(root, "files", "b.patch");
    const combined = join(root, "combined.patch");
    writeFileSync(dirty, "+a \n");
    writeFileSync(clean, "+b\n");
    writeFileSync(combined, "+a\n+b\n");
    for (const path of [clean, combined]) utimesSync(path, 1000, 1000);

    expect(validatePatchBundle(root)).toEqual([expect.stringContaining("a.patch")]);
    expect(readFileSync(dirty, "utf8")).toBe("+a \n");
    writeCombinedPatch(root);
    expect(readFileSync(dirty, "utf8")).toBe("+a\n");
    expect(validatePatchBundle(root)).toEqual([]);
    for (const path of [clean, combined]) expect(statSync(path).mtimeMs).toBe(1_000_000);
  });

  it("keeps the combined pnpm patch equal to its per-file fragments", () => {
    expect(validatePatchBundle()).toEqual([]);
  });

  it("keeps root skills synchronized with the patched dependency", () => {
    expect(validateSkillMirror()).toEqual([]);
  });
});
