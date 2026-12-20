// supi-core spill domain — create-only temp files for full tool output (#597).
//
// SuPi never deletes spill files. Instead, it writes few of them: one private base directory per
// user, content-addressed names, and reuse for identical content. The OS temp purge owns their
// lifetime, so paths returned to the model stay readable for the session. Callers must not
// delete a returned path either: other sessions and processes share it for identical content.

import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type TruncationResult,
  truncateHead,
} from "@earendil-works/pi-coding-agent";

/** Clip a tool preview to a UTF-16 code unit budget without splitting a surrogate pair. */
export function clipUtf16Prefix(text: string, limit: number): string {
  if (text.length <= limit) return text;
  // In Unicode mode a complete pair matches as one code point, not a surrogate.
  return text.slice(0, Math.max(0, limit)).replace(/\p{Surrogate}$/u, "");
}

/** Input for {@link writeSpillFile}. */
export interface SpillFileOptions {
  /** Producer id used as sub-directory, e.g. `"agent"`. Lowercase letters, digits, and dashes. */
  owner: string;
  /** Descriptive file name, e.g. `"snapshot.md"`. The content hash is inserted before the extension. */
  name: string;
  /** Full content to persist: text (written as UTF-8) or raw bytes. */
  content: string | Uint8Array;
}

const SEGMENT = /^[a-z0-9][a-z0-9-]*$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Persist full output that did not fit inline and return its absolute path.
 *
 * Layout: `$TMPDIR/supi-<uid>/<owner>/<stem>-<sha256 prefix><ext>`. Identical content maps to the
 * same file, which is reused. Both directories must be real directories owned by the current
 * user without group/other access; otherwise the file falls back to a fresh `mkdtemp`
 * directory, as before. Files are created with mode `0600` and published atomically by rename.
 */
