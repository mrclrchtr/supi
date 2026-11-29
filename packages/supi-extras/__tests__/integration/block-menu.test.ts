/**
 * Pins the Block Menu patch against the installed pi-tui `Markdown`. The patch
 * reads private Markdown state, so a Pi update that changes it must fail here.
 */
import {
  Markdown,
  type MarkdownTheme,
  stripTerminalSequences,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { probeMarkdownInternals } from "../../src/block-menu-layout.ts";
import {
  BlockMenuController,
  installBlockMenuPatch,
  setBlockMenuController,
} from "../../src/block-menu-patch.ts";

const identity = (text: string) => text;
const theme: MarkdownTheme = {
  heading: identity,
  link: identity,
  linkUrl: identity,
  code: identity,
  codeBlock: identity,
  codeBlockBorder: identity,
  quote: identity,
  quoteBorder: identity,
  hr: identity,
  listBullet: identity,
  bold: identity,
  italic: identity,
  strikethrough: identity,
  underline: identity,
};
const WIDTH = 40;

function setup(alwaysVisible: boolean) {
  const copy = vi.fn(async (_text: string) => {});
  const controller = new BlockMenuController({
    copy,
    requestRender: () => {},
    notifyError: () => {},
  });
  controller.active = true;
  controller.alwaysVisible = alwaysVisible;
  installBlockMenuPatch();
  setBlockMenuController(controller);
  return { copy, controller };
}

function plain(md: Markdown): string[] {
  return md.render(WIDTH).map((line) => stripTerminalSequences(line).trimEnd());
}

function mouse(md: Markdown, type: TuiMouseEvent["type"], x: number, y: number) {
  const height = md.render(WIDTH).length;
  const event: TuiMouseEvent = {
    type,
    button: type === "move" ? "none" : "left",
    x,
    y,
    screenX: x,
    screenY: y,
    width: WIDTH,
    height,
    shift: false,
    alt: false,
    ctrl: false,
  };
  return (md as unknown as { handleMouse(e: TuiMouseEvent): unknown }).handleMouse(event);
}

function click(md: Markdown, x: number, y: number) {
  mouse(md, "press", x, y);
  return mouse(md, "click", x, y);
}

afterEach(() => setBlockMenuController(undefined));

describe("Block Menu on pi-tui Markdown", () => {
  it("finds the Markdown internals it patches", () => {
    expect(probeMarkdownInternals()).toBeUndefined();
  });

  it("opens the menu from ⋯ and copies the raw block content with its tabs", async () => {
    const { copy } = setup(true);
    const md = new Markdown("Run this:\n\n```make\nall:\n\techo hi\n```\n\nDone.", 1, 0, theme);

    const fenceRow = plain(md).findIndex((line) => line.startsWith(" ```make"));
    expect(plain(md)[fenceRow]).toMatch(/```make\s+⋯$/);

    click(md, plain(md)[fenceRow].indexOf("⋯"), fenceRow);
    const menuLine = plain(md)[fenceRow];
    expect(menuLine).toMatch(/```make\s+copy\s+esc$/);

    click(md, menuLine.indexOf("copy"), fenceRow);
    await vi.waitFor(() => expect(copy).toHaveBeenCalledWith("all:\n\techo hi"));
    await vi.waitFor(() => expect(plain(md)[fenceRow]).toMatch(/✓ copied$/));
  });

  it("closes the menu with esc and shows ⋯ only while the pointer is over the block", () => {
    setup(false);
    const md = new Markdown("Intro\n\n```ts\nconst a = 1;\n```\n\nOutro", 1, 0, theme);
    const fenceRow = plain(md).findIndex((line) => line.startsWith(" ```ts"));
    expect(plain(md)[fenceRow]).not.toContain("⋯");

    mouse(md, "move", 5, fenceRow + 1);
    expect(plain(md)[fenceRow]).toMatch(/⋯$/);

    click(md, plain(md)[fenceRow].indexOf("⋯"), fenceRow);
    click(md, plain(md)[fenceRow].indexOf("esc"), fenceRow);
    expect(plain(md)[fenceRow]).toMatch(/⋯$/);

    mouse(md, "move", 2, 0);
    expect(plain(md)[fenceRow]).not.toContain("⋯");
  });

  it("shortens a language tag that fills the fence line so the menu stays visible", async () => {
    const { copy } = setup(true);
    const lang = "x".repeat(WIDTH);
    const md = new Markdown(`\`\`\`${lang}\nlong\n\`\`\``, 1, 0, theme);
    const fenceRow = plain(md).findIndex((line) => line.startsWith(" ```x"));
    expect(plain(md)[fenceRow]).toMatch(/^ ```x+… ⋯$/);

    click(md, plain(md)[fenceRow].indexOf("⋯"), fenceRow);
    const menuLine = plain(md)[fenceRow];
    expect(menuLine).toMatch(/^ ```x+… +copy +esc$/);

    click(md, menuLine.indexOf("copy"), fenceRow);
    await vi.waitFor(() => expect(copy).toHaveBeenCalledWith("long"));
  });

  it("shows no ⋯ on a block whose closing fence has not arrived", () => {
    setup(true);
    const md = new Markdown("Streaming:\n\n```ts\nconst a = 1;", 1, 0, theme);
    expect(plain(md).join("\n")).not.toContain("⋯");
  });
});
