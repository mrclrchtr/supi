// Client-side detection of source-file changes that bypass the write tools.
//
// LSP expects the client to watch files and report them through
// `workspace/didChangeWatchedFiles`. Agents often change files through shell
// commands (`sed -i`, scripts, `git checkout`), and several servers do not
// watch the disk themselves (TypeScript 7 on Linux, pyright without client
// registrations). This tracker compares a stat snapshot of the automatic
// source inventory on demand and reports Created, Changed, and Deleted events.

import { createHash } from "node:crypto";
import { type BigIntStats, type Dirent, promises as fs, readFileSync, statSync } from "node:fs";
import * as path from "node:path";
import { fileToUri } from "@mrclrchtr/supi-core/path";
import { isMissingFileError } from "../client/client-file-state.ts";
import { FileChangeType, type FileEvent } from "../config/types.ts";
import type { AutomaticLspPathPolicy } from "../workspace-path-policy.ts";
import { MAX_SOURCE_INVENTORY_FILES } from "./workspace-sources.ts";

/**
 * Entries modified this close to their observation can change again without a
 * visible stat difference (coarse timestamps, same-size rewrites). They are
 * re-read or content-hashed on the next pass, as Git does for racy entries.
 */
const RACY_WINDOW_NS = 2_000_000_000n;
const STAT_CONCURRENCY = 64;

interface FileStamp {
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly ino: bigint;
  /** Content hash, kept only while the stamp is racy. */
  readonly hash?: string;
}

interface DirectoryStamp {
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly ino: bigint;
  readonly racy: boolean;
}

/** Inputs for one workspace file-change tracker. */
export interface WorkspaceFileChangeTrackerOptions {
  readonly root: string;
  readonly fileTypes: readonly string[];
  readonly policy: AutomaticLspPathPolicy;
  /** Inventory size above which tracking stops. Defaults to the source inventory limit. */
  readonly maxFiles?: number;
  /** Receives the non-empty events of each pass exactly once. */
  readonly onChanges: (events: FileEvent[]) => void;
}

/** Tracker state; `limited` and `disposed` never report events. */
export type WorkspaceFileChangeTrackerStatus = "unstarted" | "tracking" | "limited" | "disposed";

/**
 * Detect source-file changes in one workspace by comparing stat snapshots.
 *
 * `start()` records the baseline. Each `reconcile()` stats known directories
 * and files, re-reads only directories whose stamp changed, and delivers the
 * file events since the previous pass to `onChanges`. Concurrent calls are
 * serialized; a call made during a running pass waits for a following pass so
 * it observes every change made before the call.
 */
export class WorkspaceFileChangeTracker {
  readonly #root: string;
  readonly #extensions: ReadonlySet<string>;
  readonly #policy: AutomaticLspPathPolicy;
  readonly #maxFiles: number;
  readonly #onChanges: (events: FileEvent[]) => void;
  readonly #files = new Map<string, FileStamp>();
  readonly #directories = new Map<string, DirectoryStamp>();
  #status: WorkspaceFileChangeTrackerStatus = "unstarted";
  #baseline: Promise<void> | null = null;
  #running: Promise<void> | null = null;
  #queued: Promise<void> | null = null;

