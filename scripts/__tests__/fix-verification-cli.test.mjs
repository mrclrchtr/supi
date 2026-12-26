import { expect, it, vi } from "vitest";
import { measurements, options } from "../fix-verification-benchmark.mjs";

it("does not turn absent usage or provider defaults into measured cache writes", () => {
  expect(measurements({})).toMatchObject({ cacheWrite: null, ambiguous: [], retries: null });
  expect(measurements({ status: "completed" }).retries).toBe(0);
  expect(measurements({ status: "timeout" }).retries).toBeNull();
  expect(measurements({ usage: { cacheWrite: 0 } }, [])).toMatchObject({
    cacheWrite: null,
    ambiguous: ["cacheWrite"],
    callerBytes: 0,
  });
});

it("requires explicit live authorization, pinned settings and a bounded sample", () => {
  const args = ["--model", "test/model", "--thinking", "medium", "--output", "results.jsonl"];
  vi.stubEnv("CI", "true");
  expect(() => options(["--live", ...args])).toThrow(/CI/);
  vi.stubEnv("CI", "");
  expect(options([]).live).toBeFalsy();
  expect(() => options(args)).toThrow(/live/);
  expect(() => options(["--live"])).toThrow(/model/);
  expect(() => options(["--live", ...args, "--repetitions", "Infinity"])).toThrow(/repetitions/);
  expect(() => options(["--live", ...args, "--summarize", "previous"])).toThrow();
});
