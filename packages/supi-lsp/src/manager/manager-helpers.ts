import * as fs from "node:fs";
import * as path from "node:path";
import { resolveToolPath as resolveSessionPath } from "@mrclrchtr/supi-core/path";
import * as projectRoots from "@mrclrchtr/supi-core/project";
import { getServerForFile, requiresRootMarker } from "../config/config.ts";
import type { LspConfig, ServerConfig } from "../config/types.ts";

/** Unique key for a client identified by server name and root. */
export function clientKey(serverName: string, root: string): string {
  return `${serverName}:${root}`;
}

/**
 * Find the server that routes a file. A route that requires a root marker
 * matches only files inside a directory tree that contains one of its markers.
 */
export function getRoutableServerForFile(
  config: LspConfig,
  filePath: string,
): [string, ServerConfig] | null {
  const match = getServerForFile(config, filePath);
  if (!match || !requiresRootMarker(match[1])) return match;
  return hasAncestorMarker(path.dirname(filePath), match[1].rootMarkers) ? match : null;
}

/** True when `dir` or one of its ancestors contains one of `markers`. */
function hasAncestorMarker(dir: string, markers: readonly string[]): boolean {
  let current = path.resolve(dir);
  while (true) {
    if (markers.some((marker) => fs.existsSync(path.join(current, marker)))) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

/** Resolve the project root for a file given its server's root markers. */
export function resolveRootForFile(
  filePath: string,
  serverName: string,
  rootMarkers: string[],
  opts: { knownRoots: Map<string, string[]>; cwd: string },
): string {
  const resolvedFilePath = resolveSessionPath(opts.cwd, filePath);
  const preferredRoots = opts.knownRoots.get(serverName) ?? [];
  const knownRoot = projectRoots.resolveKnownRoot(resolvedFilePath, preferredRoots);
  if (knownRoot) return knownRoot;
  const fileDir = path.dirname(resolvedFilePath);
  return projectRoots.findProjectRoot(fileDir, rootMarkers, opts.cwd);
}

/** Add a root to the set of known roots for a server, deduplicating. */
export function rememberKnownRoot(
  knownRoots: Map<string, string[]>,
  serverName: string,
  root: string,
): void {
  const roots = knownRoots.get(serverName) ?? [];
  knownRoots.set(serverName, projectRoots.mergeKnownRoots(roots, root));
}
