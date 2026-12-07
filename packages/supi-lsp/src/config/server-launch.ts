// Server launch resolution shared by discovery, health, lazy starts, and recovery.

import { findProjectLocalCommand } from "../utils.ts";
import type { ServerConfig, TypeScriptSelection } from "./server-config.ts";
import { inspectTypeScriptLaunch, resolveTypeScriptLaunch } from "./typescript-launch.ts";

/** The resolved process command and protocol options for one route root. */
export interface ServerLaunch {
  command: string;
  args: string[];
  initializationOptions: unknown;
  /** Compiler facts of the TypeScript route's automatic selection. */
  typescript?: TypeScriptSelection;
}

/**
 * Resolve how to start a route's server at `root`; never cached across starts.
 * The TypeScript compiler policy runs first. A built-in command it leaves unchanged
 * prefers the nearest project-local `node_modules/.bin` executable over PATH.
 * Throws a TypeScript selection failure.
 */
export function resolveServerLaunch(
  name: string,
  config: ServerConfig,
  root: string,
): ServerLaunch {
  const launch = resolveTypeScriptLaunch(name, config, root);
  return {
    initializationOptions: launch.initializationOptions,
    ...(launch.typescript ? { typescript: launch.typescript } : {}),
    command: launch.command ?? projectLocalCommand(config, root),
    args: launch.args ?? config.args ?? [],
  };
}

/** Non-throwing launch probe shared by discovery and missing-server reporting. */
export function inspectServerLaunch(
  name: string,
  config: ServerConfig,
  root: string,
): ReturnType<typeof inspectTypeScriptLaunch> {
  try {
    const { command, typescript } = resolveServerLaunch(name, config, root);
    return { command, ...(typescript ? { typescript } : {}) };
  } catch {
    // Only the TypeScript policy throws; reuse its failure facts.
    return inspectTypeScriptLaunch(name, config, root);
  }
}

function projectLocalCommand(config: ServerConfig, root: string): string {
  if (!config.builtInCommand) return config.command;
  return findProjectLocalCommand(config.command, root) ?? config.command;
}
