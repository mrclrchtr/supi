// Variants that load `supi-pi-patches` itself. Frozen like those in variants.mjs, but the package
// they load changes: results name the commit or date they were measured at. Until 2026-11-30 the
// package replaced Pi's codemode rule with four rules of its own (PACKAGE_CODEMODE_RULES below);
// since then it only appends the Jev rule, which is what `package-pi-codemode-rule-jev` measured.

import { LINE_LIMIT_V1 } from "./output-variants.mjs";

const PACKAGE = "packages/supi-pi-patches/src/extension.ts";

// Copies of BASH_HINTS (packages/supi-pi-patches/src/bash-hints.ts) and of Pi's codemode rule
// (UPSTREAM_PROMPT_GUIDELINES in codemode-guidance.ts) as of the first ablation runs.
const PACKAGE_BASH_HINTS = [
  "Each bash call starts fresh in the working directory, so don't `cd` there first.",
  "`head`/`tail` count lines, and CLI JSON is often a single line. Pick fields with `jq` instead.",
  "`rg`: add `--hidden` to include hidden dirs; on no match it exits 1 (`-c` prints nothing), so append `|| true` / `|| echo 0` where that's expected. `-h` prints help; omit filenames with `-I`.",
];
// The `rg` hint the package ships since 2026-11-30 in place of PACKAGE_BASH_HINTS[2]. Variants
// that remove bash hints remove it too, so they keep their meaning; `package-bash-hint-rg-only`
// and the other `package-*` variants carry it from that date.
const PACKAGE_RG_HINT = "`rg` skips hidden files and directories; add `--hidden` to search them.";
const PI_CODEMODE_RULE =
  "Use codemode to batch independent tool calls (Promise.allSettled), chain them, or filter large output, instead of many separate calls.";

// Copies of CODEMODE_GUIDELINES and the former JEV_GUIDELINE (codemode-guidance.ts), same date.
const PACKAGE_CODEMODE_RULES = [
  "For verbose sources (logs, large documents or API responses, broad searches), use codemode as a reduction boundary: fetch or search with the needed tools, filter or aggregate inside the script, and return only decision-relevant excerpts with source/line/section references. Keep full results in-script unless a later judgment genuinely needs them.",
  "Use codemode to chain related tool calls when intermediate results determine subsequent arguments or execution, or to call tools exposed only through codemode. Return evidence to the assistant when the next step requires judgment.",
  "For a standalone directly available tool call that needs no processing, call the tool directly. Do not use codemode solely to batch independent directly available calls; invoke those directly or through the parallel tool.",
  "Check tool-specific success fields before consuming results, such as bash exit_code and MCP isError. Prefer MCP structuredContent when present; otherwise use relevant content blocks. Emit the evidence needed for the next decision, preserving errors and uncertainty, without duplicating structured and text representations.",
];
const PACKAGE_JEV_RULE =
  "Use Jev through codemode `models.classify` for semantic judgments over many items: when you are about to write a regex or keyword heuristic for a meaning-based decision (intent, friction, flakiness, relevance), or to label, triage, filter, rank, or score about 10 or more items such as log lines, test failures, issues, session messages, or search hits, including when this is only an intermediate step of a larger task or a follow-up question about items you already classified. Extract and parse the items with tools first (for example tools.bash output parsed as JSON), drop exact non-candidates in code, then classify the rest in the same script. Do not use Jev for exact facts, counting, arithmetic, or single obvious judgments; regex stays fine for exact strings and as a recall cross-check after classification.";

