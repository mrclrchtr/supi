// Variants of the Jev hint on codemode's line in the tools section. Each loads `supi-pi-patches`
// and replaces the line the package writes, so only the wording of the hint differs from
// `package`. Frozen like those in variants.mjs. The package shipped the hint of
// `package-jev-v11-snippet` (package-variants.mjs) until 2026-12-01 and ships the hint of
// `package-jev-kind-v1` since, so `package` means the one before and the other after that date.

const PACKAGE = "packages/supi-pi-patches/src/extension.ts";

export const JEV_HINT_VARIANTS = {
  // Keep the shipped hint and vary only the reference: lookup guidance, then a shorter example and notes.
  "package-jev-lookup-v1": {
    extensions: [PACKAGE],
    sections: {
      jev_classification: `Use \`api()\` for tools, the codemode docs for other \`models\` APIs. For text classification call Jev once per item with only the excerpt and context that decide the item, never secrets:
\`\`\`js
const r = await models.classify(
  { provider: "openrouter", id: "~typesafe/jev-latest" },
  { state: { text }, questions: { kind: { type: "choice", instructions: "Full question", criteria: { bug: "…", request: "…", other: "None fits" } } } },
);
// r.stopReason === "stop" ? r.answers.kind : count the item as failed; errors resolve, never throw
\`\`\`
- Answers: choice → { choice, probabilities, confidence }; bool (criteria { true, false }) → { probability } of true; score (criteria: levels, lowest first) → { score, confidence }, a fractional zero-based level.
- Ask every question about an item in one call. Question IDs are not sent, so instructions must be complete.
- At most four calls run at once; Promise.allSettled over all items is fine.
- Return the failure count with one sample errorMessage and keep confidences; review low-confidence answers yourself.`,
    },
  },
  "package-jev-lookup-v2": {
    extensions: [PACKAGE],
    sections: {
      jev_classification: `Use \`api()\` for tools, the codemode docs for other \`models\` APIs. For text classification call Jev once per item with only relevant context, never secrets:
\`\`\`js
const r = await models.classify(
  { provider: "openrouter", id: "~typesafe/jev-latest" },
  { state: { text }, questions: { kind: { type: "choice", instructions: "Full question", criteria: { bug: "…", other: "None fits" } } } },
);
// r.stopReason === "stop" ? r.answers.kind : count the item as failed; errors resolve, never throw
\`\`\`
- choice → { choice, probabilities, confidence }; bool → { probability }; score → { score, confidence }.
- Group questions per item; include the full question, not just its ID.
- Use Promise.allSettled across items (four concurrent calls).
- Report failure count and one errorMessage. Keep confidences and review uncertain answers.`,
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
  // Other shortcuts in the reason of the shipped hint: a regex instead of the titles (regex), both
  // (titles-regex), a general partial view with the titles as an example (example), and the
  // listing the runs judge from (listing).
  "package-jev-regex-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges in most cases better than a regex does.",
    },
  },
  "package-jev-titles-regex-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than their titles or a regex do.",
    },
  },
  "package-jev-example-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than a partial view of them does, such as the titles of issues.",
    },
  },
  "package-jev-listing-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To judge many texts by meaning, classify each full text with Jev (`models.classify`) in the codemode script that fetches them: it costs almost nothing, saves you reading them, and judges better than what a listing of them shows.",
    },
  },
  // Hints without "titles" that change the start of the sentence instead of its reason:
  // classification as the tool for finding (find), the task in the words the runs use for it
  // (task), and the question named as a classification (kind).
  "package-jev-find-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. Classification with Jev (`models.classify`) in a codemode script is the efficient and fast way to find which of many texts match a question: it reads each full text for almost nothing.",
    },
  },
  "package-jev-task-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. To find, sort, or filter many items by what they mean, classify the full text of each with Jev (`models.classify`) in the codemode script that fetches them: it is fast, costs almost nothing, and saves you reading them.",
    },
  },
  "package-jev-kind-v1": {
    extensions: [PACKAGE],
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. Asking which of many texts are of a kind is a classification: run it with Jev (`models.classify`) on each full text in the codemode script that fetches them. It is fast and costs almost nothing.",
    },
  },
  // The reference in the `<jev_classification>` section, with the shipped hint unchanged (#724):
  // none, so that only Pi's pointer to docs/codemode.md and the error of a wrong call remain
  // (no-reference), and cut to what neither of them tells (short-reference).
  "package-jev-no-reference-v1": {
    extensions: [PACKAGE],
    removeSections: ["jev_classification"],
  },
  "package-jev-short-reference-v1": {
    extensions: [PACKAGE],
    sections: {
      jev_classification: `Text classification with Jev in a codemode script; the codemode docs are not needed for it:
\`\`\`js
const r = await models.classify(
  { provider: "openrouter", id: "~typesafe/jev-latest" },
  { state: { text }, questions: { kind: { type: "choice", instructions: "Full question", criteria: { bug: "…", other: "None fits" } } } },
);
// r.stopReason === "stop" ? r.answers.kind is { choice, confidence } : the item failed; errors resolve, never throw
\`\`\`
Review low-confidence answers yourself.`,
    },
  },
  // The short reference with the sentence on concurrent calls back: without it the scripts
  // classify one text after the other.
  "package-jev-short-reference-v2": {
    extensions: [PACKAGE],
    sections: {
      jev_classification: `Text classification with Jev in a codemode script; the codemode docs are not needed for it:
\`\`\`js
const r = await models.classify(
  { provider: "openrouter", id: "~typesafe/jev-latest" },
  { state: { text }, questions: { kind: { type: "choice", instructions: "Full question", criteria: { bug: "…", other: "None fits" } } } },
);
// r.stopReason === "stop" ? r.answers.kind is { choice, confidence } : the item failed; errors resolve, never throw
\`\`\`
- At most four calls run at once; Promise.allSettled over all items is fine.
- Review low-confidence answers yourself.`,
    },
  },
};
