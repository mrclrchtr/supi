import { createEventBus } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { collectStartupWork, reportStartupWork } from "../../src/session.ts";

afterEach(() => vi.useRealTimers());

it("waits for reported startup work and ignores its rejection", async () => {
  const events = createEventBus();
  const collector = collectStartupWork(events);
  let finish: () => void = () => undefined;
  reportStartupWork(events, {
    source: "slow",
    done: new Promise<void>((resolve) => {
      finish = resolve;
    }),
  });
  reportStartupWork(events, { source: "failing", done: Promise.reject(new Error("no")) });

  let settled = false;
  const settling = collector.settle(10_000).then((pending) => {
    settled = true;
    return pending;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  finish();
  await expect(settling).resolves.toEqual([]);
});

it("stops waiting at the timeout and names the pending sources", async () => {
  vi.useFakeTimers();
  const events = createEventBus();
  const collector = collectStartupWork(events);
  reportStartupWork(events, { source: "hung", done: new Promise(() => undefined) });

  const settling = collector.settle(15_000);
  await vi.advanceTimersByTimeAsync(15_000);
  await expect(settling).resolves.toEqual(["hung"]);

  collector.dispose();
  reportStartupWork(events, { source: "late", done: new Promise(() => undefined) });
  const again = collector.settle(1_000);
  await vi.advanceTimersByTimeAsync(1_000);
  await expect(again).resolves.toEqual(["hung"]);
});
