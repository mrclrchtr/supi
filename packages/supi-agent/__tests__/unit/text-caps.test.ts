import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  capHumanText,
  capModelLane,
  humanTextOverflow,
} from "../../src/tool/agent_run/text-caps.ts";

const task = { taskId: "t1", cwd: "/repo" };

afterEach(() => {
  vi.unstubAllEnvs();
  resetDebugRegistry();
});

describe("output lane caps", () => {
  it("passes text under the model lane cap unchanged", () => {
    expect(capModelLane("short", task)).toEqual({ text: "short", truncated: false });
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
    expect(humanTextOverflow("x".repeat(51_200))).toBe(0);
  });

  it("continues at line 1 when the first line alone exceeds the model lane cap", () => {
    const text = "y".repeat(20_000);
    const lane = capModelLane(text, task);
    expect(Buffer.byteLength(lane.text, "utf8")).toBeLessThanOrEqual(16_000);
    expect(lane.text).toMatch(
      /^y+\n\n\[Showing the start of line 1 of 1\. .* offset=1 to continue\.\]$/,
    );
  });

  it("names no file and records a warning when the spill write fails", () => {
    configureDebugRegistry({ enabled: true });
    // A temporary directory that cannot be created makes the spill write fail.
    vi.stubEnv("TMPDIR", join(tmpdir(), `missing-${process.pid}`, "deeper"));
    const text = "z".repeat(20_000);

    const lane = capModelLane(text, task);

    expect(lane.truncated).toBe(true);
    expect(lane.fullTextPath).toBeUndefined();
    expect(lane.text).toMatch(/The full output could not be saved\.\]$/);
    const { events } = getDebugEvents({ source: "supi-agent", category: "agent-run" });
    expect(events).toEqual([
      expect.objectContaining({
        level: "warning",
        data: { taskId: "t1", totalCharacters: 20_000, errorCode: "ENOENT" },
      }),
    ]);
  });
});
