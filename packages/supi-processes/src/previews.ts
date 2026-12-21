import { randomUUID } from "node:crypto";
import { closeSync, openSync, readSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { View } from "./session.ts";

/** Match the finished list window. Older IDs keep their filtered Bash preview
 * in one anonymous session file, never a path taken from a tool result. */
export class Previews {
  private readonly recent: View[] = [];
  private readonly saved = new WeakMap<View, { offset: number; length: number }>();
  private fd?: number;
  private offset = 0;

  private open() {
    const path = join(tmpdir(), `supi-processes-${randomUUID()}`);
    const fd = openSync(path, "wx+", 0o600);
    try {
      unlinkSync(path);
      return fd;
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }

  retain(view: View) {
    this.recent.push(view);
    if (this.recent.length <= 10) return;
    const older = this.recent.shift();
    if (!older?.output) return;
    try {
      this.fd ??= this.open();
      const bytes = Buffer.from(older.output);
      const length = writeSync(this.fd, bytes, 0, bytes.length, this.offset);
      if (length !== bytes.length) throw Error("Incomplete preview write");
      this.saved.set(older, { offset: this.offset, length });
      this.offset += length;
    } catch {
      older.output_notice = "Preview unavailable: session storage failed";
    }
    // The job, its settled promise and pending notices share this object.
    older.output = "";
  }

  snapshot(view: View): View {
    const saved = this.saved.get(view);
    if (!saved) return { ...view };
    if (this.fd !== undefined) {
      try {
        const bytes = Buffer.alloc(saved.length);
        if (readSync(this.fd, bytes, 0, saved.length, saved.offset) === saved.length)
          return { ...view, output: bytes.toString() };
      } catch {
        // A storage failure must not change the process outcome.
      }
    }
    return { ...view, output_notice: "Preview unavailable: session storage failed" };
  }

  close() {
    this.recent.length = 0;
    if (this.fd !== undefined) closeSync(this.fd);
    this.fd = undefined;
  }
}
