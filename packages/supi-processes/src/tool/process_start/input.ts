import { RE2JS } from "re2js";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

const pattern = Type.String({ minLength: 1, maxLength: 512 });

/** Match a literal or RE2 search on one line of live Bash output. */
export const notifyOn = Type.Array(
  Type.Object(
    {
      text: Type.Optional(pattern),
      regex: Type.Optional(pattern),
      repeat: Type.Optional(Type.Boolean()),
    },
    {
      additionalProperties: false,
      description: "Exactly one of text or regex; repeat defaults to false.",
    },
  ),
  { maxItems: 8 },
);

/** Compile every rule before admission, including for callers bypassing Pi validation. */
function compileRules(input: Static<typeof notifyOn>) {
  if (!Value.Check(notifyOn, input)) throw new Error("Invalid notifyOn rules");
  return input.map(({ text, regex, repeat }, index) => {
    const rule = index + 1;
    if (text !== undefined && regex === undefined)
      return { rule, repeat, test: (line: string) => line.includes(text) };
    if (regex === undefined || text !== undefined)
      throw new Error(`notifyOn rule ${rule} requires exactly one of text or regex`);
    try {
      const re = RE2JS.compile(regex);
      if (re.programSize() > 4096) throw new Error("Pattern too complex");
      return { rule, repeat, test: (line: string) => re.test(line) };
    } catch (cause) {
      throw new Error(`Invalid or unsupported notifyOn regex in rule ${rule}`, { cause });
    }
  });
}

/** Per-rule counts and absolute references only; no log or pattern text reaches Pi. */
export type Match = { rule: number; count: number; first: number; last: number };

function scan(
  rule: ReturnType<typeof compileRules>[number] & { last: number },
  lines: string[],
  firstLine: number,
  cursor: number,
) {
  if (!rule.repeat && rule.last) return;
  let match: Match | undefined;
  const start = Math.max(firstLine, cursor, rule.last + 1);
  for (let i = start - firstLine; i < lines.length; i++) {
    if (!rule.test(lines[i])) continue;
    rule.last = firstLine + i;
    match ??= { rule: rule.rule, count: 0, first: rule.last, last: rule.last };
    match.count++;
    match.last = rule.last;
    if (!rule.repeat) break;
  }
  return match;
}

/** Pi snapshots overlap. Only the last observed line may still grow; a match on
 * that line must not fire again when another chunk extends or terminates it. */
export function watchOutput(input: Static<typeof notifyOn>) {
  const rules = compileRules(input).map((rule) => ({ ...rule, last: 0 }));
  let cursor = 1;
  return ({ output, firstLine }: { output: string; firstLine?: number }) => {
    const matches: Match[] = [];
    if (!output || firstLine === undefined) return matches;
    const lines = output.split("\n");
    if (output.endsWith("\n")) lines.pop();
    for (const rule of rules) {
      const match = scan(rule, lines, firstLine, cursor);
      if (match) matches.push(match);
    }
    cursor = Math.max(cursor, firstLine + lines.length - 1);
    return matches;
  };
}
