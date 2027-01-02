import type { ReviewFinding, ReviewTaskResult } from "../../types.ts";
import { lineCount } from "./assessment-format.ts";

/** One overview row with the original report position and evidence range. */
export interface IndexedFinding {
  reused: boolean;
  finding: ReviewFinding;
  row: string;
}

function compareFindings(a: IndexedFinding, b: IndexedFinding): number {
  const priority = Number(b.finding.blocksAcceptance) - Number(a.finding.blocksAcceptance);
  if (priority) return priority;
  const left = a.finding.location;
  const right = b.finding.location;
  if (!left || !right) return Number(!left) - Number(!right);
  if (left.path !== right.path) return left.path < right.path ? -1 : 1;
  return left.startLine - right.startLine || left.endLine - right.endLine;
}

/** Write evidence once and index the same lines in the compact report. */
export function appendCurrentFindings(
  lines: string[],
  result: Extract<ReviewTaskResult, { status: "completed" }>,
  index: IndexedFinding[],
  stableReferences: readonly string[] | undefined,
): void {
  if (result.findings.length === 0) return;
  lines.push("", "Current findings:");
  let offset = lineCount(lines) + 2;
  for (const [position, finding] of result.findings.entries()) {
    const reference = `[${result.taskId}#${position}] `;
    const stableReference = stableReferences?.[position] ? `[${stableReferences[position]}] ` : "";
    const previous = result.reusedAssessments?.find((item) => item.findingPosition === position);
    const note = previous
      ? ` · Previously assessed: confirmed / relevant at ${previous.sourceReference}`
      : "";
    const heading = `- ${reference}${stableReference}${finding.title} [${finding.blocksAcceptance ? "blocking" : "non-blocking"}; impact ${finding.impact}; effort ${finding.effort}; confidence ${finding.confidence}]${note}`;
    const location = finding.location;
    const source = location
      ? `${location.path}:${location.startLine}-${location.endLine}`
      : "no location";
    const block = [
      heading,
      ...(location ? [`  Location: ${source}`] : []),
      `  ${finding.description}`,
      ...(previous
        ? [
            `  Assessment source: ${previous.sourceExecutionId} [${result.taskId}#${previous.sourcePosition}]. Still open; relevance is historical.`,
          ]
        : []),
    ];
    lines.push("", ...block);
    const limit = lineCount(block);
    index.push({
      finding,
      reused: !!previous,
      row: `${heading} · ${source} · offset=${offset} limit=${limit}`.replace(/[\r\n]+/gu, " "),
    });
    offset += limit + 1;
  }
}

/** Separate pending work without renumbering findings. */
export function appendFindingIndex(overview: string[], index: IndexedFinding[]) {
  const ordered = index.sort(compareFindings);
  const current = ordered.filter((entry) => !entry.reused);
  const reused = ordered.filter((entry) => entry.reused);
  if (current.length)
    overview.push(
      "",
      reused.length ? "Requires assessment:" : "Current findings:",
      ...current.map((entry) => entry.row),
    );
  if (reused.length)
    overview.push(
      "",
      "Unchanged open advisories (no repeat assessment):",
      ...reused.map((entry) => entry.row),
    );
}
