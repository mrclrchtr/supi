import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ExtensionAPI, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
import { type Component, Image, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { uriToFile } from "@mrclrchtr/supi-core/path";

interface ImageSource {
  data: string;
  mimeType: string;
}

/** Only Kitty placements are clickable. Ignore text fallbacks and blank cells to the right. */
function imageColumns(rows: readonly string[]): number {
  const header = rows[0]?.slice(0, 128);
  if (!header?.startsWith("\x1b_G")) return 0;
  return Number(/,c=(\d+)[,;]/.exec(header)?.[1] ?? 0);
}

/** Both tool shells end with Pi's image components, each preceded by a one-row spacer. */
function imageIndex(imageComponents: Image[], event: TuiMouseEvent): number | undefined {
  if (event.x < 0 || event.y < 0 || event.y >= event.height) return;
  let bottom = event.height;
  for (let i = imageComponents.length - 1; i >= 0; i--) {
    const image = imageComponents[i];
    if (!(image instanceof Image)) return;
    const rows = image.render(event.width);
    const top = bottom - rows.length;
    if (event.y >= top) return event.x < imageColumns(rows) ? i : undefined;
    bottom = top - 1;
    if (event.y === bottom) return;
  }
  return;
}

/** Only a single read image maps unambiguously to a file. Never infer paths from other tools. */
function clickedImage(tool: Component, event: TuiMouseEvent): string | ImageSource | undefined {
  const { toolName, args, cwd, imageComponents, imageSources } = tool as {
    toolName?: string;
    args?: { path?: string };
    cwd?: string;
    imageComponents?: Image[];
    imageSources?: ImageSource[];
  };
  if (!imageComponents) return;
  const index = imageIndex(imageComponents, event);
  if (index === undefined) return;
  if (
    toolName === "read" &&
    imageComponents.length === 1 &&
    typeof args?.path === "string" &&
    // Older sessions used @ as a marker. Only the stored image is unambiguous.
    !args.path.startsWith("@") &&
    typeof cwd === "string"
  ) {
    return resolveImagePath(cwd, args.path);
  }
  return imageSources?.length === imageComponents.length ? imageSources[index] : undefined;
}

function resolveImagePath(cwd: string, path: string): string | undefined {
  if (!path || path.includes("\0")) return;
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  if (path.startsWith("file://")) {
    const file = uriToFile(path);
    return file.startsWith("/") && !file.includes("\0") ? file : undefined;
  }
  return resolve(cwd, path);
}

const extensions = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/bmp", "bmp"],
]);

/** Pi has no image action hook. Keep its selection and expansion handlers intact. */
export function installImagePreview(
  open: (path: string) => void,
  warn: (message: string) => void = () => {},
) {
  const prototype: Component = ToolExecutionComponent.prototype;
  const previous = prototype.handleMouse;
  let directory: string | undefined;
  let nextId = 0;
  let closed = false;
  // Serialize clicks so concurrent writes share one private directory and shutdown can drain them.
  let pending = Promise.resolve();
  async function openCopy(source: ImageSource) {
    if (closed) return;
    const extension = extensions.get(source.mimeType);
    if (!extension) {
      warn("Unsupported image format for Preview.");
      return;
    }
    directory ??= await mkdtemp(join(tmpdir(), "supi-preview-"));
    const path = join(directory, `image-${++nextId}.${extension}`);
    await writeFile(path, source.data, { encoding: "base64", flag: "wx", mode: 0o600 });
    if (!closed) open(path);
  }
  const handleMouse: NonNullable<Component["handleMouse"]> = function (this: Component, event) {
    if (event.type === "click" && event.button === "left") {
      const target = clickedImage(this, event);
      if (target) {
        if (typeof target === "string") open(target);
        else {
          pending = pending
            .then(() => openCopy(target))
            .catch(() => {
              if (!closed) warn("Could not save the image for Preview.");
            });
        }
        return { handled: true, render: false };
      }
    }
    return previous?.call(this, event);
  };
  prototype.handleMouse = handleMouse;
  return async () => {
    closed = true;
    if (prototype.handleMouse === handleMouse) prototype.handleMouse = previous;
    await pending;
    if (directory)
      await rm(directory, { recursive: true, force: true }).catch(() =>
        warn("Could not remove temporary Preview images."),
      );
  };
}

/** Open original read files or temporary copies of other tool images on macOS. */
export default function imagePreview(pi: ExtensionAPI): void {
  if (process.platform !== "darwin") return;
  let uninstall: (() => Promise<void>) | undefined;
  pi.on("session_start", async (_event, ctx) => {
    await uninstall?.();
    if (ctx.mode !== "tui") return;
    const warn = (message: string) => ctx.ui.notify(message, "error");
    uninstall = installImagePreview((path) => {
      execFile("/usr/bin/open", ["-b", "com.apple.Preview", path], (error) => {
        if (error) warn(`Could not open in Preview: ${path}`);
      });
    }, warn);
  });
  pi.on("session_shutdown", async () => {
    await uninstall?.();
    uninstall = undefined;
  });
}
