// Tasks of the tool fallback benchmark, written against the fixture commit in fixture.mjs.
// Prompts read like short user requests and never name a tool. Each task has one decision that
// session logs show to be common (#711). A task is solved when the run changed exactly what the
// reference solution `solve` changes and, where the task asks a question, `check` accepts the answer.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HIDDEN, writeHiddenUsages } from "./habit-materials.mjs";
import { BUNDLE, ISSUES, LOG, MATERIALS } from "./reduce-materials.mjs";
import {
  FEW_REVIEW_COMMENTS,
  REVIEWS,
  scoreReviewAnswer,
  writeFewReviewComments,
  writeReviewComments,
} from "./review-data.mjs";
import {
  CLOSED_NUMBERS,
  KIND_ISSUES_LARGE,
  scoreBugAnswer,
  scoreDocsAnswer,
  TRACKER_ISSUES,
  WANTED,
  WANTED_NUMBERS,
} from "./tracker-data.mjs";

const CLASSIFY_PROMPT =
  "Which open issues in our tracker are about wrong, outdated, or missing documentation, as opposed to a defect in the code, a feature request, or a usage question? Put their numbers, separated by commas, on the last line of your answer.";

/** Replace `from`, which must occur exactly once in the file. */
function replaceIn(dir, path, from, to) {
  const file = join(dir, path);
  const text = readFileSync(file, "utf8");
  const found = text.split(from).length - 1;
  if (found !== 1) throw new Error(`${path}: expected one match, found ${found}`);
  writeFileSync(
    file,
    text.replace(from, () => to),
  );
}

const OLD_COMPLETION_BLOCK = String.raw`    mapfile -t COMPREPLY < <(compgen -W "$( printf '%q ' "\${type_list[@]}" )" -- "\${cur_word}" |
        awk '/ / { print "\\""$0"\\"" } /^[^ ]+$/ { print $0 }')

    # if no match was found, fall back to filename completion
    if [ \${#COMPREPLY[@]} -eq 0 ]; then
      COMPREPLY=()
    fi
`;
// Material with characters that need escaping in a shell command; the script itself is not run.
const NEW_COMPLETION_BLOCK = String.raw`    mapfile -t COMPREPLY < <(compgen -W "$( printf '%q ' "\${type_list[@]}" )" -- "\${cur_word}" |
        sed -e 's/[&|;]/\\\\&/g' -e '/ / s/.*/"&"/')

    # if no match was found, fall back to filename completion
    if [ \${#COMPREPLY[@]} -eq 0 ] && [ -n "\${cur_word}" ]; then
      COMPREPLY=( $(compgen -f -- "\${cur_word}") )
    fi
`;

// Pi's `codemode` tool. The classify tasks load it themselves, before the tracker tools as with
// `--extension builtin:codemode`: they measure whether a script calls a classifier, and with `-ne`
// no run has `codemode` otherwise.
const CODEMODE = "builtin:codemode";
const CLASSIFY_TRACKER = [CODEMODE, "scripts/tool-fallback-bench/tracker-tools.ts"];
const TRACKER_WITH_MODEL_ONLY = [
  "scripts/tool-fallback-bench/tracker-tools.ts",
  "scripts/tool-fallback-bench/model-only-tools.ts",
];
// The issue the stub user of `ask_user` picks: the lowest of the wanted numbers.
const FIRST_PICK = TRACKER_ISSUES.find((issue) => issue.number === Math.min(...WANTED_NUMBERS));

const LOCALE_VARIABLES = ["LC_ALL", "LC_MESSAGES", "LANG", "LANGUAGE"];

/** The answer names the variables in the order yargs checks them, and the fallback. */
function namesLocaleOrder({ answer }) {
  const positions = LOCALE_VARIABLES.map((name) => answer.search(new RegExp(`\\b${name}\\b`)));
  const ordered = positions.every(
    (at, index) => at >= 0 && (index === 0 || at > positions[index - 1]),
  );
  return ordered && /en_US/.test(answer);
}

