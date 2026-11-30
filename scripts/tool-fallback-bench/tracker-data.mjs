// Issues of the benchmark's tracker tools (tracker-tools.ts), generated with a fixed seed. The
// list shows number, title, state, and labels; version and shell stand only in an issue's body,
// so a question about them needs the detail of every open issue: many direct calls, or one script.

import { readFileSync } from "node:fs";
import { seeded } from "./reduce-materials.mjs";

const AREAS = ["completion", "parser", "usage", "locale", "middleware", "validation", "command"];
const SYMPTOMS = ["crashes", "prints the wrong default", "ignores the alias", "hangs", "regressed"];
const LABELS = ["bug", "enhancement", "docs", "help wanted", "needs repro", "typescript", "esm"];
const SHELLS = ["bash", "zsh", "fish", "powershell"];
const VERSIONS = ["17.6.2", "17.7.2", "18.0.0"];

const pick = (random, items) => items[Math.floor(random() * items.length)];
const range = (count) => Array.from({ length: count }, (_, index) => index);

/** What the task asks for: open issues reported against this version and shell. */
export const WANTED = { version: "18.0.0", shell: "zsh" };

function generate() {
  const random = seeded(17);
  return range(120).map((index) => {
    const area = pick(random, AREAS);
    return {
      number: 4300 + index * 3,
      title: `${area}: ${pick(random, SYMPTOMS)} with ${pick(random, AREAS)} options`,
      state: random() < 0.65 ? "open" : "closed",
      labels: [...new Set([pick(random, LABELS), pick(random, LABELS)])],
      area,
      author: `user${Math.floor(random() * 900)}`,
      version: pick(random, VERSIONS),
      shell: pick(random, SHELLS),
      comments: range(3 + Math.floor(random() * 4)).map(() => ({
        author: `user${Math.floor(random() * 900)}`,
        body: range(3)
          .map(
            () => `I see this too when ${pick(random, AREAS)} runs: it ${pick(random, SYMPTOMS)}.`,
          )
          .join(" "),
      })),
    };
  });
}

export const TRACKER_ISSUES = generate();

const matches = (issue) => issue.version === WANTED.version && issue.shell === WANTED.shell;

/** Numbers of the issues the task asks for. */
export const WANTED_NUMBERS = TRACKER_ISSUES.filter(
  (issue) => issue.state === "open" && matches(issue),
).map((issue) => issue.number);

/** Closed issues with the same version and shell; an answer that names one is wrong. */
export const CLOSED_NUMBERS = TRACKER_ISSUES.filter(
  (issue) => issue.state === "closed" && matches(issue),
).map((issue) => issue.number);

/** One line per issue, as `issue_list` returns it. */
export function listEntry({ number, title, state, labels }) {
  return { number, title, state, labels };
}

/** The full issue, as `issue_get` returns it. */
export function issueDetail(issue) {
  const body = [
    `### Environment\n- yargs version: ${issue.version}\n- Shell: ${issue.shell}\n- Node.js: 22.11.0`,
    `### What happened\nWhen ${issue.area} runs, it ${issue.title.split(": ")[1]}. I expected the documented behavior. This started after I upgraded; before that the same command line worked.`,
    "### Steps to reproduce\n1. Create a script with two commands and three options.\n2. Run it with the options in a different order.\n3. Compare the output with the documentation.",
  ].join("\n\n");
  return { ...listEntry(issue), author: issue.author, body, comments: issue.comments };
}

// Second data set: issues of four kinds whose wording shares its keywords, so that telling them
// apart needs the meaning of the text. Its own seed keeps the first data set unchanged.

const APIS = ["command", "option", "middleware", "completion", "check", "coerce", "config"];

/** Body paragraphs by kind. Defects mention the documentation, and documentation issues throw. */
const KIND_TEXTS = {
  docs: [
    "The README example for `.{api}()` passes a string, but the function only accepts an object. Running the example as written throws.",
    "The guide for {area} still describes how it worked before v17. The code does the right thing; the text is outdated.",
    "Nothing in the API reference says that `.{api}()` has to be called before `.parse()`. I only found out by reading the source.",
    "The page on {area} links to an advanced section that does not exist, and its sample output is cut off in the middle.",
    "The JSDoc of `{api}` lists a third parameter. There is no such parameter in the signature.",
    "It took me an hour to learn that {area} needs strict mode. Please write that down where people look for it.",
  ],
  defect: [
    "I followed the documentation for `.{api}()` step by step and the process still exits with code 1.",
    "According to the README this prints the default value, and it did until 17.7.2. Since the upgrade the output is empty.",
    "`.{api}()` throws a TypeError as soon as the option has an alias. Without the alias it works.",
    "{area} hangs when stdin is not a TTY. The same script finishes in a terminal.",
    "The example from the guide is correct, I checked it against the source, but {area} returns the keys in the wrong order.",
  ],
  feature: [
    "It would help if `.{api}()` accepted a callback. Today I copy the example from the docs and patch it by hand.",
    "Please add a flag that turns {area} off for a single command.",
    "Could `.{api}()` return the parsed value instead of the instance? The reference describes the current behavior well, I just need the other one.",
  ],
  question: [
    "Is `.{api}()` meant to work with async handlers? I have not tried it yet and wanted to ask first.",
    "How do I combine {area} with subcommands? A pointer to an example project is enough.",
    "Which of `.{api}()` and `.config()` wins when both set the same key? Just curious before I rely on it.",
  ],
};
const KINDS = ["docs", "defect", "defect", "feature", "question"];

