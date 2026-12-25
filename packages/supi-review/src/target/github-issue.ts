import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { REVIEW_LIMITS } from "../review-limits.ts";
import type { ReviewInput } from "../types.ts";
import { sha256 } from "./hash.ts";

const run = promisify(execFile);

/** Private to one preparation. Only selected excerpts leave the criteria resolver. */
export interface FrozenIssue {
  body: string;
  githubIssue: string;
  url: string;
  fetchedAt: string;
  sha256: string;
}

function requestFailure(githubIssue: string, signal: AbortSignal, error: unknown) {
  // CLI diagnostics can contain credentials or the private response itself.
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  if (signal.aborted) return new Error(`${githubIssue}: GitHub request canceled or timed out.`);
  if (code === "ENOENT") return new Error("GitHub issue sources require gh on PATH.");
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")
    return new Error(`${githubIssue}: GitHub response exceeds the size limit.`);
  if (error instanceof SyntaxError) return new Error(`Invalid GitHub response for ${githubIssue}.`);
  const status =
    error instanceof Error && "stderr" in error && typeof error.stderr === "string"
      ? /\(HTTP ([45]\d{2})\)/.exec(error.stderr)?.[1]
      : undefined;
  const label = `Cannot read ${githubIssue}${status ? ` (HTTP ${status})` : ""}.`;
  if (status === "404" || status === "410")
    return new Error(`${label} Check the reference and issue access.`);
  if (code === 4 || status === "401") return new Error(`${label} Check gh authentication.`);
  if (status === "403" || status === "429")
    return new Error(`${label} Check issue access and API limits.`);
  return new Error(`${label} Check connectivity, GitHub availability and gh authentication.`);
}

async function fetchIssue(githubIssue: string, signal: AbortSignal): Promise<FrozenIssue> {
  const [repo, number] = githubIssue.split("#");
  const url = `https://github.com/${repo}/issues/${number}`;
  let response: unknown;
  try {
    const { stdout } = await run(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "--method",
        "GET",
        "-H",
        "Accept: application/vnd.github.raw+json",
        `repos/${repo}/issues/${number}`,
      ],
      {
        env: { ...process.env, GH_PROMPT_DISABLED: "1" },
        signal,
        maxBuffer: REVIEW_LIMITS.criteriaFileBytes,
      },
    );
    response = JSON.parse(stdout);
  } catch (error) {
    throw requestFailure(githubIssue, signal, error);
  }
  if (!response || typeof response !== "object")
    throw new Error(`Invalid GitHub response for ${githubIssue}.`);
  if ("pull_request" in response)
    throw new Error(`${githubIssue} is a pull request, not an issue.`);
  if (
    !("html_url" in response) ||
    typeof response.html_url !== "string" ||
    response.html_url.toLowerCase() !== url
  )
    throw new Error(
      `Unexpected issue returned for ${githubIssue}. After a transfer or rename, start a fresh review with the new reference.`,
    );
  if (!("body" in response) || typeof response.body !== "string" || !response.body.trim())
    throw new Error(`Empty GitHub issue: ${githubIssue}.`);
  return {
    githubIssue,
    url,
    fetchedAt: new Date().toISOString(),
    body: response.body,
    sha256: sha256(response.body),
  };
}

/** Bound the whole preparation, not just individual requests. Never consult project profiles. */
export async function freezeIssues(review: ReviewInput, signal?: AbortSignal) {
  const issues = new Map<string, FrozenIssue>();
  const timeout = AbortSignal.timeout(30_000);
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
  for (const task of review.tasks) {
    for (const source of task.sources ?? []) {
      if ("githubIssue" in source && !issues.has(source.githubIssue)) {
        request.throwIfAborted();
        issues.set(source.githubIssue, await fetchIssue(source.githubIssue, request));
      }
    }
  }
  return issues;
}
