import { createEventBus } from "@earendil-works/pi-coding-agent";
import { expect, it } from "vitest";
import { answerAgentRunChildQueries, isAgentRunChild } from "../../src/session.ts";

it("reports an Agent Run child only on a bus that answers child queries", () => {
  const session = createEventBus();
  expect(isAgentRunChild({ events: session })).toBe(false);

  const child = createEventBus();
  const stop = answerAgentRunChildQueries(child);
  expect(isAgentRunChild({ events: child })).toBe(true);
  stop();
  expect(isAgentRunChild({ events: child })).toBe(false);
});
