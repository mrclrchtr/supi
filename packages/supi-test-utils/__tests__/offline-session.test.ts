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