  constructor(options: WorkspaceFileChangeTrackerOptions) {
    this.#root = path.resolve(options.root);
    this.#extensions = new Set(
      options.fileTypes.map((fileType) => fileType.replace(/^\./, "").toLowerCase()),
    );
    this.#policy = options.policy;
    this.#maxFiles = options.maxFiles ?? MAX_SOURCE_INVENTORY_FILES;
    this.#onChanges = options.onChanges;
  }

  get status(): WorkspaceFileChangeTrackerStatus {
    return this.#status;
  }

  /** Record the baseline snapshot once. Later calls return the same promise. */
  start(): Promise<void> {
    this.#baseline ??= this.#scanDirectory(this.#root, null).then(
      () => {
        if (this.#status === "unstarted") this.#status = "tracking";
      },
      () => {
        this.#stopTracking("limited");
      },
    );
    return this.#baseline;
  }

  /** Deliver the source-file events since the previous pass; resolves once delivered. */
  reconcile(): Promise<void> {
    if (this.#queued !== null) return this.#queued;
    if (this.#running === null) {
      this.#running = this.#runPass().finally(() => {
        this.#running = null;
      });
      return this.#running;
    }
    const queued = this.#running
      .catch(() => {})
      .then(() => {
        this.#queued = null;
        return this.reconcile();
      });
    this.#queued = queued;
    return queued;
  }

  /**
   * Classify a known write and record its stamp so the next pass does not
   * report it again. Returns Created for a tracked source path that the
   * snapshot did not contain, otherwise Changed.
   */
  noteWrite(filePath: string): FileChangeType {
    const resolved = path.resolve(filePath);
    if (this.#status !== "tracking" || !this.#isTrackedSourcePath(resolved)) {
      return FileChangeType.Changed;
    }
    const known = this.#files.has(resolved);
    try {
      const stats = statSync(resolved, { bigint: true });
      if (stats.isFile()) {
        this.#files.set(resolved, stampFile(stats, isRacy(stats) ? hashFileSync(resolved) : null));
      }
    } catch {
      // A failed stat leaves the snapshot to the next reconcile pass.
    }
    return known ? FileChangeType.Changed : FileChangeType.Created;
  }

  /** Stop tracking and release the snapshot. */
  dispose(): void {
    this.#stopTracking("disposed");
  }

  async #runPass(): Promise<void> {
    await this.start();
    if (this.#status !== "tracking") return;
    const events: FileEvent[] = [];
    try {
      await this.#reconcileDirectories(events);
      await this.#reconcileFiles(events);
    } catch (error) {
      if (!(error instanceof InventoryLimitError)) throw error;
      this.#stopTracking("limited");
      return;
    }
    if (this.#status === "tracking" && events.length > 0) this.#onChanges(events);
  }

  async #reconcileDirectories(events: FileEvent[]): Promise<void> {
    // Scans insert parents before children, so a removed parent drops its subtree first.
    const directories = [...this.#directories.keys()];
    for (const directory of directories) {
      const previous = this.#directories.get(directory);
      if (!previous) continue;
      const stats = await statOrNull(directory);
      if (stats === undefined) continue;
      if (!stats?.isDirectory()) {
        this.#removeSubtree(directory, events);
        continue;
      }
      if (!previous.racy && sameDirectoryStamp(previous, stats)) continue;
      await this.#scanDirectory(directory, events);
    }
  }

  async #reconcileFiles(events: FileEvent[]): Promise<void> {
    const files = [...this.#files.entries()];
    await forEachLimited(files, STAT_CONCURRENCY, async ([filePath, previous]) => {
      const change = await this.#compareFile(filePath, previous);
      if (change !== null) events.push(fileEvent(filePath, change));
    });
  }

  /** Update one known file's stamp and return its change, or null when unchanged. */
  async #compareFile(filePath: string, previous: FileStamp): Promise<FileChangeType | null> {
    const stats = await statOrNull(filePath);
    // Unreadable files keep their stamp; a concurrent noteWrite already updated it.
    if (stats === undefined || this.#files.get(filePath) !== previous) return null;
    if (!stats?.isFile()) {
      this.#files.delete(filePath);
      return FileChangeType.Deleted;
    }
    if (!sameFileStamp(previous, stats)) {
      this.#files.set(filePath, stampFile(stats, await hashIfRacy(stats, filePath)));
      return FileChangeType.Changed;
    }
    if (previous.hash === undefined) return null;
    const hash = await hashFile(filePath);
    // Keep the hash only while the stamp can still hide a rewrite.
    this.#files.set(filePath, stampFile(stats, isRacy(stats) ? hash : null));
    return hash !== null && hash !== previous.hash ? FileChangeType.Changed : null;
  }

  /**
   * Read one directory and record its eligible children. With `events`, new
   * entries report Created and vanished entries report Deleted; the baseline
   * pass passes null and reports nothing.
   */
  async #scanDirectory(directory: string, events: FileEvent[] | null): Promise<void> {
    const listing = await readDirectoryListing(directory);
    // An unreadable directory keeps its previous children until it can be read.
    if (listing === "unreadable") return;
    if (listing === "missing") {
      if (events) this.#removeSubtree(directory, events);
      return;
    }
    this.#directories.set(directory, stampDirectory(listing.stats));

    const present = new Set<string>();
    const newFiles: string[] = [];
    for (const entry of listing.entries) {
      const entryPath = path.join(directory, entry.name);
      const kind = this.#entryKind(entry, entryPath);
      if (kind === null) continue;
      present.add(entryPath);
      if (kind === "directory" && !this.#directories.has(entryPath)) {
        await this.#scanDirectory(entryPath, events);
      } else if (kind === "file" && !this.#files.has(entryPath)) {
        newFiles.push(entryPath);
      }
    }
    this.#removeVanishedChildren(directory, present, events);
    await this.#addFiles(newFiles, events);
  }

  /** Classify a directory entry as a tracked directory, a tracked source file, or neither. */
  #entryKind(entry: Dirent, entryPath: string): "directory" | "file" | null {
    if (entry.isDirectory()) {
      return this.#directories.has(entryPath) || this.#policy.isEligible(entryPath, "directory")
        ? "directory"
        : null;
    }
    if (!entry.isFile() && !entry.isSymbolicLink()) return null;
    if (!this.#hasTrackedExtension(entryPath)) return null;
    // Known files passed the policy before; skip the repeated ignore-rule match.
    return this.#files.has(entryPath) || this.#policy.isEligible(entryPath, "file") ? "file" : null;
  }

  async #addFiles(filePaths: readonly string[], events: FileEvent[] | null): Promise<void> {
    if (this.#files.size + filePaths.length > this.#maxFiles) throw new InventoryLimitError();
    await forEachLimited(filePaths, STAT_CONCURRENCY, async (filePath) => {
      const stats = await statOrNull(filePath);
      if (!stats?.isFile() || this.#files.has(filePath)) return;
      this.#files.set(filePath, stampFile(stats, await hashIfRacy(stats, filePath)));
      events?.push(fileEvent(filePath, FileChangeType.Created));
    });
  }

  #removeVanishedChildren(
    directory: string,
    present: ReadonlySet<string>,
    events: FileEvent[] | null,
  ): void {
    for (const filePath of [...this.#files.keys()]) {
      if (path.dirname(filePath) !== directory || present.has(filePath)) continue;
      this.#files.delete(filePath);
      events?.push(fileEvent(filePath, FileChangeType.Deleted));
    }
    for (const child of [...this.#directories.keys()]) {
      if (path.dirname(child) !== directory || present.has(child)) continue;
      this.#removeSubtree(child, events);
    }
  }

  #removeSubtree(directory: string, events: FileEvent[] | null): void {
    const prefix = directory + path.sep;
    for (const filePath of [...this.#files.keys()]) {
      if (!filePath.startsWith(prefix)) continue;
      this.#files.delete(filePath);
      events?.push(fileEvent(filePath, FileChangeType.Deleted));
    }
    for (const child of [...this.#directories.keys()]) {
      if (child === directory || child.startsWith(prefix)) this.#directories.delete(child);
    }
  }

  #isTrackedSourcePath(filePath: string): boolean {
    const relative = path.relative(this.#root, filePath);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return false;
    return this.#hasTrackedExtension(filePath) && this.#policy.isEligible(filePath, "file");
  }

  #hasTrackedExtension(filePath: string): boolean {
    return this.#extensions.has(path.extname(filePath).slice(1).toLowerCase());
  }

  #stopTracking(status: "limited" | "disposed"): void {
    if (this.#status === "disposed") return;
    this.#status = status;
    this.#files.clear();
    this.#directories.clear();
  }
}

class InventoryLimitError extends Error {}

function fileEvent(filePath: string, type: FileChangeType): FileEvent {
  return { uri: fileToUri(filePath), type };
}

function stampFile(stats: BigIntStats, hash: string | null): FileStamp {
  return {
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    ino: stats.ino,
    ...(hash === null ? {} : { hash }),
  };
}

function stampDirectory(stats: BigIntStats): DirectoryStamp {
  return {
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    ino: stats.ino,
    racy: isRacy(stats),
  };
}

function sameFileStamp(previous: FileStamp, stats: BigIntStats): boolean {
  return (
    previous.size === stats.size &&
    previous.mtimeNs === stats.mtimeNs &&
    previous.ctimeNs === stats.ctimeNs &&
    previous.ino === stats.ino
  );
}

function sameDirectoryStamp(previous: DirectoryStamp, stats: BigIntStats): boolean {
  return (
    previous.mtimeNs === stats.mtimeNs &&
    previous.ctimeNs === stats.ctimeNs &&
    previous.ino === stats.ino
  );
}

function isRacy(stats: BigIntStats): boolean {
  const threshold = BigInt(Date.now()) * 1_000_000n - RACY_WINDOW_NS;
  return stats.mtimeNs >= threshold || stats.ctimeNs >= threshold;
}

async function hashIfRacy(stats: BigIntStats, filePath: string): Promise<string | null> {
  return isRacy(stats) ? hashFile(filePath) : null;
}

async function hashFile(filePath: string): Promise<string | null> {
  try {
    return createHash("sha1")
      .update(await fs.readFile(filePath))
      .digest("hex");
  } catch {
    return null;
  }
}

function hashFileSync(filePath: string): string | null {
  try {
    return createHash("sha1").update(readFileSync(filePath)).digest("hex");
  } catch {
    return null;
  }
}

/** Stat a path: null proves it is missing, undefined means it could not be read. */
async function statOrNull(filePath: string): Promise<BigIntStats | null | undefined> {
  try {
    return await fs.stat(filePath, { bigint: true });
  } catch (error) {
    return isMissingFileError(error) ? null : undefined;
  }
}

/** Stat and read one directory; a path that is no longer a directory counts as missing. */
async function readDirectoryListing(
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

async function forEachLimited<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++] as T;
      await run(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
