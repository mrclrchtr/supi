import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, vi } from "vitest";
import { installOfflineIssue } from "./offline-issue.ts";

/** Exercise the real gh invocation without network access or changes to the reviewed tree. */
export function fakeIssue() {
  const bin = mkdtempSync(join(tmpdir(), "supi-review-gh-"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(bin, { recursive: true, force: true });
  });
  const issue = installOfflineIssue(bin);
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  return issue;
}
