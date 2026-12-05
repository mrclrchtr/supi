import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFooterStatus,
  FOOTER_INVALIDATE_EVENT,
  footerContributions,
} from "../../src/footer-registry.ts";
import { BRAILLE_SPINNER_FRAMES, SPINNER_INTERVAL_MS } from "../../src/spinner-frames.ts";

const KEY = "test-footer-status";

function setup(mode: ExtensionContext["mode"]) {
  let text = "idle";
  const setStatus = vi.fn();
  const emit = vi.fn();
  const status = createFooterStatus({
    pi: { events: { emit } } as never,
    key: KEY,
    placement: "model-start",
    priority: 7,
    render: (frame) => (frame ? `${frame} ${text}` : text),
  });
  status.bind({ ui: { setStatus }, mode });
  status.refresh();
  const contribution = () => footerContributions.getAll().find((item) => item.key === KEY);
  return {
    status,
    setStatus,
    emit,
    contribution,
    setText: (next: string) => {
      text = next;
    },
  };
}

describe("createFooterStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    footerContributions.clear();
  });

  it.each(["rpc", "json", "print"] as const)(
    "in %s mode sends one status per distinct text, no frames, and one clear on dispose",
    (mode) => {
      const { status, setStatus, emit, contribution, setText } = setup(mode);
      if (mode === "rpc") {
        expect(contribution()).toMatchObject({ placement: "model-start", priority: 7 });
      } else {
        // No footer renders in print and JSON runs, such as Agent Run children.
        expect(contribution()).toBeUndefined();
      }

      status.setAnimating(true);
      vi.advanceTimersByTime(SPINNER_INTERVAL_MS * 10);
      expect(vi.getTimerCount()).toBe(0);
      status.refresh();
      setText("busy");
      status.refresh();
      status.refresh();
      status.dispose();
      status.dispose();

      expect(setStatus.mock.calls).toEqual([
        [KEY, "idle"],
        [KEY, "busy"],
        [KEY, undefined],
      ]);
      expect(emit).toHaveBeenCalledTimes(3);
      expect(emit).toHaveBeenCalledWith(FOOTER_INVALIDATE_EVENT, {});
      expect(contribution()).toBeUndefined();
    },
  );

  it("leaves a same-key contribution of another instance in place on dispose", () => {
    const parent = setup("tui");
    const child = setup("print");
    expect(parent.contribution()).toBeDefined();
    child.status.dispose();
    expect(parent.contribution()).toBeDefined();
    const second = setup("tui");
    parent.status.dispose();
    expect(second.contribution()).toBeDefined();
  });

  it("advances the frame in the TUI while animating and stops the timer afterwards", () => {
    const { status, setStatus, contribution } = setup("tui");
    status.setAnimating(true);
    expect(contribution()?.render()).toBe(`${BRAILLE_SPINNER_FRAMES[0]} idle`);
    vi.advanceTimersByTime(SPINNER_INTERVAL_MS);
    expect(contribution()?.render()).toBe(`${BRAILLE_SPINNER_FRAMES[1]} idle`);

    status.setAnimating(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(SPINNER_INTERVAL_MS * 3);

    expect(setStatus.mock.calls).toEqual([
      [KEY, "idle"],
      [KEY, `${BRAILLE_SPINNER_FRAMES[0]} idle`],
      [KEY, `${BRAILLE_SPINNER_FRAMES[1]} idle`],
      [KEY, "idle"],
    ]);
  });

  it("stops the TUI timer and sends nothing after dispose until bound again", () => {
    const { status, setStatus, contribution } = setup("tui");
    status.setAnimating(true);
    status.dispose();
    expect(vi.getTimerCount()).toBe(0);
    status.refresh();
    expect(setStatus).toHaveBeenLastCalledWith(KEY, undefined);

    status.bind({ ui: { setStatus }, mode: "tui" });
    expect(contribution()).toBeDefined();
    status.refresh();
    expect(setStatus).toHaveBeenLastCalledWith(KEY, "idle");
  });

  it("clears the old UI and publishes to the new one when bound to another UI", () => {
    const { status, setStatus } = setup("rpc");
    const next = vi.fn();
    status.bind({ ui: { setStatus: next }, mode: "rpc" });
    status.refresh();

    expect(setStatus.mock.calls).toEqual([
      [KEY, "idle"],
      [KEY, undefined],
    ]);
    expect(next.mock.calls).toEqual([[KEY, "idle"]]);
  });

  it.each([
    ["bind first", ["bind", "animate"]],
    ["animate first", ["animate", "bind"]],
  ] as const)("sends only the first frame in the TUI when it starts with %s", (_name, order) => {
    const setStatus = vi.fn();
    const status = createFooterStatus({
      pi: { events: { emit: vi.fn() } } as never,
      key: KEY,
      placement: "model-start",
      render: (frame) => (frame ? `${frame} busy` : "busy"),
    });
    for (const step of order) {
      if (step === "bind") status.bind({ ui: { setStatus }, mode: "tui" });
      else status.setAnimating(true);
    }
    status.refresh();

    expect(setStatus.mock.calls).toEqual([[KEY, `${BRAILLE_SPINNER_FRAMES[0]} busy`]]);
    status.dispose();
  });

  it.each([
    ["tui", "[accent]on[/accent]"],
    ["rpc", "on"],
  ] as const)("in %s mode renders the status fallback as %s", (mode, expected) => {
    const setStatus = vi.fn();
    const theme = { fg: (color: string, text: string) => `[${color}]${text}[/${color}]` };
    const status = createFooterStatus({
      pi: { events: { emit: vi.fn() } } as never,
      key: KEY,
      placement: "model-start",
      render: (_frame, ctx) => (ctx ? ctx.style("accent", "on") : "on"),
    });
    status.bind({ ui: { setStatus, theme: theme as never }, mode });
    status.refresh();

    expect(setStatus.mock.calls).toEqual([[KEY, expected]]);
  });
});
