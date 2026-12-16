import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { type ExtensionAPI, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import { type Component, Image, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { stripToolPathPrefix, uriToFile } from "@mrclrchtr/supi-core/path";

/** Pi appends the single read image at the bottom of either tool shell. Its first
 * row carries the Kitty placement width; the rest of the row is empty space. */
function clickedPath(tool: Component, event: TuiMouseEvent): string | undefined {
  const { toolName, args, cwd, imageComponents } = tool as {
    toolName?: string;
    args?: { path?: string };
    cwd?: string;
    imageComponents?: Image[];
  };
  if (toolName !== "read" || typeof args?.path !== "string" || typeof cwd !== "string") return;
  if (imageComponents?.length !== 1 || !(imageComponents[0] instanceof Image)) return;
  const rows = imageComponents[0].render(event.width);
  if (event.y < event.height - rows.length || event.y >= event.height) return;
  const header = rows[0]?.slice(0, 128);
  if (!header?.startsWith("\x1b_G")) return;
  const columns = Number(/,c=(\d+)[,;]/.exec(header)?.[1]);
  if (!(event.x >= 0 && event.x < columns)) return;

  return resolveImagePath(cwd, args.path);
}

function resolveImagePath(cwd: string, input: string): string | undefined {
  const path = stripToolPathPrefix(input);
  if (!path || path.includes("\0")) return;
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  if (path.startsWith("file://")) {
    const file = uriToFile(path);
    return file.startsWith("/") && !file.includes("\0") ? file : undefined;
  }
  return resolve(cwd, path);
}

/** Pi has no image action hook. Keep its selection and expansion handlers intact. */
export function installImagePreview(open: (path: string) => void): () => void {
  const prototype: Component = ToolExecutionComponent.prototype;
  const previous = prototype.handleMouse;
  const handleMouse: NonNullable<Component["handleMouse"]> = function (this: Component, event) {
    if (event.type === "click" && event.button === "left") {
      const path = clickedPath(this, event);
      if (path) {
        open(path);
        return { handled: true, render: false };
      }
    }
    return previous?.call(this, event);
  };
  prototype.handleMouse = handleMouse;
  return () => {
    if (prototype.handleMouse === handleMouse) prototype.handleMouse = previous;
  };
}

/** Open the current file in macOS Preview without persisting transcript image data. */
export default function imagePreview(pi: ExtensionAPI): void {
  if (process.platform !== "darwin") return;
  let uninstall: (() => void) | undefined;
  pi.on("session_start", (_event, ctx) => {
    uninstall?.();
    if (ctx.mode !== "tui") return;
    uninstall = installImagePreview((path) => {
      execFile("/usr/bin/open", ["-b", "com.apple.Preview", path], (error) => {
        if (error) ctx.ui.notify(`Could not open in Preview: ${path}`, "error");
      });
    });
  });
  pi.on("session_shutdown", () => uninstall?.());
}
