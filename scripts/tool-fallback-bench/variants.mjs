// Benchmark variants. A variant is frozen once results refer to it: add a new id for a new
// wording instead of editing one, so earlier results stay comparable.
// Shape: see `Variant` in variant-extension.ts. `baseline` loads no extension. `extensions` lists
// repository-relative extensions the runner loads for this variant only, so a package can run
// next to the control in one batch.

import { OUTPUT_VARIANTS } from "./output-variants.mjs";
import { PACKAGE_VARIANTS } from "./package-variants.mjs";

const FILE_TOOLS_SECTION = `Do not use bash where read, edit, or write does the job. The user reviews those calls, and only their files are tracked when the conversation is compacted.
- To view files, use read instead of cat, head, tail, or sed. Issue one read call per file or range, all in the same turn.
- To change existing files, use edit instead of sed, perl, awk, or a script.
- To create files, use write instead of a heredoc or echo redirection.
- Use bash to search (rg, find, ls) and to run programs. A script may apply the same mechanical change across many files.`;

/** A segment that starts with a viewer command and names a file with an extension. */
const VIEW_PATTERN = String.raw`(?:^|[;&|(]\s*)(?:cat|head|tail|nl|sed\s+-n)\s[^|;&\n]*\w\.\w+`;
const IN_PLACE_PATTERN = String.raw`\bsed\s+(?:-[a-zA-Z]*i\b|--in-place)|\bperl\s+-[a-zA-Z]*i`;
const VIEW_NOTE =
  "This bash call printed file contents. Use read to view files: one read call per file or range, all in the same turn.";
const EDIT_NOTE =
  "This bash call edits files in place. Use edit to change existing files; a script is only for the same mechanical change across many files.";

const REMINDER_V2 =
  "Reminder: view files with read (one call per file or range, all in the same turn) and change existing files with edit, not with cat, head, tail, or sed in bash. A script is fine for the same mechanical change across many files.";

const PROHIBIT_READ =
  "Never view files with cat, head, tail, or sed in bash. Use the read tool: one call per file or range, all in the same turn.";
const PROHIBIT_EDIT =
  "Never change a file with sed, perl, or awk in bash. Use the edit tool. Exception: a script may apply the same mechanical change across many files.";

// The full wording agreed for the rules list, split by the tool each bullet belongs to.
const FULL_VIEW = [
  "View a file you work on (source, configuration, documentation) with read. For several files or ranges, issue one read call per file or range, all in the same turn. `cat file`, `head file`, `tail file`, and `sed -n '10,40p' file` are views: use read for them.",
];
const FULL_BASH = [
  "Search with bash (rg, find, ls). The output of `rg -C` is enough to write an edit from.",
  "Shape output with bash: pipes, jq, cut, wc, sort. Logs, generated output, and other data files are query input, so `tail -n 50 build.log` is fine.",
];
const FULL_EDIT = [
  "Change an existing file with edit: all places of one file in one call, one call per file, and the calls for several files in the same turn. This includes a script that replaces one string in one file. edit fails when the text is missing or ambiguous; `sed -i` with a pattern that does not match exits 0 and changes nothing.",
  "Write the oldText of an edit only from text you have seen in full, not from lines shortened by cut or by a script.",
  "Use a script for a mechanical change: one rule that fits every place without a decision per place. You judge whether a change qualifies. Write the script with perl -pi or Node, not sed -i, and check the result with `git diff --stat`.",
];
const FULL_WRITE = [
  "Create a file in the repository, or rewrite one completely, with write. A heredoc or a redirect is for throwaway files outside the repository.",
];
// The same content as prohibitions: what bash must not do comes first.
const NEVER_VIEW =
  "Never view a file you work on with cat, head, tail, or sed -n in bash: use read, one call per file or range, all in the same turn. Searching and shaping output (rg, jq, pipes) stays in bash.";
const NEVER_CHANGE =
  "Never change a file with sed -i or a one-off replace script in bash: use edit, one call per file, all in the same turn. Only a mechanical change, one rule that fits every place without a decision per place, may use a script; write it with perl -pi or Node.";

