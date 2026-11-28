import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getNativeClipboard } from "@earendil-works/pi-tui";

/**
 * Read the system clipboard the way Pi's main editor handles `app.clipboard.pasteImage`:
 * copied files become their paths, an image becomes a temporary file path, and text is
 * the fallback. Returns `undefined` when the clipboard has nothing insertable.
 *
 * Uses pi-tui's native clipboard helper (macOS, Windows, Linux/X11). Pi's extra Linux
 * backends (`wl-paste`, `xclip`, WSL PowerShell) and BMP-to-PNG conversion are not public
 * APIs, so those clipboards fall through to text.
 */
export async function readClipboardPaste(): Promise<string | undefined> {
  const clipboard = getNativeClipboard();
  if (!clipboard) return undefined;

  const filePaths = await clipboard.getFilePaths?.();
  if (filePaths?.length) {
    if (filePaths.some((filePath) => /\p{Cc}/u.test(filePath))) {
      throw new Error("Clipboard file path contains control characters");
    }
    return filePaths.join("\n");
  }

  const image = await clipboard.getImage();
  const extension = image?.length ? imageExtension(image) : undefined;
  if (image && extension) {
    const filePath = join(tmpdir(), `pi-clipboard-${randomUUID()}.${extension}`);
    await writeFile(filePath, image);
    return filePath;
  }

  return (await clipboard.getText()) || undefined;
}

function imageExtension(bytes: Uint8Array): string | undefined {
  const ascii = (offset: number, text: string) =>
    [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  if (bytes[0] === 0x89 && ascii(1, "PNG")) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "webp";
  return undefined;
}
