import { existsSync, readFileSync } from "node:fs";
import { initTheme, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import {
  getCapabilities,
  setCapabilities,
  type Terminal,
  TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { expect, it, onTestFinished, vi } from "vitest";
import { installImagePreview } from "../../src/image-preview.ts";

/** Fullscreen startup can disable an image protocol before Pi creates tool components. */
function startFullscreen() {
  initTheme("dark", false);
  const capabilities = getCapabilities();
  let input: (data: string) => void;
  const terminal: Terminal = {
    columns: 80,
    rows: 40,
    kittyProtocolActive: false,
    start(onInput) {
      input = onInput;
    },
    stop() {},
    async drainInput() {},
    write() {},
    moveBy() {},
    hideCursor() {},
    showCursor() {},
    clearLine() {},
    clearFromCursor() {},
    clearScreen() {},
    setTitle() {},
    setProgress() {},
    setProgramStatus() {},
  };
  const tui = new TuiAltScreen(terminal);
  onTestFinished(() => {
    tui.stop();
    setCapabilities(capabilities);
  });
  setCapabilities({ ...capabilities, images: "kitty" });
  tui.start();
  return {
    tui,
    click(y: number) {
      // SGR mouse coordinates are one-based. Send a left press and release.
      input(`\x1b[<0;2;${y + 1}M`);
      input(`\x1b[<0;2;${y + 1}m`);
    },
  };
}

it("opens only the clicked read image using its session path and respecting shutdown", async () => {
  const { tui } = startFullscreen();
  const open = vi.fn();
  const uninstall = installImagePreview(open);
  try {
    const tool = new ToolExecutionComponent(
      "read",
      "id",
      { path: "./@pics/my photo.png" },
      { imageWidthCells: 20 },
      undefined,
      tui,
      "/project",
    );
    tool.updateResult({
      content: [{ type: "image", data: "AAAA", mimeType: "image/png" }],
      isError: false,
    });
    const lines = tool.render(80);
    const y = lines.length - 1;
    const event: TuiMouseEvent = {
      type: "click",
      button: "left",
      x: 1,
      y,
      screenX: 1,
      screenY: y,
      width: 80,
      height: lines.length,
      shift: false,
      alt: false,
      ctrl: false,
    };
    tool.handleMouse({ ...event, type: "press" });
    tool.handleMouse({ ...event, x: 20 });
    tool.handleMouse({ ...event, y: 0 });
    expect(open).not.toHaveBeenCalled();
    expect(tool.handleMouse(event)?.handled).toBe(true);
    expect(open).toHaveBeenCalledWith("/project/@pics/my photo.png");
    await uninstall();
    tool.handleMouse(event);
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    await uninstall();
  }
});

it("opens the stored image for ambiguous leading @ paths from older sessions", async () => {
  const { tui, click } = startFullscreen();
  const open = vi.fn();
  const uninstall = installImagePreview(open);
  try {
    const tool = new ToolExecutionComponent(
      "read",
      "id",
      { path: "@pics/photo.png" },
      { imageWidthCells: 20 },
      undefined,
      tui,
      "/project",
    );
    tool.updateResult({
      content: [{ type: "image", data: "AQID", mimeType: "image/png" }],
      isError: false,
    });
    tui.addChild(tool);
    tui.renderNow();
    click(tool.render(80).length - 1);
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    expect(readFileSync(open.mock.calls[0][0], "base64")).toBe("AQID");
  } finally {
    await uninstall();
  }
});

it("opens the selected codemode image in fullscreen and removes copies at shutdown", async () => {
  const { tui, click } = startFullscreen();
  const copies: string[] = [];
  const uninstall = installImagePreview((path) => {
    copies.push(path);
  });
  try {
    const tool = new ToolExecutionComponent(
      "codemode",
      "id",
      { code: "image(first); image(second)" },
      { imageWidthCells: 20 },
      { renderShell: "self" },
      tui,
      "/project",
    );
    const first = { type: "image" as const, data: "AAAA", mimeType: "image/png" };
    const second = { ...first, data: "AQID" };
    tool.updateResult({ content: [first], isError: false });
    const firstBottom = tool.render(80).length - 1;
    tool.updateResult({ content: [first, second], isError: false });
    tui.addChild(tool);
    tui.renderNow();
    click(firstBottom + 1);
    click(firstBottom + 2);
    await vi.waitFor(() => expect(copies).toHaveLength(1));
    expect(readFileSync(copies[0], "base64")).toBe(second.data);
    click(firstBottom);
    await vi.waitFor(() => expect(copies).toHaveLength(2));
    expect(readFileSync(copies[1], "base64")).toBe(first.data);
  } finally {
    await uninstall();
  }
  for (const path of copies) expect(existsSync(path)).toBe(false);
});
