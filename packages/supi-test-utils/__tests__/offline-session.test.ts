import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { backgroundHarness } from "../src/background-harness.ts";
import { createOfflineSession } from "../src/offline-session.ts";

it("matches Pi's structured result hooks and stored messages after reopening the parent", async () => {
  function probe(observed: unknown[]) {
    return (pi: ExtensionAPI) => {
      pi.registerTool({
        name: "probe",
        label: "Probe",
        description: "Test structured output",
        parameters: Type.Object({ replace: Type.Boolean() }),
        outputSchema: Type.Object({ value: Type.String() }),
        async execute() {
          return {
            content: [{ type: "text", text: "original" }],
            structuredContent: { value: "original" },
            details: { saved: true },
          };
        },
      });
      pi.on("tool_result", (event) => {
        observed.push(event.structuredContent);
        return {
          content: [{ type: "text", text: "changed" }],
          ...(event.input.replace === true && { structuredContent: { value: "changed" } }),
        };
      });
      pi.on("tool_result", (event) => {
        observed.push(event.structuredContent);
      });
    };
  }
  const real: unknown[] = [];
  const simulated: unknown[] = [];
  const offline = await createOfflineSession({ extensionFactories: [probe(real)] });
  try {
    const harness = await backgroundHarness({
      sdk: { createAgentSession: vi.fn(), createAgentSessionRuntime: vi.fn() },
      extension: probe(simulated),
      persistentParent: true,
    });
    try {
      for (const replace of [false, true]) {
        const message = await offline.callTool("probe", { replace });
        const raw = await harness.invoke("probe", { replace });
        expect(raw.structuredContent).toEqual({ value: "original" });
        await harness.reopenParent();
        const entry = harness.manager.getBranch().at(-1);
        if (entry?.type !== "message") throw new Error("Missing stored result");
        expect(entry.message).toMatchObject({
          content: message.content,
          details: message.details,
          isError: message.isError,
        });
        expect(message).not.toHaveProperty("structuredContent");
        expect(entry.message).not.toHaveProperty("structuredContent");
      }
      expect(real).toEqual([
        { value: "original" },
        undefined,
        { value: "original" },
        { value: "changed" },
      ]);
      expect(simulated).toEqual(real);
    } finally {
      await harness.close();
      vi.unstubAllEnvs();
    }
  } finally {
    await offline.dispose();
  }
});

it("awaits extension shutdown before removing the offline workspace", async () => {
  const shutdowns: string[] = [];
  const offline = await createOfflineSession({
    extensionFactories: [
      (pi) => {
        pi.on("session_shutdown", async (event, ctx) => {
          await setImmediate();
          if (existsSync(ctx.cwd)) shutdowns.push(event.reason);
        });
      },
    ],
  });

  await Promise.all([offline.dispose(), offline.dispose()]);
  expect(shutdowns).toEqual(["quit"]);
  expect(existsSync(offline.cwd)).toBe(false);
});

it.each([false, true])(
  "rejects failed binding after cleanup (shutdown error: %s)",
  async (failShutdown) => {
    let cwd = "";
    let isIdle: (() => boolean) | undefined;
    const setup = createOfflineSession({
      bindings: {
        onError: ({ error }) => {
          throw new Error(error);
        },
      },
      extensionFactories: [
        (pi) => {
          pi.on("session_start", (_event, ctx) => {
            cwd = ctx.cwd;
            isIdle = ctx.isIdle;
            throw new Error("start failed");
          });
          pi.on("session_shutdown", async () => {
            await setImmediate();
            if (failShutdown) throw new Error("shutdown failed");
          });
        },
      ],
    });

    if (failShutdown) {
      await expect(setup).rejects.toMatchObject({
        cause: new Error("start failed"),
        errors: [new Error("start failed"), new Error("shutdown failed")],
      });
    } else {
      await expect(setup).rejects.toThrow("start failed");
    }
    expect(isIdle).toThrow(/stale/);
    expect(existsSync(cwd)).toBe(false);
  },
);
