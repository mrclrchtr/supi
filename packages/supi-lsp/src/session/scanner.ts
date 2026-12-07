import * as fs from "node:fs";
import * as path from "node:path";
import { dedupeTopmostRoots } from "@mrclrchtr/supi-core/project";
import { requiresRootMarker } from "../config/config.ts";
import { inspectServerLaunch } from "../config/server-launch.ts";
import type {
  DetectedProjectServer,
  LspConfig,
  MissingServer,
  ServerConfig,
} from "../config/types.ts";
import type { LspManager } from "../manager/manager.ts";
import { commandExists } from "../utils.ts";
import {
  type AutomaticLspPathPolicy,
  createDefaultAutomaticLspPathPolicy,
  walkAutomaticLspTree,
} from "../workspace-path-policy.ts";

const DEFAULT_MAX_DEPTH = 3;

export function scanProjectCapabilities(
  config: LspConfig,
  cwd: string,
  maxDepth: number = DEFAULT_MAX_DEPTH,
  policy: AutomaticLspPathPolicy = createDefaultAutomaticLspPathPolicy(cwd),
): DetectedProjectServer[] {
  const { markerMatches, extensionBasedServers } = collectServerHints(
    config,
    cwd,
    maxDepth,
    policy,
  );

  return Object.entries(config.servers)
    .flatMap(([serverName, server]) => {
      const allRoots = new Set(markerMatches.get(serverName) ?? []);
      if (extensionBasedServers.has(serverName)) {
        allRoots.add(cwd);
      }
      const roots = dedupeTopmostRoots(Array.from(allRoots));
      return roots.flatMap((root) => {
        const { command, ...selection } = inspectServerLaunch(serverName, server, root);
        if (!selection.failureMessage && !commandExists(command)) return [];
        return [{ name: serverName, root, fileTypes: [...server.fileTypes], ...selection }];
      });
    })
    .sort((a, b) => a.root.localeCompare(b.root) || a.name.localeCompare(b.name));
}

/** Walk the project collecting marker matches and extension-based server hints. */
function collectServerHints(
  config: LspConfig,
  cwd: string,
  maxDepth: number,
  policy: AutomaticLspPathPolicy,
): { markerMatches: Map<string, Set<string>>; extensionBasedServers: Set<string> } {
  const ctx: HintContext = { markerMatches: new Map(), extensionBasedServers: new Set() };

  walkAutomaticLspTree(policy, cwd, maxDepth, (directory, entries) => {
    inspectDirectory(directory, new Set(entries.map((entry) => entry.name)), config.servers, ctx);
  });

  return { markerMatches: ctx.markerMatches, extensionBasedServers: ctx.extensionBasedServers };
}

interface HintContext {
  markerMatches: Map<string, Set<string>>;
  extensionBasedServers: Set<string>;
}

/** Check one directory for server markers or matching file extensions. */
function inspectDirectory(
  directory: string,
  entryNames: Set<string>,
  servers: Record<string, ServerConfig>,
  ctx: HintContext,
): void {
  for (const [serverName, server] of Object.entries(servers)) {
    if (server.rootMarkers.length === 0) {
      if (hasMatchingFile(directory, entryNames, server.fileTypes)) {
        ctx.extensionBasedServers.add(serverName);
      }
      continue;
    }

    if (!server.rootMarkers.some((marker) => entryNames.has(marker))) continue;

    const matches = ctx.markerMatches.get(serverName) ?? new Set<string>();
    matches.add(directory);
    ctx.markerMatches.set(serverName, matches);
  }
}

/** Check whether a directory contains a file with one of the target extensions. */
function hasMatchingFile(directory: string, entryNames: Set<string>, fileTypes: string[]): boolean {
  for (const name of entryNames) {
    const ext = path.extname(name).slice(1).toLowerCase();
    if (!fileTypes.includes(ext)) continue;
    try {
      if (!fs.statSync(path.join(directory, name)).isFile()) continue;
    } catch {
      continue;
    }
    return true;
  }
  return false;
}

export async function startDetectedServers(
  manager: Pick<LspManager, "getCwd" | "startServerForRoot">,
  detected: DetectedProjectServer[],
  policy: AutomaticLspPathPolicy = createDefaultAutomaticLspPathPolicy(manager.getCwd()),
): Promise<void> {
  const eligible = detected.filter((entry) => policy.isEligible(entry.root, "directory"));
  await Promise.all(eligible.map((entry) => manager.startServerForRoot(entry.name, entry.root)));
}

/**
 * Scan the project for languages whose source files exist but whose LSP server
 * executable or selected compiler is unavailable. Walks the project tree collecting
 * file extensions, then checks each configured server.
 */
export function scanMissingServers(
  config: LspConfig,
  cwd: string,
  maxDepth: number = DEFAULT_MAX_DEPTH,
  policy: AutomaticLspPathPolicy = createDefaultAutomaticLspPathPolicy(cwd),
): MissingServer[] {
  const foundExtensions = new Set<string>();

  walkAutomaticLspTree(policy, cwd, maxDepth, (_directory, entries) => {
    for (const entry of entries) {
      if (!entry.isFile() && !entry.isSymbolicLink()) continue;
      const ext = path.extname(entry.name).slice(1).toLowerCase();
      if (ext) foundExtensions.add(ext);
    }
  });

  const missing: MissingServer[] = [];
  const { markerMatches } = collectServerHints(config, cwd, maxDepth, policy);

  for (const [name, server] of Object.entries(config.servers)) {
    const matching = server.fileTypes.filter((ft) => foundExtensions.has(ft));
    if (matching.length === 0) continue;

    const roots = dedupeTopmostRoots(Array.from(markerMatches.get(name) ?? []));
    if (roots.length === 0 && requiresRootMarker(server)) continue;
    missing.push(...missingServerRoots(name, server, roots.length ? roots : [cwd], matching));
  }

  return missing;
}

/** Report each root whose launch selection fails, and the first root without the command. */
function missingServerRoots(
  name: string,
  server: ServerConfig,
  roots: readonly string[],
  foundExtensions: string[],
): MissingServer[] {
  const missing: MissingServer[] = [];
  for (const root of roots) {
    const { command, failureMessage } = inspectServerLaunch(name, server, root);
    if (failureMessage) {
      missing.push({ name, command, foundExtensions, root, failureMessage });
      continue;
    }
    if (!commandExists(command)) {
      missing.push({ name, command, foundExtensions });
      break;
    }
  }
  return missing;
}
