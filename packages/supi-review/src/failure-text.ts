import { stripVTControlCharacters } from "node:util";
import { redactDebugData } from "@mrclrchtr/supi-core/debug";

/** Strip terminal controls before redacting secrets. Callers own line layout and limits. */
export function sanitizeReviewFailureText(value: string): string {
  const normalized = stripVTControlCharacters(value)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, (character) => (character === "\n" ? character : ""));
  const marker = "[REDACTED]";
  // biome-ignore lint/security/noSecrets: this is a secret-key-name matcher, not a secret.
  const secretName = "(?:token|password|passwd|secret|api[_-]?key|authorization|credential)";
  const keyed = new RegExp(
    `(\\b[A-Za-z0-9_]*${secretName}[A-Za-z0-9_]*\\b\\s*[:=]\\s*)(?:\\"[^\\"]*\\"|'[^']*'|\\S+)`,
    "gi",
  );
  const json = new RegExp(`(\\"${secretName}\\"\\s*:\\s*)\\"[^\\"]*\\"`, "gi");
  const bearer = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
  return redactDebugData(normalized)
    .replace(json, (_match, prefix: string) => `${prefix}"${marker}"`)
    .replace(keyed, (_match, prefix: string) => `${prefix}${marker}`)
    .replace(bearer, `Bearer ${marker}`)
    .trim();
}
