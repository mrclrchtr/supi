// Stat stamps, racy-entry hashing, and file-system reads for workspace file-change tracking.

import { createHash } from "node:crypto";
import { type BigIntStats, type Dirent, promises as fs, readFileSync } from "node:fs";
import { isMissingFileError } from "../client/client-file-state.ts";

/**
 * Entries modified this close to their observation can change again without a
 * visible stat difference (coarse timestamps, same-size rewrites). They are
 * re-read or content-hashed on the next pass, as Git does for racy entries.
 */
const RACY_WINDOW_NS = 2_000_000_000n;

export interface FileStamp {
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly ino: bigint;
  /** Content hash, kept only while the stamp is racy. */
  readonly hash?: string;
}

export interface DirectoryStamp {
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly ino: bigint;
  readonly racy: boolean;
}

export function stampFile(stats: BigIntStats, hash: string | null): FileStamp {
  return {
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    ino: stats.ino,
    ...(hash === null ? {} : { hash }),
  };
}

export function stampDirectory(stats: BigIntStats): DirectoryStamp {
  return {
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    ino: stats.ino,
    racy: isRacy(stats),
  };
}

export function sameFileStamp(previous: FileStamp, stats: BigIntStats): boolean {
  return (
    previous.size === stats.size &&
    previous.mtimeNs === stats.mtimeNs &&
    previous.ctimeNs === stats.ctimeNs &&
    previous.ino === stats.ino
  );
}

export function sameDirectoryStamp(previous: DirectoryStamp, stats: BigIntStats): boolean {
  return (
    previous.mtimeNs === stats.mtimeNs &&
    previous.ctimeNs === stats.ctimeNs &&
    previous.ino === stats.ino
  );
}

export function isRacy(stats: BigIntStats): boolean {
  const threshold = BigInt(Date.now()) * 1_000_000n - RACY_WINDOW_NS;
  return stats.mtimeNs >= threshold || stats.ctimeNs >= threshold;
}

export async function hashIfRacy(stats: BigIntStats, filePath: string): Promise<string | null> {
  return isRacy(stats) ? hashFile(filePath) : null;
}

export async function hashFile(filePath: string): Promise<string | null> {
  try {
    return createHash("sha1")
      .update(await fs.readFile(filePath))
      .digest("hex");
  } catch {
    return null;
  }
}

export function hashFileSync(filePath: string): string | null {
  try {
    return createHash("sha1").update(readFileSync(filePath)).digest("hex");
  } catch {
    return null;
  }
}

/** Stat a path: null proves it is missing, undefined means it could not be read. */
export async function statOrNull(filePath: string): Promise<BigIntStats | null | undefined> {
  try {
    return await fs.stat(filePath, { bigint: true });
  } catch (error) {
    return isMissingFileError(error) ? null : undefined;
  }
}

/** Stat and read one directory; a path that is no longer a directory counts as missing. */
export async function readDirectoryListing(
  directory: string,
): Promise<{ stats: BigIntStats; entries: Dirent[] } | "missing" | "unreadable"> {
  const stats = await statOrNull(directory);
  if (stats === undefined) return "unreadable";
  if (stats === null || !stats.isDirectory()) return "missing";
  try {
    return { stats, entries: await fs.readdir(directory, { withFileTypes: true }) };
  } catch (error) {
    return isMissingFileError(error) ? "missing" : "unreadable";
  }
}
