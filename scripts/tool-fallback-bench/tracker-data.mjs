// Issues of the benchmark's tracker tools (tracker-tools.ts), generated with a fixed seed. The
// list shows number, title, state, and labels; version and shell stand only in an issue's body,
// so a question about them needs the detail of every open issue: many direct calls, or one script.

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
