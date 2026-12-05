import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getAgentRunRegistry } from "@mrclrchtr/supi-agent-runtime/api";
import {
  type ControlledSdk,
  controlledUsage,
  backgroundHarness as sharedBackgroundHarness,
} from "@mrclrchtr/supi-test-utils/background";
import agentExtension from "../../src/extension.ts";

/** A Delegation Task for a new Agent Run; `harness.child(id)` finds its child session. */
export const task = (id = "one", profile = "explore") => ({
  id,
  new: { profile },
  instructions: `Inspect ${id} module.`,
});

/** Usage billed by every controlled child session. */
export const usage = controlledUsage;

/** The shared background harness loaded with the Agent extension and Agent Profile fixtures. */
export async function backgroundHarness(
  sdk: ControlledSdk,
  options: {
    timeoutMinutes?: number;
    timeoutProfile?: string;
    persistentParent?: boolean;
    /** Pi trusts the parent project; project SuPi config applies after `markSupiProjectTrusted`. */
    projectTrusted?: boolean;
  } = {},
) {
  const harness = await sharedBackgroundHarness({
    sdk,
    extension: agentExtension,
    persistentParent: options.persistentParent,
    projectTrusted: options.projectTrusted,
    childPrompt: (id) => `Inspect ${id} module.`,
    prepare: async ({ agentDir }) => {
      if (!options.timeoutMinutes) return;
      const profile = options.timeoutProfile ?? "explore";
      await mkdir(join(agentDir, `supi/agents/${profile}`), { recursive: true });
      await writeFile(
        join(agentDir, `supi/agents/${profile}/profile.json`),
        JSON.stringify({ timeoutMinutes: options.timeoutMinutes }),
      );
    },
  });
  return Object.defineProperty(harness, "registry", {
    get: () => getAgentRunRegistry(harness.pi),
  }) as typeof harness & { readonly registry: ReturnType<typeof getAgentRunRegistry> };
}
