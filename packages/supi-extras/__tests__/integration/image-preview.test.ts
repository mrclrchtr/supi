import { initTheme, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import {
  getCapabilities,
  setCapabilities,
  type TUI,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { expect, it, vi } from "vitest";
import { installImagePreview } from "../../src/image-preview.ts";

it("opens only the clicked read image, using its session path and respecting shutdown", () => {
  initTheme("dark", false);
  const capabilities = getCapabilities();
  const open = vi.fn();
  const uninstall = installImagePreview(open);
  try {
    setCapabilities({ ...capabilities, images: "kitty" });
    const tool = new ToolExecutionComponent(
      "read",
      "id",
      { path: "@pics/my photo.png" },
      { imageWidthCells: 20 },
      undefined,
      { requestRender() {} } as TUI,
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
    expect(open).toHaveBeenCalledWith("/project/pics/my photo.png");
    uninstall();
    tool.handleMouse(event);
    expect(open).toHaveBeenCalledTimes(1);
  } finally {
    uninstall();
    setCapabilities(capabilities);
  }
});
