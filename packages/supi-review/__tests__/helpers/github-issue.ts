import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, vi } from "vitest";

/** Exercise the real gh invocation without network access or changes to the reviewed tree. */
export function fakeIssue() {
  const bin = mkdtempSync(join(tmpdir(), "supi-review-gh-"));
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(bin, { recursive: true, force: true });
  });
  const url = "https://github.com/owner/repo/issues/123";
  const cli = join(bin, "gh");
  writeFileSync(
    cli,
    `#!/bin/sh
printf '%s\\n' "$*" >> "$0.calls"
cat "$0.response" 2>/dev/null || { echo "gh: private error (HTTP 503)" >&2; exit 1; }
`,
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  return {
    url,
    calls: () => readFileSync(`${cli}.calls`, "utf8").trim().split("\n"),
    update(body: string | null, extra = {}) {
      writeFileSync(
        `${cli}.response`,
        JSON.stringify({ html_url: url, number: 123, body, ...extra }),
      );
    },
    fail: () => rmSync(`${cli}.response`),
  };
}
