import { describe, expect, it, vi } from "vitest";
import type { TitleTarget } from "../../src/terminal.ts";
import {
  DONE_SYMBOL,
  detectTerminalHost,
  formatTitle,
  isTerminalStatusExternal,
  signalBell,
  signalDone,
  signalWaiting,
  WAITING_SYMBOL,
} from "../../src/terminal.ts";

function makeCtx(): TitleTarget & { getTitles(): string[] } {
  const titles: string[] = [];
  return {
    ui: {
      setTitle: (title: string) => {
        titles.push(title);
      },
    },
    getTitles: () => titles,
  };
}

describe("terminal utilities", () => {
  describe("terminal host", () => {
    const herdrTui = { HERDR_ENV: "1", TERM_PROGRAM: "herdr" };
    const herdrApp = { HC_TERMINAL_ID: "t5", TERM_PROGRAM: "ghostty" };

    it.concurrent.each([
      ["a Herdr TUI pane", herdrTui, "herdr-tui"],
      [
        "tmux inside a Herdr TUI pane",
        { ...herdrTui, TERM_PROGRAM: "tmux", TMUX: "/s" },
        "herdr-tui",
      ],
      ["a Herdr app terminal", herdrApp, "herdr-core"],
      [
        "a Herdr app terminal with leaked Herdr TUI variables",
        { ...herdrApp, HERDR_ENV: "1" },
        "herdr-core",
      ],
      ["Herdr TUI running inside a Herdr app terminal", { ...herdrApp, ...herdrTui }, "herdr-tui"],
      [
        "tmux inside a Herdr app terminal",
        { ...herdrApp, TERM_PROGRAM: "tmux", TMUX: "/s" },
        undefined,
      ],
      ["a plain terminal", { TERM_PROGRAM: "ghostty" }, undefined],
    ])("detects %s", (_label, env, expected) => {
      expect(detectTerminalHost(env)).toBe(expected);
    });

    it.concurrent("hands status signals to the host only in the TUI", () => {
      expect(isTerminalStatusExternal("tui", herdrApp)).toBe(true);
      expect(isTerminalStatusExternal("rpc", herdrApp)).toBe(false);
      expect(isTerminalStatusExternal("tui", { TERM_PROGRAM: "ghostty" })).toBe(false);
    });
  });

  describe("formatTitle", () => {
    it.concurrent("formats with session name and cwd", () => {
      expect(formatTitle("my-session", "/home/projects/foo")).toBe("π - my-session - foo");
    });

    it.concurrent("formats with cwd only", () => {
      expect(formatTitle(undefined, "/home/projects/bar")).toBe("π - bar");
    });

    it.concurrent("formats with session name only", () => {
      expect(formatTitle("my-session")).toBe("π - my-session");
    });

    it.concurrent("returns bare π when nothing is given", () => {
      expect(formatTitle()).toBe("π");
    });

    it.concurrent("uses the directory basename, not the full path", () => {
      expect(formatTitle("sess", "/a/b/c/d")).toBe("π - sess - d");
    });

    it.concurrent("handles trailing slash in cwd", () => {
      expect(formatTitle(undefined, "/foo/bar/")).toBe("π - bar");
    });
  });

  describe("bell", () => {
    it("rings only in TUI mode", () => {
      const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      try {
        signalBell("tui");
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy).toHaveBeenCalledWith("\x07");

        spy.mockClear();
        for (const mode of ["rpc", "json", "print", undefined] as const) signalBell(mode);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe("signalWaiting", () => {
    it("sets the ● title and rings the bell in TUI mode", () => {
      const ctx = { ...makeCtx(), mode: "tui" as const };
      const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      try {
        signalWaiting(ctx, "pi — waiting for your input");
        expect(ctx.getTitles()).toEqual([`${WAITING_SYMBOL}  pi — waiting for your input`]);
        expect(spy).toHaveBeenCalledWith("\x07");
      } finally {
        spy.mockRestore();
      }
    });

    it("is safe when setTitle is undefined", () => {
      const ctx: TitleTarget = { ui: {} };
      expect(() => signalWaiting(ctx, "hello")).not.toThrow();
    });
  });

  describe("signalDone", () => {
    it("sets the ✓ title without a bell outside TUI mode", () => {
      const ctx = { ...makeCtx(), mode: "rpc" as const };
      const spy = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      try {
        signalDone(ctx, "π - my-project - foo");
        expect(ctx.getTitles()).toEqual([`${DONE_SYMBOL} π - my-project - foo`]);
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });

    it("is safe when setTitle is undefined", () => {
      const ctx: TitleTarget = { ui: {} };
      expect(() => signalDone(ctx, "anything")).not.toThrow();
    });
  });
});
