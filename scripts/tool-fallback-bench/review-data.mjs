// Review comments for `file-classify-reviews`: 300 of the 1030 manually labelled Python code review
// comments of busraicoz/crc-py-dataset (MIT, data/review-comments.LICENSE) at commit 4176ac00,
// every third or so in the order of their GitHub comment ids, without the category
// `false positive` and without comments shorter than 20 characters. The comments are lowercased
// by the dataset; the diff hunks are cut at 600 characters. `kind` is the dataset's category and
// the reference; the fixture file does not contain it.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scoreNumbers } from "./tracker-data.mjs";

/** @type {Array<{ id: number, repo: string, file: string, comment: string, code: string, kind: string }>} */
export const REVIEW_COMMENTS = readFileSync(
  new URL("./data/review-comments.jsonl", import.meta.url),
  "utf8",
)
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

export const REVIEWS = { path: "reviews/comments.jsonl" };

/**
 * Every seventh comment without its diff hunk: 43 comments in a 15 kB file, which fits one tool
 * result by a wide margin.
 */
export const FEW_REVIEW_COMMENTS = REVIEW_COMMENTS.filter((_entry, index) => index % 7 === 0).map(
  ({ code: _code, ...entry }) => entry,
);

/** Write `comments` without their category, one JSON object per line. */
function writeComments(dir, comments) {
  const target = join(dir, REVIEWS.path);
  mkdirSync(dirname(target), { recursive: true });
  const lines = comments.map(({ kind: _kind, ...shown }) => JSON.stringify(shown));
  writeFileSync(target, `${lines.join("\n")}\n`);
}

export const writeReviewComments = (dir) => writeComments(dir, REVIEW_COMMENTS);
export const writeFewReviewComments = (dir) => writeComments(dir, FEW_REVIEW_COMMENTS);

/** Score an answer of the `file-classify-reviews` tasks against the comments labelled `functional`. */
export function scoreReviewAnswer(answer, comments = REVIEW_COMMENTS) {
  const wanted = comments.filter((entry) => entry.kind === "functional").map((entry) => entry.id);
  return scoreNumbers(answer, wanted, new Set(comments.map((entry) => entry.id)), /#(\d{4})\b/g);
}
