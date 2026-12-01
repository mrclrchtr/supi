import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileToUri } from "@mrclrchtr/supi-core/path";
import { afterEach, describe, expect, it } from "vitest";
import { FileChangeType, type FileEvent } from "../../src/config/types.ts";
import { WorkspaceFileChangeTracker } from "../../src/diagnostics/workspace-file-changes.ts";
import { createAutomaticLspPathPolicy } from "../../src/workspace-path-policy.ts";

let root = "";

afterEach(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true });
  root = "";
});

function writeSource(relativePath: string, text = "export {};\n"): string {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, text);
  return filePath;
}

function createTracker(maxFiles?: number) {
  const batches: FileEvent[][] = [];
  const tracker = new WorkspaceFileChangeTracker({
    root,
    fileTypes: ["ts"],
    policy: createAutomaticLspPathPolicy(root, []),
    ...(maxFiles === undefined ? {} : { maxFiles }),
    onChanges: (events) => batches.push(events),
  });
  return { tracker, batches };
}

function sortedEvents(events: readonly FileEvent[] | undefined): FileEvent[] {
  return [...(events ?? [])].sort((a, b) => a.uri.localeCompare(b.uri));
}

function event(relativePath: string, type: FileChangeType): FileEvent {
  return { uri: fileToUri(path.join(root, relativePath)), type };
}

describe("workspace file change tracker", () => {
  it("reports created, changed, and deleted source files, including whole directories", async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lsp-file-changes-")));
    writeSource("src/kept.ts");
    writeSource("src/edited.ts", "export const a = 1;\n");
    writeSource("src/removed.ts");
    writeSource("gone/one.ts");
    writeSource("gone/nested/two.ts");
    const { tracker, batches } = createTracker();
    await tracker.start();

    writeSource("src/edited.ts", "export const a = 22;\n");
    fs.rmSync(path.join(root, "src/removed.ts"));
    fs.rmSync(path.join(root, "gone"), { recursive: true });
    writeSource("fresh/deep/new.ts");
    writeSource("src/added.ts");
    writeSource("src/notes.md", "not a source file\n");
    writeSource("node_modules/pkg/index.ts");
    await tracker.reconcile();

    expect(batches).toHaveLength(1);
    expect(sortedEvents(batches[0])).toEqual(
      sortedEvents([
        event("src/edited.ts", FileChangeType.Changed),
        event("src/removed.ts", FileChangeType.Deleted),
        event("gone/one.ts", FileChangeType.Deleted),
        event("gone/nested/two.ts", FileChangeType.Deleted),
        event("fresh/deep/new.ts", FileChangeType.Created),
        event("src/added.ts", FileChangeType.Created),
      ]),
    );

    await tracker.reconcile();
    expect(batches).toHaveLength(1);
  });

  it("classifies a reported write as Created once and does not report it again", async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lsp-file-changes-")));
    const existing = writeSource("existing.ts");
    const { tracker, batches } = createTracker();
    await tracker.start();

    const created = writeSource("created.ts");
    writeSource("existing.ts", "export const changed = true;\n");
    expect(tracker.noteWrite(created)).toBe(FileChangeType.Created);
    expect(tracker.noteWrite(existing)).toBe(FileChangeType.Changed);
    expect(tracker.noteWrite(created)).toBe(FileChangeType.Changed);
    await tracker.reconcile();

    expect(batches).toEqual([]);
  });

  it("delivers each pass once when callers overlap", async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lsp-file-changes-")));
    writeSource("first.ts");
    const { tracker, batches } = createTracker();
    await tracker.start();

    writeSource("second.ts");
    await Promise.all([tracker.reconcile(), tracker.reconcile(), tracker.reconcile()]);

    expect(batches).toEqual([[event("second.ts", FileChangeType.Created)]]);
  });

  it("stops reporting when the workspace exceeds the file limit", async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lsp-file-changes-")));
    writeSource("one.ts");
    const { tracker, batches } = createTracker(2);
    await tracker.start();

    writeSource("two.ts");
    writeSource("three.ts");
    await tracker.reconcile();
    writeSource("four.ts");
    await tracker.reconcile();

    expect(tracker.status).toBe("limited");
    expect(batches).toEqual([]);
  });
});