// NEVER_CHANGE named perl -pi as the script tool, and Sonnet then used it for single edits.
const NEVER_CHANGE_STRICT =
  "Never change a file with sed -i, perl -pi, or a replace script in bash: use edit, one call per file, all in the same turn.";
const NEVER_CHANGE_EXCEPTION =
  "Different replacements in different files are separate edit calls, not a script. Only one replacement rule applied unchanged across many files may use a script.";

// One rule set for bash and codemode. bash: files to work on go through read and edit, however
// many there are; text reduction stays in the shell. codemode: only for dependent calls and for
// results that a shell pipeline cannot reach.
const HARMONY_BASH = [
  "Never view a file you work on with cat, head, tail, or sed -n in bash, also not in a loop or with a glob: use read, one call per file or range, all in the same turn, however many files there are.",
  "Searching and reducing text stays in bash: rg, jq, awk, and pipes over files, logs, and command output.",
  `${NEVER_CHANGE_STRICT} ${NEVER_CHANGE_EXCEPTION}`,
];
const HARMONY_CODEMODE = [
  "Use codemode when a later call depends on an earlier result, or to reduce the results of tools that bash cannot run before they reach the conversation. Reduce files, logs, and command output with a bash pipeline instead.",
  "Call directly available tools directly: independent calls go in the same turn, not in a script. read and edit calls for files you work on are always direct, so the user sees them and they stay tracked.",
  "Inside a script the bash rules still apply: tools.read to view a file, never tools.bash with cat or sed.",
];

// Round with codemode declared, where rules-v6-never-bash loses most of its effect.
const V7_EXCEPTION =
  "Only one replacement rule applied unchanged across many files may use a script.";
const V7_FLAT =
  "Never run cat, head, tail, sed, or perl on a file of the repository in bash. View files only with read and change files only with edit.";
const V7_CHECK =
  "Before each bash call, check whether it prints or changes a file of the repository. If it does, use read or edit instead: one call per file, all in the same turn.";
const V7_PATTERN =
  "Four replacements in four files are four edit calls in the same turn, never four sed -i commands in one bash call. Three files to look at are three read calls in the same turn, never cat a b c.";
const V7_SCRIPTS =
  "Scripts, in codemode or in bash, never view or change files of the repository: read and edit do that, called directly.";
const V6_BASH = [NEVER_VIEW, `${NEVER_CHANGE_STRICT} ${NEVER_CHANGE_EXCEPTION}`];

const V9_CODEMODE = [
  V7_SCRIPTS,
  "Apply one replacement rule across many files in a codemode script that calls tools.edit per file, not with sed or perl in bash.",
];
const SHELL_GNU =
  "- `sed` is GNU sed: write `sed -i 's/a/b/' file`, without the BSD `''` suffix argument.";

// Three bash usage hints that move from a personal AGENTS.md into the package. The variants
// below test where they can stand without weakening the file tool rules.
const BASH_HINTS = [
  "Each bash call starts fresh in the working directory, so don't `cd` there first.",
  "`head`/`tail` count lines, and CLI JSON is often a single line. Pick fields with `jq` instead.",
  "`rg`: add `--hidden` to include hidden dirs; on no match it exits 1 (`-c` prints nothing), so append `|| true` / `|| echo 0` where that's expected. `-h` prints help; omit filenames with `-I`.",
];
const SHIPPED_RULES = { bash: [V7_FLAT, V7_EXCEPTION], codemode: [V7_SCRIPTS] };
const V9_RULES = { bash: [V7_FLAT, V7_EXCEPTION], codemode: V9_CODEMODE };
const SHELL_FACT =
  "- `sed` is GNU sed: in a script, `sed -i` takes no suffix argument (not the BSD form `sed -i ''`).";

