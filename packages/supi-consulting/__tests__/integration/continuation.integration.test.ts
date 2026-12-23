import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiMock, makeCtx } from "@mrclrchtr/supi-test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAntigravityAdapter } from "../../src/agents/antigravity/adapter.ts";
import { getIsolatedAntigravityPaths } from "../../src/agents/antigravity/isolated-home.ts";
import {
  CONSULTING_HANDLE_ENTRY_TYPE,
  ConversationHandleStore,
} from "../../src/conversation/handles.ts";
import { registerConsultingRunTool } from "../../src/tool/consulting_run/register.ts";
import { fixtureDirectory } from "../helpers/test-paths.ts";

const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("consulting_run continuation identity", () => {
  it("retires an incompatible saved handle without starting a process", async () => {
    const root = await mkdtemp(join(tmpdir(), "supi-consulting-continuation-"));
    roots.push(root);
    const adapter = createAntigravityAdapter(getIsolatedAntigravityPaths(root));
    const handles = new ConversationHandleStore();
    const record = handles.create({
      agent: "antigravity",
      model: "gemini-4-hydrogen-low",
      agentVersion: "1.1.25",
      continuation: `agy1.${Buffer.from("legacy-conversation").toString("base64url")}`,
      canonicalWorkingDirectory: root,
      workspaceAccess: true,
    });
    const pi = createPiMock();
    registerConsultingRunTool({
      pi: pi,
      adapter,
      availability: {
        status: "available",
        agent: "antigravity",
        agentVersion: "1.4.9",
        catalogue: ["gemini-4-hydrogen-low"],
      },
      handles,
    });
    const tool = pi.tools[0] as { execute: (...args: unknown[]) => Promise<unknown> };
    const execute = vi.spyOn(adapter, "execute");
    const run = (id: string) =>
      tool.execute(
        id,
        { prompt: "continue", continue: { handle: record.handle } },
        undefined,
        undefined,
        makeCtx({ cwd: root }),
      );
    await expect(run("first")).rejects.toMatchObject({ kind: "invalid-continuation" });
    expect(handles.get(record.handle)?.status).toBe("retired");
    expect(pi.entries).toContainEqual({
      type: CONSULTING_HANDLE_ENTRY_TYPE,
      data: expect.objectContaining({ action: "retired", handle: record.handle }),
    });
    // The retirement is final: a retry fails in handle preflight, before the adapter.
    await expect(run("retry")).rejects.toThrow(/retired/);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each([
    { prompt: "different-conversation", failure: { kind: "conversation-mismatch" } },
    { prompt: "stale-follow-up", failure: { kind: "invalid-response", reason: "unbound-answer" } },
  ])("retires a started follow-up after $prompt", async ({ prompt, failure }) => {
    const root = await mkdtemp(join(tmpdir(), "supi-consulting-continuation-"));
    roots.push(root);
    vi.stubEnv("PATH", `${fixtureDirectory(import.meta.dirname)}:${process.env.PATH ?? ""}`);
    const paths = getIsolatedAntigravityPaths(root);
    const adapter = createAntigravityAdapter(paths);
    const availability = await adapter.discover();
    expect(availability.status).toBe("available");
    if (availability.status !== "available") throw new Error("Fixture agent is not available.");
    const execute = vi.spyOn(adapter, "execute");
    const pi = createPiMock();
    registerConsultingRunTool({
      pi: pi,
      adapter,
      availability,
      handles: new ConversationHandleStore(),
    });
    const tool = pi.tools[0] as {
      execute: (...args: unknown[]) => Promise<{ details: { handle: string } }>;
    };
    const context = makeCtx({ cwd: root });
    const first = await tool.execute(
      "first",
      {
        prompt: "begin",
        new: { agent: "antigravity", model: "gemini-4-hydrogen-low", workspace: false },
      },
      undefined,
      undefined,
      context,
    );
    expect(JSON.stringify(first)).not.toContain("responseToken");
    const handle = first.details.handle;
    await expect(
      tool.execute(
        "changed-conversation",
        { prompt, continue: { handle } },
        undefined,
        undefined,
        context,
      ),
    ).resolves.toMatchObject({
      isError: true,
      details: { model: "gemini-4-hydrogen-low", ...failure },
    });
    expect(pi.entries).toContainEqual({
      type: CONSULTING_HANDLE_ENTRY_TYPE,
      data: expect.objectContaining({ action: "retired", handle }),
    });
    expect(execute).toHaveBeenCalledTimes(2);
    await expect(
      tool.execute(
        "retry",
        { prompt: "retry", continue: { handle } },
        undefined,
        undefined,
        context,
      ),
    ).rejects.toThrow(/retired/);
    expect(execute).toHaveBeenCalledTimes(2);
  });
});
