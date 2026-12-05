import { UNTRUSTED_SUPI_PROJECT } from "@mrclrchtr/supi-core/config";
import { clearToolActivations, getToolActivation } from "@mrclrchtr/supi-core/session";
import { createPiMock } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { syncCollectionTools } from "../../src/background/collection-tools.ts";

// Paths without config files, so the package default supplies the value.
const reviewSetting = {
  section: "review",
  key: "agentToolEnabled",
  cwd: "/nonexistent-supi-cwd",
  homeDir: "/nonexistent-supi-home",
  trust: UNTRUSTED_SUPI_PROJECT,
};

function owner(source: string, demand?: { active: boolean; setting?: typeof reviewSetting }) {
  return { options: { source, collection: {} }, collectionToolsDemand: demand };
}

describe("syncCollectionTools", () => {
  afterEach(() => clearToolActivations());

  it("keeps the tools active for an owner without a stated demand and records the owners", () => {
    const pi = createPiMock();

    syncCollectionTools(pi, [
      owner("supi-agent"),
      owner("supi-review", { active: false, setting: reviewSetting }),
    ]);

    expect(pi.getActiveTools()).toEqual(["agent_result", "agent_cancel"]);
    expect(getToolActivation("agent_result")).toEqual({
      active: true,
      causes: [{ owner: "supi-agent", setting: null, scope: null }],
    });
  });

  it("deactivates the tools when every owner turned them off and names their settings", () => {
    const pi = createPiMock();
    pi.setActiveTools(["agent_result", "agent_cancel", "read"]);

    syncCollectionTools(pi, [owner("supi-review", { active: false, setting: reviewSetting })]);

    expect(pi.getActiveTools()).toEqual(["read"]);
    expect(getToolActivation("agent_cancel")).toEqual({
      active: false,
      causes: [{ owner: "supi-review", setting: "review.agentToolEnabled", scope: "default" }],
    });
  });
});
