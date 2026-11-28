/** Parsing of `herdr` CLI output: JSON results on stdout, JSON errors on stderr. */

/** The `result` of a successful `herdr` call; `undefined` for empty or non-JSON output. */
export function parseResult(stdout: string): unknown {
  if (!stdout.trim()) return undefined;
  try {
    return (JSON.parse(stdout) as { result?: unknown }).result;
  } catch {
    return undefined;
  }
}

/** The message of a failed `herdr` call: Herdr's JSON error, else the first stderr line. */
export function errorText(result: { stderr: string; code: number }): string {
  const stderr = result.stderr.trim();
  try {
    const message = (JSON.parse(stderr) as { error?: { message?: string } }).error?.message;
    if (message) return message;
  } catch {
    // Not a Herdr JSON error; fall back to the first line.
  }
  return stderr.split("\n")[0] || `exit code ${result.code}`;
}
