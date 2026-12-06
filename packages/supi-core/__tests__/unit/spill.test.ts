import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { truncateHeadToSpill, writeSpillFile } from "../../src/spill.ts";

const uid = process.getuid?.();
const posix = uid !== undefined;
let originalTmpdir: string | undefined;
let root: string;

beforeEach(() => {
  originalTmpdir = process.env.TMPDIR;
  root = mkdtempSync(join(tmpdir(), "spill-test-"));
  process.env.TMPDIR = root;
});

afterEach(() => {
  if (originalTmpdir === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = originalTmpdir;
});

describe("writeSpillFile", () => {
  it("keeps every spill under one private SuPi directory and reuses identical content", () => {
    const first = writeSpillFile({ owner: "agent", name: "batch-output.md", content: "same" });
    const again = writeSpillFile({ owner: "agent", name: "batch-output.md", content: "same" });
    const other = writeSpillFile({ owner: "agent", name: "batch-output.md", content: "other" });

    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(readFileSync(first, "utf8")).toBe("same");
    expect(readFileSync(other, "utf8")).toBe("other");
    expect(dirname(first)).toBe(join(root, posix ? `supi-${uid}` : "supi", "agent"));
    expect(first.endsWith(".md")).toBe(true);
    if (posix) {
      expect(statSync(first).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(dirname(first))).mode & 0o777).toBe(0o700);
    }
  });

  it.runIf(posix)("falls back to a fresh directory when the base is a symlink", () => {
    const elsewhere = mkdtempSync(join(root, "elsewhere-"));
    symlinkSync(elsewhere, join(root, `supi-${uid}`));

    const path = writeSpillFile({ owner: "agent", name: "batch-output.md", content: "x" });

    expect(path.startsWith(elsewhere)).toBe(false);
    expect(path.startsWith(join(root, "supi-agent-"))).toBe(true);
    expect(readFileSync(path, "utf8")).toBe("x");
  });

  it.runIf(posix)("falls back when the base is accessible to group or others", () => {
    const base = join(root, `supi-${uid}`);
    mkdirSync(base);
    chmodSync(base, 0o777);

    const path = writeSpillFile({ owner: "agent", name: "batch-output.md", content: "x" });

    expect(path.startsWith(base)).toBe(false);
    expect(statSync(base).mode & 0o777).toBe(0o777);
  });

  it("rejects owners and names that could escape the spill directory", () => {
    expect(() => writeSpillFile({ owner: "../x", name: "a.md", content: "" })).toThrow();
    expect(() => writeSpillFile({ owner: "agent", name: "../a.md", content: "" })).toThrow();
  });
});

describe("truncateHeadToSpill", () => {
  const options = { owner: "agent", name: "task-output.md" };

  it("returns content within the limits unchanged and writes no file", () => {
    const result = truncateHeadToSpill("one\ntwo", { ...options, maxBytes: 100 });
    expect(result).toMatchObject({ text: "one\ntwo", truncated: false });
    expect(result.fullOutputPath).toBeUndefined();
  });

  it("keeps whole lines within the limits, notice included, and names the next read offset", () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i + 1} ${"x".repeat(40)}`);
    const content = lines.join("\n");

    const result = truncateHeadToSpill(content, { ...options, maxBytes: 4_000 });

    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(4_000);
    const path = result.fullOutputPath as string;
    expect(readFileSync(path, "utf8")).toBe(content);
    const next = result.nextOffset as number;
    expect(result.text).toBe(
      `${lines.slice(0, next - 1).join("\n")}\n\n[Showing lines 1-${next - 1} of 200. Full output: ${path}. Use read with offset=${next} to continue.]`,
    );
  });

  it("counts the notice against the line limit", () => {
    const content = Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n");
    const result = truncateHeadToSpill(content, { ...options, maxLines: 10 });
    expect(result.text.split("\n")).toHaveLength(10);
    expect(result.nextOffset).toBe(9);
  });

  it("cuts an over-long first line inside the line and continues at line 1", () => {
    const content = `${"é".repeat(3_000)}\nsecond`;
    const result = truncateHeadToSpill(content, { ...options, maxBytes: 2_000 });
    expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(2_000);
    expect(result.text).toMatch(
      /^é+\n\n\[Showing the start of line 1 of 2\. .*offset=1 to continue\.\]$/,
    );
    expect(result.nextOffset).toBe(1);
  });

  it("continues a first line too long for read with a byte command", () => {
    const content = `${"a".repeat(60_000)}\nsecond`;
    const result = truncateHeadToSpill(content, options);
    const shown = result.text.slice(0, result.text.indexOf("\n\n["));
    expect(Buffer.byteLength(result.text, "utf8")).toBeLessThanOrEqual(50 * 1024);
    expect(result.text).toContain(
      `use bash: tail -c +${shown.length + 1} ${result.fullOutputPath} | head -c ${50 * 1024}]`,
    );
  });

  it("reports a failed spill write without throwing", () => {
    const blocked = join(root, "blocked");
    mkdirSync(blocked);
    process.env.TMPDIR = join(blocked, "missing", "deeper");
    const content = Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n");

    const result = truncateHeadToSpill(content, { ...options, maxLines: 10 });

    expect(result.truncated).toBe(true);
    expect(result.fullOutputPath).toBeUndefined();
    expect(result.spillError).toBeDefined();
    expect(result.text).toMatch(
      /\[Showing lines 1-8 of 50\. The full output could not be saved\.\]$/,
    );
  });
});
