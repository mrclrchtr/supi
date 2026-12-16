import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiMock, getTool, getTools, makeCtx } from "@mrclrchtr/supi-test-utils";
import { Value } from "typebox/value";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  registerReviewSettings: vi.fn(),
  syncReviewAgentTools: vi.fn(() => ({ agentToolEnabled: true })),
}));

vi.mock("../../src/config.ts", () => ({
  loadReviewAvailabilityConfig: () => ({ footerIndicator: true }),
  REVIEW_CONFIG_SECTION: "review",
  registerReviewSettings: mocks.registerReviewSettings,
  syncReviewAgentTools: mocks.syncReviewAgentTools,
}));

import reviewExtension from "../../src/review.ts";
import { git } from "../helpers/git.ts";

describe("supi-review extension", () => {
  it("waits for session start before it syncs Review tool availability", async () => {
    const pi = createPiMock();
    reviewExtension(pi);

    expect(getTools(pi).some((tool) => tool.name === "review_run")).toBe(false);
    expect(getTools(pi).some((tool) => tool.name === "review_prepare")).toBe(false);
    expect({ exposure: "direct", ...getTool(pi, "review_audit") }).toMatchObject({
      exposure: "direct",
    });
    expect(getTool(pi, "review_feedback")).toMatchObject({
      exposure: "model-only",
      defaultActive: false,
    });
    expect(mocks.syncReviewAgentTools).not.toHaveBeenCalled();
    expect(pi.commands.has("supi-review")).toBe(false);
    expect(pi.commands.has("supi-agent-cleanup")).toBe(true);
    expect(pi.commands.has("supi-review-cleanup")).toBe(false);

    await pi.emit(
      "session_start",
      { type: "session_start", reason: "startup" },
      makeCtx({ cwd: "/repo" }),
    );
    expect(getTool(pi, "review_run")).toMatchObject({ exposure: "model-only" });
    expect(mocks.syncReviewAgentTools).toHaveBeenCalledWith(pi, "/repo", expect.anything());
  });

  it.for([
    ["symlink", /symlink/i],
    ["file", /cannot list/i],
  ] as const)(
    "explains a rejected profile directory (%s) before and during dispatch",
    async ([kind, cause], { onTestFinished }) => {
      const cwd = mkdtempSync(join(tmpdir(), "review-directory-"));
      onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
      git(cwd, "init");
      mkdirSync(join(cwd, ".pi/supi"), { recursive: true });
      writeFileSync(join(cwd, ".pi/settings.json"), "{}");
      const directory = join(cwd, ".pi/supi/reviews");
      if (kind === "symlink") symlinkSync(cwd, directory, "dir");
      else writeFileSync(directory, "not a directory");
      const pi = createPiMock();
      reviewExtension(pi);
      await pi.emit(
        "session_start",
        { type: "session_start", reason: "reload" },
        makeCtx({ cwd, isProjectTrusted: () => true }),
      );
      const tool = getTool(pi, "review_run");
      expect(JSON.stringify(tool.parameters)).toMatch(cause);
      await expect(
        tool.execute("call", { tasks: [{ id: "a", mode: "change", profile: "standards" }] }),
      ).rejects.toThrow(cause);
    },
  );

  it("limits both discovery and direct execution to the first 32 valid trusted profiles", async ({
    onTestFinished,
  }) => {
    const cwd = mkdtempSync(join(tmpdir(), "review-catalogue-"));
    onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
    git(cwd, "init");
    const directory = join(cwd, ".pi/supi/reviews");
    mkdirSync(join(directory, "broken"), { recursive: true });
    writeFileSync(join(cwd, ".pi/settings.json"), "{}");
    const ids = Array.from({ length: 33 }, (_, i) => `task-${String(i).padStart(2, "0")}`);
    for (const id of [...ids].reverse()) {
      mkdirSync(join(directory, id));
      writeFileSync(
        join(directory, id, "profile.json"),
        JSON.stringify({
          description: `Check ${id}`,
          sources: [{ path: "private-rules.md" }],
        }),
      );
    }
    const start = async (trusted: boolean) => {
      const pi = createPiMock();
      reviewExtension(pi);
      const ctx = makeCtx({ cwd, isProjectTrusted: () => trusted });
      await pi.emit("session_start", { type: "session_start", reason: "reload" }, ctx);
      return getTool(pi, "review_run");
    };
    const freshTask = (parameters: unknown) => {
      const item = (
        parameters as {
          properties: {
            tasks: {
              items: {
                properties?: { profile?: { enum?: string[]; description?: string } };
                anyOf?: Array<{
                  properties?: { profile?: { enum?: string[]; description?: string } };
                }>;
              };
            };
          };
        }
      ).properties.tasks.items;
      return (
        item.properties
          ? item
          : item.anyOf?.find(
              (candidate) => candidate.properties && "profile" in candidate.properties,
            )
      ) as { properties: { profile: { enum?: string[]; description?: string } } };
    };
    const tool = await start(true);
    const schema = JSON.parse(JSON.stringify(tool.parameters));
    expect(freshTask(schema).properties.profile.enum).toEqual([
      "standards",
      "spec",
      "states",
      ...ids.slice(0, 32),
    ]);
    expect(freshTask(schema).properties.profile.description).toContain("Check task-31");
    expect(JSON.stringify(schema)).not.toContain("private-rules.md");
    expect(
      Value.Check(schema, {
        tasks: [
          { id: "a", mode: "change", profile: "task-00" },
          {
            id: "b",
            mode: "state",
            instructions: "Check rules.",
            sources: [{ path: "rules.md", section: ["UI"] }],
          },
        ],
      }),
    ).toBe(true);
    mkdirSync(join(directory, "standards"));
    const invalidOverride = await start(true);
    mkdirSync(join(directory, "states"));
    mkdirSync(join(directory, "spec"));
    for (const id of ids) rmSync(join(directory, id), { recursive: true });
    const blocked = await start(true);
    expect(JSON.stringify(blocked.parameters)).toContain("unavailable project overrides");
    const untrusted = await start(false);
    expect(
      freshTask(JSON.parse(JSON.stringify(untrusted.parameters))).properties.profile.enum,
    ).toEqual(["standards", "spec", "states"]);
    for (const [registered, profile] of [
      [tool, "task-32"],
      [invalidOverride, "standards"],
      [blocked, "states"],
      [untrusted, "task-00"],
    ] as const) {
      await expect(
        registered.execute("call", {
          tasks: [{ id: "a", mode: "state", profile, instructions: "Extra checks." }],
        }),
      ).rejects.toThrow(/profile/i);
    }
  });
});
