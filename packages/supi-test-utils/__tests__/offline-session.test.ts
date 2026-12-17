import { existsSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { expect, it } from "vitest";
import { createOfflineSession } from "../src/offline-session.ts";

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

it("disposes a partially bound session even when the error listener rejects shutdown", async () => {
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
          throw new Error("shutdown failed");
        });
      },
    ],
  });

  await expect(setup).rejects.toMatchObject({
    cause: new Error("start failed"),
    errors: [new Error("start failed"), new Error("shutdown failed")],
  });
  expect(isIdle).toThrow(/stale/);
  expect(existsSync(cwd)).toBe(false);
});
