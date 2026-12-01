import type { Skill } from "@earendil-works/pi-coding-agent";

/**
 * Resolve the configured skill names to the `SKILL.md` files of the containing session's loaded
 * skills, or explain which names the Plan Critic cannot use.
 *
 * The containing session's list already applies Pi's skill settings, project trust, and
 * extension-registered skills; the child, which has no extensions and in-memory settings, could
 * not rediscover them. Skills whose `SKILL.md` sets `disable-model-invocation` are refused: the
 * child parses the file itself, so Pi hides them from its model even when a SuPi Skills override
 * enables them in the containing session, and the child has no slash commands to invoke them.
 */
export function resolvePlanCriticSkills(
  names: readonly string[],
  loaded: readonly Skill[],
): { readonly paths: readonly string[] } | { readonly refusal: string } {
  const byName = new Map(loaded.map((skill) => [skill.name, skill]));
  const unknown = names.filter((name) => !byName.has(name));
  const hidden = names.filter((name) => byName.get(name)?.disableModelInvocation);
  const problems = [
    ...(unknown.length > 0 ? [`This session has no skill named ${quoted(unknown)}.`] : []),
    ...(hidden.length > 0
      ? [
          `The SKILL.md of ${quoted(hidden)} sets disable-model-invocation, so the Plan Critic cannot use ${hidden.length === 1 ? "it" : "them"}.`,
        ]
      : []),
  ];
  if (problems.length > 0) {
    return { refusal: `${problems.join(" ")} Correct the setting plan-critique.skills.` };
  }
  return { paths: names.flatMap((name) => byName.get(name)?.filePath ?? []) };
}

function quoted(names: readonly string[]): string {
  return names.map((name) => JSON.stringify(name)).join(", ");
}
