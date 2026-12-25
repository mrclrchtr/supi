import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Install a file-backed gh stand-in in a caller-owned directory on PATH. */
export function installOfflineIssue(bin: string) {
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
