// Ownership of model-facing prompt content, for context attribution.
//
// Pi records prompt sections by name only, and a tool's `sourceInfo` names the installed
// package that loaded it (the workspace root in development, the bundling package for
// bundled extensions), not the package that defines it. Packages declare what they define
// here; `context_report` reads it.

import { createRegistry } from "../registry-utils.ts";

const sectionOwners = createRegistry<string>("prompt-section-owner-registry");
const toolOwners = createRegistry<string>("tool-owner-registry");

/**
 * Declare the package, such as `supi-pi-patches`, that sets the system prompt section
 * `name` (the key of `systemPromptOptions.sections`). Call where the section is set up;
 * repeated declarations replace the owner.
 */
export function declarePromptSection(name: string, owner: string): void {
  sectionOwners.register(name, owner);
}

/** The package that declared the prompt section `name`, if any. */
export function getPromptSectionOwner(name: string): string | undefined {
  return sectionOwners.get(name);
}

/**
 * Declare the package, such as `supi-web`, that defines the tool `name`. Call next to
 * `pi.registerTool()`; repeated declarations replace the owner.
 */
export function declareToolOwner(name: string, owner: string): void {
  toolOwners.register(name, owner);
}

/** The package that declared the tool `name`, if any. */
export function getToolOwner(name: string): string | undefined {
  return toolOwners.get(name);
}