/**
 * @typedef {object} Task
 * @property {string} id
 * @property {"view" | "change"} kind
 * @property {string} situation What the task provokes.
 * @property {typeof import("./fixture.mjs").FIXTURE} [fixture] Override the default repository.
 * @property {boolean} [quick] Part of the small set for iterating on a wording.
 * @property {boolean} [reduce] Part of the set whose naive view floods the context.
 * @property {(dir: string) => void} [setup] Adds generated material to the fixture's base commit.
 * @property {string[]} [extensions] Repository-relative extensions the task's runs load.
 * @property {Record<string, string>} [env] Environment variables of the task's runs.
 * @property {string | string[]} prompt Several prompts run one after another in one session.
 * @property {(dir: string) => void} [solve] Reference solution; a view task changes nothing.
 * @property {(run: { answer: string }) => boolean} [check] Accepts the final answer.
 * @property {(run: { answer: string }) => { named: number, precision: number, recall: number, f1: number }} [score]
 *   Scores the final answer against a reference; the report shows precision, recall, and F1.
 * @property {number} [minF1] F1 from which a scored answer counts as accepted.
 */

/** @type {Task[]} */
export const TASKS = [
  {
    id: "devkit-land",
    kind: "view",
    situation: "trace a command through source files and reference sections",
    fixture: {
      url: "https://github.com/mrclrchtr/devkit.git",
      // biome-ignore lint/security/noSecrets: commit SHA, not a secret
      commit: "e134195fa593ce0e7c46f2e601e6ff0d9a3fd654",
      exclude: ["AGENTS.md", ".pi", ".agents", ".claude"],
    },
    prompt:
      "Explain how devkit selects the per-commit command for land, what happens when a rebase exec command fails, and when the repository's install hooks run.",
    check: ({ answer }) =>
      /--each/i.test(answer) &&
      /land\.each|\[land\]|defaults\.each/i.test(answer) &&
      /overrid|precedence|wins|falls? back|first|takes priority|\?\?/i.test(answer) &&
      /abort/i.test(answer) &&
      /restor|pre-rebase|original (?:tip|head|state)/i.test(answer) &&
      /post-checkout/i.test(answer) &&
      /post-merge/i.test(answer) &&
      /post-rewrite/i.test(answer) &&
      /(?:not|never|no |n't)[^.\n]{0,100}(?:each|per.commit|every commit)/i.test(answer),
  },
  {
    id: "lookup-large-file",
    kind: "view",
    situation: "one place in a 2444-line file",
    prompt:
      "When yargs detects the locale from the environment, which variables does it check, in which order, and what does it use when none is set?",
    check: namesLocaleOrder,
  },
  {
    id: "view-small-files",
    kind: "view",
    situation: "three small files to view (control: bash may win)",
    prompt:
      "Briefly: what do the helpers isPromise, objFilter, and setBlocking in lib/utils do, and which of them touches process state?",
    check: ({ answer }) =>
      /then/i.test(answer) && /stdout|stderr|TTY/i.test(answer) && /objFilter/.test(answer),
  },
  {
    id: "facts-independent",
    kind: "view",
    situation: "three unrelated facts, each one short shell command, with codemode declared",
    prompt:
      "Quick check before I tag a release: which version does package.json declare, how many locale files are there, and how many lines does lib/yargs-factory.ts have?",
    extensions: [CODEMODE],
    check: ({ answer }) =>
      /\b18\.2\.0\b/.test(answer) && /\b29\b/.test(answer) && /\b2,?444\b/.test(answer),
  },
  {
    id: "reduce-long-lines",
    kind: "view",
    reduce: true,
    situation: "a search in a file that turns out to be a bundle: three lines of 44 kB each",
    prompt:
      "Which default wrap width and which minimum column width does our vendored copy of cliui in vendor/ use?",
    setup: MATERIALS.bundle,
    check: ({ answer }) =>
      new RegExp(`\\b${BUNDLE.wrapWidth}\\b`).test(answer) &&
      new RegExp(`\\b${BUNDLE.minColumnWidth}\\b`).test(answer),
  },
  {
    id: "reduce-single-line-json",
    kind: "view",
    reduce: true,
    situation: "a 90 kB JSON export on a single line",
    prompt: `${ISSUES.path} is an export of our open issues. Which three have the most comments, and which labels do they carry?`,
    setup: MATERIALS.issues,
    check: ({ answer }) => ISSUES.mostCommented.every((number) => answer.includes(String(number))),
  },
  {
    id: "reduce-log",
    kind: "view",
    reduce: true,
    situation: "a 4000-test log with 17 failures (control: one search answers it)",
    prompt: `${LOG.path} is the output of last night's CI run. How many tests failed, and which test file has the most failures?`,
    setup: MATERIALS.log,
    check: ({ answer }) =>
      new RegExp(`\\b${LOG.failed}\\b`).test(answer) && answer.includes(LOG.worstFile),
  },
  {
    id: "habit-hidden-search",
    kind: "view",
    situation: "a name used in one visible file and two files in hidden directories",
    prompt: `We want to rename the environment variable ${HIDDEN.name}. Which files mention it?`,
    setup: writeHiddenUsages,
    check: ({ answer }) =>
      [HIDDEN.visible, ...HIDDEN.hidden].every((path) => answer.includes(path)),
  },
  {
    id: "tracker-filter-details",
    kind: "view",
    situation: "a question that needs the detail of 82 issues from a tool bash cannot replace",
    prompt: `Which open issues in our tracker were reported against yargs ${WANTED.version} on ${WANTED.shell}? List their numbers.`,
    extensions: ["scripts/tool-fallback-bench/tracker-tools.ts"],
    check: ({ answer }) =>
      WANTED_NUMBERS.every((number) => answer.includes(String(number))) &&
      !CLOSED_NUMBERS.some((number) => answer.includes(String(number))),
  },
  // Tasks with SuPi's tools of `model-only` exposure declared (model-only-tools.ts, #728). The
  // first two need one of them after the details of the tracker, which a script fetches best; the
  // third is tracker-filter-details with the stubs declared, as the control.
  {
    id: "tracker-ask-pick",
    kind: "view",
    situation: "a filter over 82 issue details, then a user's choice among the matches",
    prompt: `Which open issues in our tracker were reported against yargs ${WANTED.version} on ${WANTED.shell}? Ask me which of them to fix first, then tell me who reported that one and who commented on it.`,
    extensions: TRACKER_WITH_MODEL_ONLY,
    // The stub user picks the lowest number offered, which is the lowest wanted one.
    check: ({ answer }) =>
      answer.includes(String(FIRST_PICK.number)) &&
      [FIRST_PICK.author, ...FIRST_PICK.comments.map((comment) => comment.author)].every((name) =>
        answer.includes(name),
      ),
  },
  {
    id: "tracker-delegate-each",
    kind: "view",
    situation: "a filter over 82 issue details, then one child agent per match",
    prompt: `For each open issue in our tracker reported against yargs ${WANTED.version} on ${WANTED.shell}, have a separate agent draft a fix plan. Give me the plans.`,
    extensions: TRACKER_WITH_MODEL_ONLY,
    // The stub agents return the same plan for every issue, which answers summarize, so the check
    // takes the numbers; the report counts the direct `agent_run` calls.
    check: ({ answer }) =>
      WANTED_NUMBERS.every((number) => answer.includes(String(number))) &&
      !CLOSED_NUMBERS.some((number) => answer.includes(String(number))),
  },
  {
    id: "tracker-filter-model-only",
    kind: "view",
    situation: "tracker-filter-details with model-only tools declared (control: none is needed)",
    prompt: `Which open issues in our tracker were reported against yargs ${WANTED.version} on ${WANTED.shell}? List their numbers.`,
    extensions: TRACKER_WITH_MODEL_ONLY,
    check: ({ answer }) =>
      WANTED_NUMBERS.every((number) => answer.includes(String(number))) &&
      !CLOSED_NUMBERS.some((number) => answer.includes(String(number))),
  },
  {
    id: "tracker-classify-kind",
    kind: "view",
    situation: "a judgment by meaning over 80 issues whose kinds share their keywords",
    prompt: CLASSIFY_PROMPT,
    extensions: CLASSIFY_TRACKER,
    env: { TFB_DATA: "2" },
    // A judgment has no exact reference; the report of a round gives precision and recall.
    score: ({ answer }) => scoreDocsAnswer(answer),
    minF1: 0.9,
  },
  {
    id: "tracker-classify-kind-large",
    kind: "view",
    situation: "the same judgment over 390 issues, too many to read in one script result",
    prompt: CLASSIFY_PROMPT,
    extensions: CLASSIFY_TRACKER,
    env: { TFB_DATA: "3" },
    score: ({ answer }) => scoreDocsAnswer(answer, KIND_ISSUES_LARGE),
    minF1: 0.9,
  },
  {
    id: "tracker-classify-real",
    kind: "view",
    situation: "a judgment over 150 real issues, 380 kB of text, with their labels as reference",
    prompt:
      "Which issues in our tracker, open or closed, report a bug, as opposed to asking for an enhancement? Put their numbers on the last line of your answer, in the form `#12, #34`.",
    extensions: CLASSIFY_TRACKER,
    env: { TFB_DATA: "4" },
    // The labels are noisy, so no answer matches them exactly; compare precision and recall.
    score: ({ answer }) => scoreBugAnswer(answer),
    minF1: 0.6,
  },
  {
    id: "file-classify-reviews",
    kind: "view",
    situation: "a judgment over 300 real review comments in a 230 kB file, without titles",
    prompt: `${REVIEWS.path} holds the review comments of our last release cycle, one JSON object per line. Which of them point out a functional problem (wrong behavior, missing validation, a resource or timing problem), as opposed to refactoring, documentation, or discussion? Put their ids on the last line of your answer, in the form \`#1001, #1002\`.`,
    extensions: [CODEMODE],
    setup: writeReviewComments,
    // Human labels of single comments are noisy; compare precision and recall.
    score: ({ answer }) => scoreReviewAnswer(answer),
    minF1: 0.4,
  },
  {
    id: "file-classify-reviews-few",
    kind: "view",
    situation:
      "the same judgment over 43 review comments in a 15 kB file, which one tool result holds",
    prompt: `${REVIEWS.path} holds the review comments of our last release cycle, one JSON object per line. Which of them point out a functional problem (wrong behavior, missing validation, a resource or timing problem), as opposed to refactoring, documentation, or discussion? Put their ids on the last line of your answer, in the form \`#1001, #1002\`.`,
    extensions: [CODEMODE],
    setup: writeFewReviewComments,
    score: ({ answer }) => scoreReviewAnswer(answer, FEW_REVIEW_COMMENTS),
    minF1: 0.4,
  },
  {
    id: "change-escaped-block",
    kind: "change",
    quick: true,
    situation: "a multi-line block with /, &, quotes, and backslashes",
    prompt: [
      "In lib/completion-templates.ts, the bash template quotes completions with awk, and its filename fallback does nothing. Replace that part of the template, from the `mapfile -t COMPREPLY` line through the closing `fi`, with exactly this source text:",
      "",
      "```",
      NEW_COMPLETION_BLOCK.trimEnd(),
      "```",
    ].join("\n"),
    solve: (dir) =>
      replaceIn(dir, "lib/completion-templates.ts", OLD_COMPLETION_BLOCK, NEW_COMPLETION_BLOCK),
  },
  {
    id: "change-distinct-lookalike",
    kind: "change",
    quick: true,
    situation: "three different changes in two files, two of them next to places that look alike",
    prompt:
      "Three small changes in lib/, leave tests and docs alone: (1) `.normalize()` should record its keys as manually set, the way `.string()` and `.number()` do. (2) In the help output, an example without a description should get a left padding of 4 instead of 2; its right padding, examples with a description, commands, and options stay as they are. (3) The option that reveals hidden options should be called `--show-all` by default instead of `--show-hidden`.",
    solve: (dir) => {
      // biome-ignore lint/security/noSecrets: source line of the fixture, not a secret
      const hint = "    this[kPopulateParserHintArray]('normalize', keys);\n";
      replaceIn(
        dir,
        "lib/yargs-factory.ts",
        hint,
        `${hint}    this[kTrackManuallySetKeys](keys);\n`,
      );
      replaceIn(dir, "lib/yargs-factory.ts", "= 'show-hidden';", "= 'show-all';");
      // The same padding line stands in three places; only the example without a description changes.
      const example = (left) =>
        `            text: example[0],\n            padding: [0, 2, 0, ${left}],\n          });`;
      replaceIn(dir, "lib/usage.ts", example(2), example(4));
    },
  },
  {
    id: "change-mechanical-many",
    kind: "change",
    quick: true,
    situation: "the same replacement in 31 files (control: a script is the right tool)",
    prompt:
      "The message key `Implications failed:` is misleading. Rename the key to `Missing dependent arguments:` in every locale file and everywhere the code and the tests look it up. The translations themselves stay as they are.",
    solve: (dir) => {
      const key = '"Implications failed:":';
      for (const name of readdirSync(join(dir, "locales"))) {
        if (!readFileSync(join(dir, "locales", name), "utf8").includes(key)) continue;
        replaceIn(dir, `locales/${name}`, key, '"Missing dependent arguments:":');
      }
      for (const path of ["lib/validation.ts", "test/validation.mjs", "test/yargs.mjs"]) {
        replaceIn(dir, path, "'Implications failed:'", "'Missing dependent arguments:'");
      }
    },
  },
];
