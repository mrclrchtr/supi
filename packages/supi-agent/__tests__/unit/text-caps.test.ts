import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  capHumanText,
  capModelLane,
  capModelText,
  humanTextOverflow,
  modelTextOverflow,
} from "../../src/tool/agent_run/text-caps.ts";

const spill = vi.hoisted(() => ({ error: undefined as NodeJS.ErrnoException | undefined }));

vi.mock("@mrclrchtr/supi-core/spill", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mrclrchtr/supi-core/spill")>();
  return {
    ...actual,
    writeSpillFile: (options: Parameters<typeof actual.writeSpillFile>[0]) => {
      if (spill.error) throw spill.error;
      return actual.writeSpillFile(options);
    },
  };
});

const task = { taskId: "t1", cwd: "/repo" };

afterEach(() => {
  spill.error = undefined;
  resetDebugRegistry();
});

describe("output lane caps", () => {
  it("passes text under the model lane cap unchanged", () => {
    const text = "short";
    expect(capModelText(text)).toBe("short");
    expect(modelTextOverflow(text)).toBe(0);
  });

  it("caps model text at 16,000 characters with truncation marker", () => {
    const text = "x".repeat(20_000);
    const capped = capModelText(text);
    expect(capped.length).toBeLessThan(16_000 + 50);
    expect(capped).toContain("[truncated:");
    expect(capped).toContain("20,000");
    expect(modelTextOverflow(text)).toBe(20_000 - 16_000);
  });

  it("passes text under the human lane cap unchanged", () => {
    const text = "short";
    expect(capHumanText(text)).toBe("short");
    expect(humanTextOverflow(text)).toBe(0);
  });

  it("caps human text at 51,200 characters with truncation marker", () => {
    const text = "x".repeat(60_000);
    const capped = capHumanText(text);
    expect(capped.length).toBeLessThan(51_200 + 50);
    expect(capped).toContain("[truncated:");
    expect(capped).toContain("60,000");
    expect(humanTextOverflow(text)).toBe(60_000 - 51_200);
  });

  it("returns 0 overflow for exact-boundary text", () => {
    expect(modelTextOverflow("x".repeat(16_000))).toBe(0);
    expect(humanTextOverflow("x".repeat(51_200))).toBe(0);
  });

  it("continues at line 1 when the first line alone exceeds the model lane cap", () => {
    const text = "y".repeat(20_000);
    const lane = capModelLane(text, task);
    expect(lane.text.length).toBeLessThanOrEqual(16_000);
    expect(lane.text).toMatch(/^y+\n\n\[truncated: .* with offset 1\]$/);
  });

  it("keeps the plain marker and records a warning when the spill write fails", () => {
    configureDebugRegistry({ enabled: true });
    spill.error = Object.assign(new Error("denied"), { code: "EACCES" });
    const text = "z".repeat(20_000);

    const lane = capModelLane(text, task);

    expect(lane).toEqual({ text: capModelText(text), truncated: true });
    const { events } = getDebugEvents({ source: "supi-agent", category: "agent-run" });
    expect(events).toEqual([
      expect.objectContaining({
        level: "warning",
        data: { taskId: "t1", totalCharacters: 20_000, errorCode: "EACCES" },
      }),
    ]);
  });
});
