import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { walkFiles } from "./file-walk.ts";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const patchRoot = join(packageRoot, "patches", "mattpocock-skills");
const filesRoot = join(patchRoot, "files");
const combinedPath = join(patchRoot, "combined.patch");

/** Strip trailing whitespace from every patch line, matching the repo's whitespace hook. */
export function normalizePatchText(text: string): string {
  const lines = text.split(/\r?\n/u);
  if (lines.at(-1) === "") lines.pop();
  return `${lines.map((line) => line.replace(/[ \t]+$/u, "")).join("\n")}\n`;
}

/** Keep validation read-only and use the same canonical bytes for fragments and pnpm's hash. */
function composePatch(root: string) {
  const directory = join(root, "files");
  const files = existsSync(directory) ? walkFiles(directory) : [];
  const changes: { path: string; text: string }[] = [];
  let patch = "";
  for (const path of files) {
    if (!path.endsWith(".patch")) continue;
    const source = readFileSync(path, "utf8");
    const text = normalizePatchText(source);
    if (source !== text) changes.push({ path, text });
    patch += text;
  }
  return { changes, patch };
}

/** Normalize changed fragments and update the pnpm patch, removing it if no fragments exist. */
export function writeCombinedPatch(root = patchRoot): void {
  const { changes, patch } = composePatch(root);
  for (const { path, text } of changes) writeFileSync(path, text);
  const target = join(root, "combined.patch");
  if (patch.length === 0) {
    rmSync(target, { force: true });
  } else if (!existsSync(target) || readFileSync(target, "utf8") !== patch) {
    writeFileSync(target, patch);
  }
}

function fragmentPath(chunk: string): string {
  const match = /^diff --git a\/(\S+) b\/(\S+)$/m.exec(chunk);
  if (!match || match[1] !== match[2]) {
    throw new Error("Each patch fragment must change exactly one existing file");
  }
  const sourcePath = match[2];
  if (sourcePath.split("/").includes("..")) throw new Error(`Unsafe patch path: ${sourcePath}`);
  return join(filesRoot, `${sourcePath}.patch`);
}

/** Split the current pnpm patch into one fragment for each changed upstream file. */
export function splitCombinedPatch(): void {
  const combined = normalizePatchText(readFileSync(combinedPath, "utf8"));
  const starts = Array.from(combined.matchAll(/^diff --git /gm), (match) => match.index);
  if (starts.length === 0 || starts[0] !== 0) throw new Error("Combined patch has no file diffs");
  const entries = starts.map((start, index) => {
    const chunk = combined.slice(start, starts[index + 1] ?? combined.length);
    return { chunk, path: fragmentPath(chunk) };
  });
  if (new Set(entries.map((entry) => entry.path)).size !== entries.length) {
    throw new Error("Combined patch contains duplicate file diffs");
  }

  rmSync(filesRoot, { recursive: true, force: true });
  for (const entry of entries) {
    mkdirSync(dirname(entry.path), { recursive: true });
    writeFileSync(entry.path, entry.chunk);
  }
}

/** Return errors when the checked-in pnpm patch differs from its fragments. */
export function validatePatchBundle(root = patchRoot): string[] {
  const errors: string[] = [];
  const { changes, patch: expected } = composePatch(root);
  for (const { path } of changes) {
    errors.push(
      `Patch fragment has trailing whitespace: ${relative(packageRoot, path).split(sep).join("/")} — run pnpm skills:patches:compose after editing fragments.`,
    );
  }
  const combinedPath = join(root, "combined.patch");
  if (!existsSync(combinedPath)) {
    return expected.length === 0
      ? errors
      : [...errors, `Missing ${relative(packageRoot, combinedPath).split(sep).join("/")}`];
  }
  const actual = readFileSync(combinedPath, "utf8");
  if (normalizePatchText(actual) !== actual) {
    errors.push(`Combined patch has trailing whitespace — run pnpm skills:patches:compose.`);
  }
  if (actual !== expected && expected.length > 0) {
    errors.push(
      `Patch fragments do not match ${relative(packageRoot, combinedPath).split(sep).join("/")}`,
    );
  }
  return errors;
}