export function writeSpillFile({ owner, name, content }: SpillFileOptions): string {
  if (!SEGMENT.test(owner)) throw new Error(`Invalid spill owner: ${owner}`);
  if (!FILE_NAME.test(name)) throw new Error(`Invalid spill file name: ${name}`);
  const extension = extname(name);
  const stem = name.slice(0, name.length - extension.length);
  const hash = createHash("sha256").update(content).digest("hex").slice(0, 32);
  const fileName = `${stem}-${hash}${extension}`;

  const directory = privateSpillDirectory(owner);
  if (!directory) {
    const fallback = join(mkdtempSync(join(tmpdir(), `supi-${owner}-`)), fileName);
    writeFileSync(fallback, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    return fallback;
  }

  const target = join(directory, fileName);
  if (isRegularFile(target)) return target;
  const staging = join(directory, `.${fileName}.${process.pid}.${randomBytes(4).toString("hex")}`);
  writeFileSync(staging, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
  // Atomic publish; a concurrent writer of the same hash replaces it with identical bytes.
  renameSync(staging, target);
  return target;
}

/** Return the validated private spill directory for `owner`, or undefined when it is unsafe. */
function privateSpillDirectory(owner: string): string | undefined {
  const uid = process.getuid?.();
  const base = join(tmpdir(), uid === undefined ? "supi" : `supi-${uid}`);
  if (!ensurePrivateDirectory(base, uid)) return undefined;
  const directory = join(base, owner);
  return ensurePrivateDirectory(directory, uid) ? directory : undefined;
}

/**
 * Create `path` with mode `0700` if missing, then accept it only when it is a real directory
 * (not a symlink) owned by `uid` with no group/other permissions. Never modifies or removes an
 * existing entry. Ownership and mode checks are skipped where POSIX ids are unavailable.
 */
function ensurePrivateDirectory(path: string, uid: number | undefined): boolean {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return false;
  }
  try {
    const stats = lstatSync(path);
    if (!stats.isDirectory() || stats.isSymbolicLink()) return false;
    if (uid === undefined) return true;
    return stats.uid === uid && (stats.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** Input for {@link truncateHeadToSpill}. */
export interface TruncateHeadToSpillOptions {
  /** Spill producer id, as in {@link SpillFileOptions.owner}. */
  owner: string;
  /** Spill file name, as in {@link SpillFileOptions.name}. */
  name: string;
  /** Maximum lines of the returned text, notice included. Default: Pi's `DEFAULT_MAX_LINES`. */
  maxLines?: number;
  /** Maximum UTF-8 bytes of the returned text, notice included. Default: Pi's `DEFAULT_MAX_BYTES`. */
  maxBytes?: number;
}

/** Result of {@link truncateHeadToSpill}. */
export interface HeadToSpillResult {
  /** Content unchanged, or its head followed by a continuation notice. */
  text: string;
  /** Whether the content was cut. */
  truncated: boolean;
  /**
   * Pi's head truncation of the content. When cut, it reflects the limits left after the notice
   * reserve; for a cut inside the first line it reports no output lines, although `text` shows
   * the start of that line.
   */
  truncation: TruncationResult;
  /** 1-based line of the spill file where the omitted part starts; set when cut. */
  nextOffset?: number;
  /** Spill file with the complete content; set when cut and the write succeeded. */
  fullOutputPath?: string;
  /** Error of a failed spill write. `text` then says the full output could not be saved. */
  spillError?: unknown;
}

/** Continuation sentence in the wording of Pi's `read` notice, for a spill file. */
export function readContinuation(nextOffset: number): string {
  return `Use read with offset=${nextOffset} to continue.`;
}

/**
 * Keep the head of `content` within the line and byte limits and spill the complete content.
 *
 * Built on Pi's `truncateHead`, which cuts at line boundaries. When the content is cut, it is
 * written with {@link writeSpillFile}, and the returned text ends with a notice that names the
 * file and the `read` offset of the first omitted line, so a reader continues without reading
 * the shown part again. The notice counts against both limits. A first line longer than the
 * byte limit is cut inside the line; the notice then continues at line 1, or, when that line is
 * also too long for Pi's `read`, names a `tail -c` command that continues after the shown bytes.
 *
 * A failed spill write does not throw: the notice then says that the full output could not be
 * saved, and `spillError` holds the error, so the caller decides whether that is fatal.
 */
export function truncateHeadToSpill(
  content: string,
  options: TruncateHeadToSpillOptions,
): HeadToSpillResult {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const whole = truncateHead(content, { maxLines, maxBytes });
  if (!whole.truncated) return { text: content, truncated: false, truncation: whole };

  let fullOutputPath: string | undefined;
  let spillError: unknown;
  try {
    fullOutputPath = writeSpillFile({ owner: options.owner, name: options.name, content });
  } catch (error) {
    spillError = error;
  }

  const total = whole.totalLines;
  // Pi's `read` cannot show a first line beyond its byte limit; continue that line by bytes.
  const firstLineBytes = Buffer.byteLength(content.split("\n", 1)[0] ?? "", "utf8");
  const byteContinuation = firstLineBytes > DEFAULT_MAX_BYTES;
  const notice = (shown: number | "partial", nextOffset: number, shownBytes = 0): string => {
    const range = shown === "partial" ? "the start of line 1" : `lines 1-${shown}`;
    const next =
      shown === "partial" && byteContinuation
        ? `Line 1 exceeds the read limit; use bash: tail -c +${shownBytes + 1} ${fullOutputPath} | head -c ${DEFAULT_MAX_BYTES}`
        : readContinuation(nextOffset);
    const rest = fullOutputPath
      ? `Full output: ${fullOutputPath}. ${next}`
      : "The full output could not be saved.";
    return `\n\n[Showing ${range} of ${total}. ${rest}]`;
  };
  // Upper bound: shown lines, the next offset, and shown bytes never exceed the totals.
  const reserve = Math.max(
    Buffer.byteLength(notice(total, total), "utf8"),
    Buffer.byteLength(notice("partial", 1, whole.totalBytes), "utf8"),
  );
  const truncation = truncateHead(content, {
    maxLines: Math.max(1, maxLines - 2),
    maxBytes: Math.max(0, maxBytes - reserve),
  });

  let text: string;
  let nextOffset: number;
  if (truncation.outputLines > 0) {
    nextOffset = truncation.outputLines + 1;
    text = `${truncation.content}${notice(truncation.outputLines, nextOffset)}`;
  } else {
    nextOffset = 1;
    const head = byteHead(content, Math.max(0, maxBytes - reserve));
    text = `${head}${notice("partial", nextOffset, Buffer.byteLength(head, "utf8"))}`;
  }
  return {
    text,
    truncated: true,
    truncation,
    nextOffset,
    ...(fullOutputPath ? { fullOutputPath } : {}),
    ...(spillError === undefined ? {} : { spillError }),
  };
}

/** Longest prefix of `text` within `maxBytes` UTF-8 bytes that does not split a character. */
function byteHead(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  let end = maxBytes;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}
