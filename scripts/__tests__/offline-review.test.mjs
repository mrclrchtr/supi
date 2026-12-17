import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { repositoryTemplate } from "@mrclrchtr/supi-test-utils/git";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { expect, it, vi } from "vitest";
import debug from "../../packages/supi-debug/src/extension.ts";
import review from "../../packages/supi-review/src/extension.ts";

const copyRepository = repositoryTemplate();

function toolCall(name, args) {
  return fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
}

it("renders a scripted offline review through Pi's registered TUI renderers", async () => {
  const root = await mkdtemp(join(tmpdir(), "supi-offline-review-"));
  const cwd = join(root, "repo");
  const agentDir = join(root, "agent");
  let offline;
  try {
    copyRepository(cwd);
    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    await mkdir(join(agentDir, "supi"), { recursive: true });
    await writeFile(
      join(agentDir, "supi", "config.json"),
      JSON.stringify({
        debug: { tuiRenderTool: true },
        review: { agentToolEnabled: true, agentModel: "current", recoveryModel: "disabled" },
      }),
    );
    initTheme("dark", false);
    const theme = globalThis[Symbol.for("@earendil-works/pi-coding-agent:theme")];
    offline = await createOfflineSession({
      cwd,
      agentDir,
      extensionFactories: [debug, review],
      bindings: { mode: "tui", uiContext: { ...makeCtx().ui, theme } },
    });

    const result = await offline.callTool(
      "review_run",
      {
        mode: "foreground",
        tasks: [{ id: "fixture", mode: "state", instructions: "Inspect tracked.txt." }],
      },
      {
        responses: [
          toolCall("read", { path: "tracked.txt" }),
          toolCall("submit_review", {
            summary: "Inspected tracked.txt.",
            findings: [],
            criteriaCoverage: { status: "complete" },
          }),
        ],
      },
    );
    expect(result.details?.results?.[0]).toMatchObject({ status: "completed", verdict: "pass" });

    // A headless session has no screen to trigger Pi's renderer resolver chain.
    offline.resolveToolRenderers("review_run");
    const rendered = await offline.callTool("tui_render", {
      target: { toolCallId: result.toolCallId },
      expanded: true,
      format: "marked",
    });
    expect(rendered.isError).toBe(false);
    const output = rendered.content.map((block) => block.text).join("\n");
    expect(output).toContain("[success]");
    expect(output).toContain("PASS");
    expect(output).toContain("Inspected tracked.txt.");
  } finally {
    await offline?.dispose();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