// Since 2026-11-30 the package appends its Jev hint to codemode's line in the tools section
// instead of adding PACKAGE_JEV_RULE, so every variant that loads it carries that hint.
export const PACKAGE_VARIANTS = {
  // supi-pi-patches as it ships: facts about the tools, no file tool rules.
  package: { extensions: [PACKAGE] },
  // Ablations of the package, one patch removed each; compare with `--control package`.
  "package-no-bash-hints": {
    extensions: [PACKAGE],
    removeToolGuidelines: { bash: [...PACKAGE_BASH_HINTS, PACKAGE_RG_HINT] },
  },
  // One bash hint each: the other two removed.
  "package-bash-hint-cd-only": {
    extensions: [PACKAGE],
    removeToolGuidelines: { bash: [PACKAGE_BASH_HINTS[1], PACKAGE_BASH_HINTS[2], PACKAGE_RG_HINT] },
  },
  "package-bash-hint-jq-only": {
    extensions: [PACKAGE],
    removeToolGuidelines: { bash: [PACKAGE_BASH_HINTS[0], PACKAGE_BASH_HINTS[2], PACKAGE_RG_HINT] },
  },
  "package-bash-hint-rg-only": {
    extensions: [PACKAGE],
    removeToolGuidelines: { bash: [PACKAGE_BASH_HINTS[0], PACKAGE_BASH_HINTS[1]] },
  },
  // The package with the `rg` hint cut to the part that prevented wrong answers.
  "package-rg-hidden-v1": {
    extensions: [PACKAGE],
    removeToolGuidelines: { bash: [PACKAGE_BASH_HINTS[2]] },
    toolGuidelines: {
      bash: ["`rg` skips hidden files and directories; add `--hidden` to search them."],
    },
  },
  // Pi's own codemode rule instead of the package's rules, and no Jev reference.
  "package-no-codemode-guidance": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    removeSections: ["jev_classification"],
  },
  // Which codemode rule keeps large output out of the context: the package without its first
  // rule (verbose sources), and with that rule alone.
  "package-no-codemode-rule-1": {
    extensions: [PACKAGE],
    removeToolGuidelines: { codemode: [PACKAGE_CODEMODE_RULES[0]] },
  },
  "package-only-codemode-rule-1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PACKAGE_CODEMODE_RULES[0]] },
    removeSections: ["jev_classification"],
  },
  // The line limit of output-variants.mjs next to the package, and next to the package without
  // the codemode guidance that otherwise keeps long lines out of the context.
  "package-truncate-v1": { extensions: [PACKAGE], bashLineLimit: LINE_LIMIT_V1 },
  "package-no-codemode-guidance-truncate-v1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    removeSections: ["jev_classification"],
    bashLineLimit: LINE_LIMIT_V1,
  },
  // Which rule makes scripts return more: the package without its second rule (chained calls,
  // "return evidence") and without its fourth (success fields, "emit the evidence needed").
  "package-no-codemode-rule-2": {
    extensions: [PACKAGE],
    removeToolGuidelines: { codemode: [PACKAGE_CODEMODE_RULES[1]] },
  },
  "package-no-codemode-rule-4": {
    extensions: [PACKAGE],
    removeToolGuidelines: { codemode: [PACKAGE_CODEMODE_RULES[3]] },
  },
  // Pi's own codemode rule with the package's Jev rule and reference: the Jev part alone.
  "package-pi-codemode-rule-jev": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE, PACKAGE_JEV_RULE] },
  },
  // The package as it was until 2026-11-30: its four codemode rules in place of Pi's rule, then
  // the Jev rule.
  "package-codemode-rules-v1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [...PACKAGE_CODEMODE_RULES, PACKAGE_JEV_RULE] },
  },
  // A Jev rule for the moment the runs on real issues skip Jev: they judge 150 titles themselves
  // because "the bodies would take too long to read". Pi's rule, this rule, and the reference.
  "package-jev-v2": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "When a question needs a judgment by meaning over more items than you can read in full (about 20 or more issues, log lines, test failures, messages, or search hits), do not judge them from titles, samples, or keywords: classify the full text of each item with Jev through codemode `models.classify`, in the same script that fetches the items, and read only the low-confidence ones yourself. Do not use Jev for exact facts, counting, or a few items you can read.",
      ],
    },
  },
  // The same in one general sentence, without item kinds or a count.
  "package-jev-v3": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "To judge more texts by meaning than you can read in full, classify each full text with Jev in a codemode script (`models.classify`) instead of judging from titles, samples, or keywords.",
      ],
    },
  },
  // Short like v3, but a prohibition first like v2, and it names the script that fetches the texts.
  "package-jev-v4": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "Do not judge many texts by meaning from their titles, from samples, or by keywords: classify the full text of each with Jev (`models.classify`) in the codemode script that fetches them.",
      ],
    },
  },
  // Short recommendations without a prohibition: with a reason (v5), as a procedure (v6), and
  // as one bare instruction (v7).
  "package-jev-v5": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "Judge many texts by meaning with Jev: classify the full text of each with `models.classify` in the codemode script that fetches them. Titles, samples, and keywords miss what a text says.",
      ],
    },
  },
  "package-jev-v6": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "For a judgment by meaning over many texts, fetch them in a codemode script and classify the full text of each with Jev (`models.classify`).",
      ],
    },
  },
  "package-jev-v7": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "Classify many texts by meaning with Jev (`models.classify`) in the codemode script that fetches them, from each full text.",
      ],
    },
  },
  // Recommendations that give the benefit as the reason: cheaper, and it saves the reading.
  "package-jev-v8": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "Let Jev read many texts for you: `models.classify` in the codemode script that fetches them judges each full text by meaning for a fraction of a cent. That is cheaper than reading them yourself and more accurate than judging from titles or samples.",
      ],
    },
  },
  "package-jev-v9": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing and saves you reading them.",
      ],
    },
  },
  // Where the v9 sentence stands: in a `<codemode>` section of its own, or at the top of the
  // `<jev_classification>` reference, each time without a bullet in the rules.
  "package-jev-v9-section": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    sections: {
      codemode:
        "To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing and saves you reading them.",
    },
  },
  "package-jev-v9-reference": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    sectionPrefixes: {
      jev_classification:
        "To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing and saves you reading them.",
    },
  },
  // The sentence refined: it starts at the moment the runs skip Jev (v10), or adds accuracy to
  // the reasons (v11).
  "package-jev-v10": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "Too many texts to read for a judgment by meaning? Classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing and saves you reading them.",
      ],
    },
  },
  "package-jev-v11": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than their titles do.",
      ],
    },
  },
  // A rule another Pi user wrote for an instruction file, as a codemode rule and as a section
  // with its heading. It forbids judging the items oneself and names no texts or titles.
  "package-jev-user-rule-v1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        // biome-ignore lint/security/noSecrets: prompt text, not a secret
        'When a task needs the same fixed-format judgment over many items (issues, log lines, test failures, commits, messages), do not judge them yourself. Write a codemode script, pick a model via models.getAvailableOfType("classifier") (prefer typesafe/jev-latest), and call models.classify(model, { state, questions }).',
      ],
    },
  },
  "package-jev-user-section-v1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    sections: {
      decision_models:
        // biome-ignore lint/security/noSecrets: prompt text, not a secret
        '## Decision models (Jev)\nWhen a task needs the same fixed-format judgment over many items (issues, log lines, test failures, commits, messages), do not judge them yourself. Write a codemode script, pick a model via models.getAvailableOfType("classifier") (prefer typesafe/jev-latest), and call models.classify(model, { state, questions }).',
    },
  },
  // The Jev sentence as a fact without an instruction, and the place of the sentence: the
  // one-line description of codemode in the tools section instead of a rule. The full description
  // in the request cannot be changed: the claude-code provider fires no before_provider_request.
  "package-jev-fact-v1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: {
      codemode: [
        PI_CODEMODE_RULE,
        "Jev (`models.classify` in a codemode script) reads full texts for a fraction of a cent per hundred and judges them by meaning more accurately than a pass over their titles, samples, or keywords.",
      ],
    },
  },
  "package-jev-fact-snippet-v1": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. Jev (`models.classify` in a codemode script) reads full texts for a fraction of a cent per hundred and judges them by meaning more accurately than a pass over their titles, samples, or keywords.",
    },
  },
  "package-jev-v11-snippet": {
    extensions: [PACKAGE],
    replaceToolGuidelines: { codemode: [PI_CODEMODE_RULE] },
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than their titles do.",
    },
  },
  // One text on codemode's line in the tools section that replaces the package's Jev hint: the
  // sentence of `codemode-one-script-v7` and a Jev clause. The clauses differ in their reasons:
  // none (a), speed and reliability (b), better than skimming (c1), reads in full (c2).
  "package-script-jev-a-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context. So does what a script returns: filter in the script and return only what answers the question. Use Jev (`models.classify`) for classification when needed.",
    },
  },
  "package-script-jev-b-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context. So does what a script returns: filter in the script and return only what answers the question. To judge many texts by meaning there, classify each full text with Jev (`models.classify`): it costs almost nothing, is extremely fast and judges reliably.",
    },
  },
  "package-script-jev-c1-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context. So does what a script returns: filter in the script and return only what answers the question. To judge many texts by meaning there, classify each full text with Jev (`models.classify`): it costs almost nothing, is extremely fast, and judges better than skimming them.",
    },
  },
  "package-script-jev-c2-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context. So does what a script returns: filter in the script and return only what answers the question. To judge many texts by meaning there, classify each full text with Jev (`models.classify`): it costs almost nothing, is extremely fast, and reads every text in full.",
    },
  },
  // The shipped Jev hint with other reasons: "skimming" instead of "their titles", and speed and
  // reliability instead of the comparison.
  "package-jev-skim-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than skimming them.",
    },
  },
  "package-jev-fast-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, is extremely fast and judges reliably.",
    },
  },
  // Reasons without "titles": doubt about a judgment on unread texts as a fact (unread) and
  // sharper (guess), and Jev's published strengths without doubt (parity).
  "package-jev-unread-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: you have not read these texts in full, and Jev reads each one for almost nothing.",
    },
  },
  "package-jev-guess-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: a judgment on texts you have not read in full is a guess; Jev reads each one, fast and for almost nothing.",
    },
  },
  "package-jev-parity-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: on classification Jev is about as accurate as you, far faster and cheaper, and returns a confidence, so you review only the uncertain ones.",
    },
  },
  // The shipped Jev hint with a sharper amount, because it also fires on 300 short texts that a
  // run reads itself just as well: the amount in the condition (readable), or the opposite case
  // as a second sentence (fit).
  "package-jev-readable-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge more texts by meaning than you can read in full, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than their titles do.",
    },
  },
  "package-jev-fit-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than their titles do. Full texts that fit one tool result are faster to read yourself.",
    },
  },
  // The package without the Jev rule and reference.
  "package-no-jev": {
    extensions: [PACKAGE],
    removeToolGuidelines: { codemode: [PACKAGE_JEV_RULE] },
    removeSections: ["jev_classification"],
  },
};