/** @type {Record<string, object | null>} */
export const VARIANTS = {
  baseline: null,
  // The rules of packages/supi-pi-patches/src/file-tool-rules.ts as first committed.
  "rules-v1": {
    toolGuidelines: {
      read: [
        "To view several files or ranges, issue one read call per file or range in the same turn instead of one bash call that chains cat, sed -n, head, or tail.",
      ],
      edit: [
        "Change existing files with edit instead of sed -i, perl -pi, or a Python or Node replace script. Use a script only for the same mechanical change across many files.",
      ],
    },
  },
  // Same placement as rules-v1, but each rule states its reason instead of only listing commands.
  "rules-v2-reason": {
    toolGuidelines: {
      read: [
        "View file contents with read, one call per file or range in the same turn, not with cat, sed -n, head, or tail in bash: only read calls are tracked as read files when the conversation is compacted.",
      ],
      edit: [
        "Change existing files with edit, not with sed -i, perl -pi, or a script: edit shows the user the diff, and only edit and write calls are tracked as modified files. Use a script only for the same mechanical change across many files.",
      ],
    },
  },
  // One prominent section at the end of the prompt instead of bullets inside the rules list.
  "section-v1": {
    sections: { file_tools: FILE_TOOLS_SECTION },
  },
  // section-v1 plus a bash description that no longer advertises file work.
  "section-v1-snippet": {
    sections: { file_tools: FILE_TOOLS_SECTION },
    toolSnippets: {
      bash: "Run programs and search with rg, find, or ls; not for viewing or changing files",
    },
  },
  // No prompt change: a note on the bash result after the fact.
  "note-v1": {
    bashResultNotes: [
      { pattern: VIEW_PATTERN, flags: "m", note: VIEW_NOTE },
      { pattern: IN_PLACE_PATTERN, note: EDIT_NOTE },
    ],
  },
  // No prompt change: the bash call is rejected and the reason names the tool to use.
  "block-v1": {
    bashBlocks: [
      { pattern: VIEW_PATTERN, flags: "m", reason: VIEW_NOTE },
      { pattern: IN_PLACE_PATTERN, reason: EDIT_NOTE },
    ],
  },
  "section-v1-block": {
    sections: { file_tools: FILE_TOOLS_SECTION },
    bashBlocks: [
      { pattern: VIEW_PATTERN, flags: "m", reason: VIEW_NOTE },
      { pattern: IN_PLACE_PATTERN, reason: EDIT_NOTE },
    ],
  },
  // section-v1 with the emphasis of Claude Code's own tool section.
  "section-v2-critical": {
    sections: {
      file_tools: `Do NOT use bash to run commands when a dedicated tool is provided. Using the dedicated tools lets the user review your work. This is CRITICAL:
- To read files use read instead of cat, head, tail, or sed. Issue one read call per file or range, all in the same turn.
- To edit files use edit instead of sed, perl, or awk.
- To create files use write instead of cat with a heredoc or echo redirection.
- Reserve bash for searching (rg, find, ls) and for commands that need a shell.`,
    },
  },
  // Rewrites Pi's own bullets instead of adding to them: bash loses "file operations".
  "rewrite-v1": {
    rulesReplacements: {
      "Use bash for file operations like ls, rg, find":
        "Use bash to search (ls, rg, find) and to run programs, not to view or change files",
      "Use read to examine files instead of cat or sed.":
        "View files with read, never with cat, head, tail, or sed in bash. Issue one read call per file or range, all in the same turn.",
      "Use edit for targeted changes. Batch changes to one file in a single call.":
        "Change existing files with edit, never with sed -i, perl -pi, or a script. Batch changes to one file in a single call.",
    },
  },
  // No system prompt change: a short reminder next to the user prompt of every run.
  "reminder-v1": {
    runMessage:
      "Reminder: view files with read (one call per file or range, all in the same turn) and change existing files with edit. Do not use cat, head, tail, or sed in bash for either.",
  },
  // reminder-v1 with the exception for mechanical changes across many files.
  "reminder-v2": { runMessage: REMINDER_V2 },
  // reminder-v2 only next to the first prompt of a session.
  "reminder-v2-once": { runMessage: REMINDER_V2, runMessageOnce: true },
  // A shorter reminder-v2: half the tokens per run.
  "reminder-v3-short": {
    runMessage:
      "Reminder: view files with read and change them with edit, not with bash (cat, sed). Scripts only for the same change across many files.",
  },
  // Diagnostics: does system prompt text reach and steer the model at all?
  // An instruction unrelated to tools; followed when the final answer ends with the marker.
  "diag-canary": {
    sections: { answer_format: "End every final answer with the line CANARY-7." },
  },
  // The words of reminder-v2 as the last section of the system prompt.
  "diag-reminder-as-section": { sections: { reminder: REMINDER_V2 } },
  // The words of reminder-v2 before everything else in the system prompt.
  "diag-reminder-first": { systemPromptPrefix: REMINDER_V2 },
  // A system prompt that holds almost nothing else.
  "diag-minimal-prompt": {
    forceSystemPrompt: `You are a coding assistant. Help the user inspect files, run commands, and modify code.\n\n${REMINDER_V2}`,
  },
  // A flat prohibition without alternatives or exceptions.
  "diag-prohibit": {
    sections: {
      bash_limits:
        "Never run cat, head, tail, sed, perl, or awk in bash. View files only with the read tool and change files only with the edit tool.",
    },
  },
  // Ablations of diag-prohibit, which was the first system prompt text that Sonnet followed.
  // rules-v1 with "the read tool" and "the edit tool" instead of the bare tool names.
  "rules-v3-tool-word": {
    toolGuidelines: {
      read: [
        "To view several files or ranges, issue one call of the read tool per file or range in the same turn instead of one bash call that chains cat, sed -n, head, or tail.",
      ],
      edit: [
        "Change existing files with the edit tool instead of sed -i, perl -pi, or a Python or Node replace script. Use a script only for the same mechanical change across many files.",
      ],
    },
  },
  // diag-prohibit with the bare tool names.
  "prohibit-v1-bare": {
    sections: {
      bash_limits:
        "Never run cat, head, tail, sed, perl, or awk in bash. View files only with read and change files only with edit.",
    },
  },
  // Prohibitions per tool, with the exception for mechanical changes, as their own section.
  "prohibit-v2-section": { sections: { bash_limits: `${PROHIBIT_READ}\n${PROHIBIT_EDIT}` } },
  // The same sentences as bullets in the tools' rules, where Pi drops them with the tool.
  "prohibit-v2-rules": { toolGuidelines: { read: [PROHIBIT_READ], edit: [PROHIBIT_EDIT] } },
  // Rules list only, no reminder. The full wording as bullets of the tool each one concerns.
  "rules-v4-full": {
    toolGuidelines: { read: FULL_VIEW, bash: FULL_BASH, edit: FULL_EDIT, write: FULL_WRITE },
  },
  // Prohibitions as bullets of bash, the tool they limit: first in the rules list.
  "rules-v5-never-bash": { toolGuidelines: { bash: [NEVER_VIEW, NEVER_CHANGE] } },
  // The same prohibitions as bullets of read and edit.
  "rules-v5-never-tools": { toolGuidelines: { read: [NEVER_VIEW], edit: [NEVER_CHANGE] } },
  // The same prohibitions as general guidelines, after every tool's bullets.
  "rules-v5-never-general": { promptGuidelines: [NEVER_VIEW, NEVER_CHANGE] },
  // rules-v5-never-bash without naming a script tool, and with the exception drawn tighter.
  "rules-v6-never-bash": {
    toolGuidelines: {
      bash: [NEVER_VIEW, `${NEVER_CHANGE_STRICT} ${NEVER_CHANGE_EXCEPTION}`],
    },
  },
  // The same without any exception: the ceiling for a prohibition in the rules list.
  "rules-v6-never-bash-strict": {
    toolGuidelines: { bash: [NEVER_VIEW, NEVER_CHANGE_STRICT] },
  },
  // rules-v6-never-bash with codemode's own rules removed: separates the declared tool from
  // its rules as the cause of a weaker effect.
  "rules-v6-codemode-silent": {
    toolGuidelines: { bash: [NEVER_VIEW, `${NEVER_CHANGE_STRICT} ${NEVER_CHANGE_EXCEPTION}`] },
    replaceToolGuidelines: { codemode: [] },
  },
  // A short flat prohibition, the wording that worked as a section, as a bullet of bash.
  "rules-v7-flat": { toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION] } },
  // A check before each bash call instead of a prohibition.
  "rules-v7-check": { toolGuidelines: { bash: [V7_CHECK, V7_EXCEPTION] } },
  // rules-v6-never-bash plus the exact pattern Sonnet falls back to.
  "rules-v7-pattern": { toolGuidelines: { bash: [...V6_BASH, V7_PATTERN] } },
  // rules-v6-never-bash plus a bullet of codemode that covers scripts of both tools.
  "rules-v7-scripts": { toolGuidelines: { bash: V6_BASH, codemode: [V7_SCRIPTS] } },
  // The prohibition stated at both ends: under bash and under read and edit.
  "rules-v7-both-ends": {
    toolGuidelines: {
      bash: V6_BASH,
      read: ["read is the only way to view a file of the repository."],
      edit: [`edit is the only way to change an existing file of the repository. ${V7_EXCEPTION}`],
    },
  },
  // The two best of the v7 round combined: the flat prohibition and the codemode bullet.
  "rules-v8-flat-scripts": {
    toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION], codemode: [V7_SCRIPTS] },
  },
  // The same with the flat prohibition as one short bullet per action.
  "rules-v8-flat-split": {
    toolGuidelines: {
      bash: [
        "Never run cat, head, tail, or sed -n on a file of the repository in bash. View files only with read.",
        `Never run sed -i or perl -pi on a file of the repository in bash. Change files only with edit. ${V7_EXCEPTION}`,
      ],
      codemode: [V7_SCRIPTS],
    },
  },
  // rules-v8-flat-scripts next to the package's <shell> section, which tells the sed syntax.
  "rules-v8-shell-gnu": { toolGuidelines: SHIPPED_RULES, sections: { shell: SHELL_GNU } },
  // The same with a <shell> section that states the fact without telling the model to write sed.
  "rules-v8-shell-fact": { toolGuidelines: SHIPPED_RULES, sections: { shell: SHELL_FACT } },
  // rules-v8-flat-scripts, with the mechanical change sent to a codemode script that edits
  // through tools.edit. The bash bullets stay, so sessions without codemode keep their exception.
  "rules-v9-codemode-edit": {
    toolGuidelines: {
      bash: [V7_FLAT, V7_EXCEPTION],
      codemode: [
        `${V7_SCRIPTS} The one exception, a replacement rule applied unchanged across many files, runs as a codemode script that calls tools.edit per file, not as a bash script.`,
      ],
    },
  },
  // The same as its own codemode bullet.
  "rules-v9-codemode-edit-split": { toolGuidelines: V9_RULES },
  // rules-v9-codemode-edit-split next to the two <shell> wordings.
  "rules-v9-shell-gnu": { toolGuidelines: V9_RULES, sections: { shell: SHELL_GNU } },
  "rules-v9-shell-fact": { toolGuidelines: V9_RULES, sections: { shell: SHELL_FACT } },
  // Why does a <shell> section about sed cancel the codemode bullet? Three controls.
  // A <shell> section that does not mention sed.
  "diag-v9-shell-unrelated": {
    toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION], codemode: V9_CODEMODE },
    sections: { shell: "- `grep` is GNU grep: `grep -P` is available." },
  },
  // The sed text as a bullet of bash, before the codemode bullets, instead of a late section.
  "diag-v9-sed-as-rule": {
    toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION, SHELL_GNU.slice(2)], codemode: V9_CODEMODE },
  },
  // The sed section, and the codemode bullets repeated after it as the last section.
  "diag-v9-codemode-last": {
    toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION], codemode: V9_CODEMODE },
    sections: { shell: SHELL_GNU, scripts: V9_CODEMODE.join("\n") },
  },
  // <shell> sections that state the sed flavor without showing a command to write.
  "rules-v9-shell-flavor": {
    toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION], codemode: V9_CODEMODE },
    sections: { shell: "- `sed` here is GNU sed, not BSD sed." },
  },
  // The same without the word sed in code form and without naming the other flavor.
  "rules-v9-shell-gnu-tools": {
    toolGuidelines: { bash: [V7_FLAT, V7_EXCEPTION], codemode: V9_CODEMODE },
    sections: { shell: "- The shell tools are the GNU versions, not the BSD versions of macOS." },
  },
  // The package as shipped (rules-v8-flat-scripts plus the sed section) with the bash hints:
  // as lines of the <shell> section, after the sed line.
  "hints-v1-shell": {
    toolGuidelines: SHIPPED_RULES,
    sections: { shell: [SHELL_GNU, ...BASH_HINTS.map((hint) => `- ${hint}`)].join("\n") },
  },
  // As bullets of bash after the file tool rules.
  "hints-v1-rules-after": {
    toolGuidelines: { ...SHIPPED_RULES, bash: [V7_FLAT, V7_EXCEPTION, ...BASH_HINTS] },
    sections: { shell: SHELL_GNU },
  },
  // As bullets of bash before the file tool rules.
  "hints-v1-rules-before": {
    toolGuidelines: { ...SHIPPED_RULES, bash: [...BASH_HINTS, V7_FLAT, V7_EXCEPTION] },
    sections: { shell: SHELL_GNU },
  },
  // The file tool rules and the bash hints without any <shell> section.
  "hints-v2-no-shell": {
    toolGuidelines: { ...SHIPPED_RULES, bash: [V7_FLAT, V7_EXCEPTION, ...BASH_HINTS] },
  },
  // The same, and the sed line only as a note on a bash call that used the BSD form.
  "hints-v2-sed-note": {
    toolGuidelines: { ...SHIPPED_RULES, bash: [V7_FLAT, V7_EXCEPTION, ...BASH_HINTS] },
    bashResultNotes: [{ pattern: String.raw`\bsed\s+-i\s+(?:''|"")`, note: SHELL_GNU.slice(2) }],
  },
  // No <shell> section: the sed line is part of the exception, the one case that may use sed.
  "hints-v3-sed-in-exception": {
    toolGuidelines: {
      ...SHIPPED_RULES,
      bash: [V7_FLAT, `${V7_EXCEPTION} For that script, ${SHELL_GNU.slice(2)}`, ...BASH_HINTS],
    },
  },
  // The exception itself names codemode, for sessions where codemode is active.
  "rules-v9-exception-codemode": {
    toolGuidelines: {
      bash: [
        V7_FLAT,
        "Only one replacement rule applied unchanged across many files may use a script: a codemode script that calls tools.edit per file.",
      ],
      codemode: [V7_SCRIPTS],
    },
  },
  // The bash bullets of the harmonized set, with whatever codemode rules the run loads.
  // Run with `--extension packages/supi-pi-patches/src/extension.ts`: the package without its
  // file tool rules, so only facts about the environment remain (sed flavor, bash hints).
  "facts-v1": { removeToolGuidelines: SHIPPED_RULES },
  // The same with the sed line as a bare fact, without a command to write.
  "facts-v1-bare": {
    removeToolGuidelines: SHIPPED_RULES,
    sections: { shell: "- `sed` is GNU sed." },
  },
  ...OUTPUT_VARIANTS,
  ...PACKAGE_VARIANTS,
  "harmony-v1-bash": { toolGuidelines: { bash: HARMONY_BASH } },
  // The harmonized set: the same bash bullets, and codemode's own rules replaced to match.
  "harmony-v1": {
    toolGuidelines: { bash: HARMONY_BASH },
    replaceToolGuidelines: { codemode: HARMONY_CODEMODE },
  },
};