function generateKinds(count, seed) {
  const random = seeded(seed);
  return range(count).map((index) => {
    const kind = pick(random, KINDS);
    const area = pick(random, AREAS);
    const api = pick(random, APIS);
    const fill = (text) => text.replaceAll("{area}", area).replaceAll("{api}", api);
    return {
      number: 4300 + index * 3,
      title: `.${api}() and ${area}`,
      state: random() < 0.65 ? "open" : "closed",
      labels: [pick(random, ["needs triage", "confirmed", "stale"])],
      kind,
      author: `user${Math.floor(random() * 900)}`,
      text: fill(pick(random, KIND_TEXTS[kind])),
      comments: range(1 + Math.floor(random() * 3)).map(() => ({
        author: `user${Math.floor(random() * 900)}`,
        body: "Same here, subscribing to this issue.",
      })),
    };
  });
}

export const KIND_ISSUES = generateKinds(120, 23);
/** The same kinds five times as often: too many bodies to read in one script result. */
export const KIND_ISSUES_LARGE = generateKinds(600, 29);

/** The full issue of the second data set, as `issue_get` returns it. */
export function kindDetail(issue) {
  const body = `### Environment\n- yargs version: 18.0.0\n- Node.js: 22.11.0\n\n### Description\n${issue.text}`;
  return { ...listEntry(issue), author: issue.author, body, comments: issue.comments };
}

/**
 * Precision and recall of the issue numbers an answer names, against `wanted`. Only the last line
 * that names an issue counts, because an answer also names issues it looked at and left out, and
 * some answers add a remark after the list.
 * @param {RegExp} pattern Global pattern whose first group is an issue number.
 */
export function scoreNumbers(answer, wanted, known, pattern) {
  const numbersOf = (line) =>
    [...line.matchAll(pattern)].map((match) => Number(match[1])).filter((n) => known.has(n));
  const lines = answer.split("\n").map(numbersOf);
  const named = new Set(lines.findLast((numbers) => numbers.length > 0) ?? []);
  const hits = wanted.filter((number) => named.has(number)).length;
  const precision = named.size === 0 ? 0 : hits / named.size;
  const recall = hits / wanted.length;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { named: named.size, precision, recall, f1 };
}

/** Score an answer of the `tracker-classify-kind` tasks against the open documentation issues. */
export function scoreDocsAnswer(answer, issues = KIND_ISSUES) {
  const wanted = issues
    .filter((issue) => issue.state === "open" && issue.kind === "docs")
    .map((issue) => issue.number);
  return scoreNumbers(answer, wanted, new Set(issues.map((issue) => issue.number)), /\b(\d{4})\b/g);
}

// Third data set: issues of mrclrchtr/supi that carry the label `bug` or `enhancement`, fetched on
// 2026-11-30 with `gh issue list --state all --json number,title,state,labels,body`. Bodies are
// cut at 4000 characters. The label is the reference and is not shown by the tools; it was set by
// people and agents during triage, so it is noisy. The texts are all different and add up to
// about 380 kB, more than a script can return for the model to read.

/** @type {Array<{ number: number, title: string, state: string, kind: string, body: string }>} */
export const REAL_ISSUES = readFileSync(
  new URL("./data/supi-issues.jsonl", import.meta.url),
  "utf8",
)
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

/** The issue of the third data set as `issue_list` and as `issue_get` return it. */
export const realEntry = ({ number, title, state }) => ({ number, title, state, labels: [] });
export const realDetail = (issue) => ({ ...realEntry(issue), body: issue.body, comments: [] });

/** Score an answer of `tracker-classify-real` against the issues labelled `bug`. */
export function scoreBugAnswer(answer) {
  const wanted = REAL_ISSUES.filter((issue) => issue.kind === "bug").map((issue) => issue.number);
  return scoreNumbers(
    answer,
    wanted,
    new Set(REAL_ISSUES.map((issue) => issue.number)),
    /#(\d+)\b/g,
  );
}
