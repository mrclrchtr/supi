// Declared SuPi config sections and project resources, with their project trust policy.

import { createRegistry } from "../registry-utils.ts";

/** Which project keys of one section apply without project trust. */
export interface SupiProjectTrustPolicy {
  /** Keys whose project value applies even when the project is not trusted. */
  readonly trustExemptKeys: readonly string[];
  /**
   * Boolean keys whose project value applies untrusted only when it is `false`, such as tool
   * switches: a project can turn a tool off, never on.
   */
  readonly disableOnlyKeys: readonly string[];
}

/**
 * One SuPi config section: its name, package defaults, and its trust policy. Every project
 * key outside the policy is ignored in an untrusted project, including keys added later.
 * Create it with {@link defineSupiConfigSection}.
 */
export interface SupiConfigSection<T extends object> extends SupiProjectTrustPolicy {
  /** Section name in `config.json`, such as `review`. */
  readonly section: string;
  /** Package defaults, the lowest resolution layer. */
  readonly defaults: T;
}

/** Input of {@link defineSupiConfigSection}. */
export interface SupiConfigSectionDefinition<T extends object> {
  section: string;
  defaults: T;
  /**
   * Keys whose project value has no security, privacy, or cost impact, such as display
   * settings. A key that runs commands, sends data, adds model requests, or grants access
   * must not be listed.
   */
  trustExemptKeys: readonly (keyof T & string)[];
  /** Boolean switches that an untrusted project may only turn off; see {@link SupiProjectTrustPolicy}. */
  disableOnlyKeys?: readonly (keyof T & string)[];
}

interface DeclaredSection extends SupiProjectTrustPolicy {
  section: string;
}

const NO_POLICY: SupiProjectTrustPolicy = Object.freeze({
  trustExemptKeys: Object.freeze([]),
  disableOnlyKeys: Object.freeze([]),
});

const declaredSections = createRegistry<DeclaredSection>("config-sections");
const declaredResources = createRegistry<string>("config-project-resources");

/**
 * Declare a SuPi config section and record its trust policy process-wide, so the shared
 * ignored-settings notice and `/supi-settings` know which project keys apply untrusted.
 * Declare each section once, at module level of its owning package.
 */
export function defineSupiConfigSection<T extends object>(
  definition: SupiConfigSectionDefinition<T>,
): SupiConfigSection<T> {
  const policy: SupiProjectTrustPolicy = {
    trustExemptKeys: Object.freeze([...definition.trustExemptKeys]),
    disableOnlyKeys: Object.freeze([...(definition.disableOnlyKeys ?? [])]),
  };
  declaredSections.register(definition.section, { section: definition.section, ...policy });
  return Object.freeze({ section: definition.section, defaults: definition.defaults, ...policy });
}

/**
 * Declare a directory under `.pi/supi/` that applies only in trusted projects, such as Agent
 * Profiles in `agents`, so the shared notice names it when an untrusted project has it.
 */
export function declareSupiProjectResource(relativePath: string): void {
  declaredResources.register(relativePath, relativePath);
}

/** Trust policy of a declared section; no key applies untrusted for an undeclared section. */
export function getSupiProjectTrustPolicy(section: string): SupiProjectTrustPolicy {
  return declaredSections.get(section) ?? NO_POLICY;
}

/** Whether a project value of `key` applies in an untrusted project under `policy`. */
export function appliesWithoutTrust(
  policy: SupiProjectTrustPolicy,
  key: string,
  value: unknown,
): boolean {
  return (
    policy.trustExemptKeys.includes(key) ||
    (policy.disableOnlyKeys.includes(key) && value === false)
  );
}

/** Names of all declared sections in this process. */
export function getDeclaredSupiConfigSections(): string[] {
  return declaredSections.getAll().map((entry) => entry.section);
}

/** Relative paths of all declared `.pi/supi/` resources in this process. */
export function getDeclaredSupiProjectResources(): string[] {
  return declaredResources.getAll();
}
