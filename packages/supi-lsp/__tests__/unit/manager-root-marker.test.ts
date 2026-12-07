import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LspConfig } from "../../src/config/types.ts";
import { LspManager } from "../../src/manager/manager.ts";

const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
  tmpDirs.length = 0;
});

function makeProject(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "supi-lsp-marker-")));
  tmpDirs.push(dir);
  return dir;
}

function writeFile(root: string, relativePath: string): string {
  const filePath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "select 1;\n");
  return filePath;
}

const config = (requireRootMarker: boolean): LspConfig => ({
  servers: {
    sql: {
      command: "node",
      args: [],
      fileTypes: ["sql"],
      rootMarkers: ["sql.marker"],
      requireRootMarker,
    },
  },
});

describe("LspManager marker-required routes", () => {
  it("routes a file only inside a tree that contains a root marker", () => {
    const root = makeProject();
    const unmarked = writeFile(root, "scripts/seed.sql");
    const marked = writeFile(root, "db/schema/tables.sql");
    writeFile(root, "db/sql.marker");
    const manager = new LspManager(config(true), root);

    expect(manager.hasConfiguredServerForFile(unmarked)).toBe(false);
    expect(manager.canServeFile(unmarked)).toBe(false);
    expect(manager.hasConfiguredServerForFile(marked)).toBe(true);
    expect(manager.canServeFile(marked)).toBe(true);
  });

  it("falls back to the session root when the marker is optional", () => {
    const root = makeProject();
    const unmarked = writeFile(root, "scripts/seed.sql");
    const manager = new LspManager(config(false), root);

    expect(manager.canServeFile(unmarked)).toBe(true);
  });
});
