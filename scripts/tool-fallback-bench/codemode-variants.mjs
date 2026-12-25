// Variants about when the model writes a codemode script. Frozen like those in variants.mjs.

import { MODEL_ONLY_RULE, MODEL_ONLY_TOOLS } from "./model-only-data.mjs";

export const CODEMODE_VARIANTS = {
  "codemode-locate-v1-snippet": {
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. When looking for specific information, locate relevant symbols or headings first. Return only the excerpts needed to answer the question.",
    },
  },
  // Upper bound: the user tells the model to use scripts. Shows what a script saves on a task
  // before any rule has to make the model choose it.
  "codemode-forced-v1": {
    runMessage:
      "For this task, call the other tools from codemode scripts and return only what you need, instead of calling them directly.",
  },
  // A rule for the moment the runs under Pi's rule lose money: they call the list tool directly
  // and fetch the same list again in the script.
  "codemode-one-script-v1": {
    toolGuidelines: {
      codemode: [
        "When a task needs the same tool many times, make every call, also the first, in one codemode script and return only what answers the question.",
      ],
    },
  },
  // Other recommendations for the same moment: start with the script (v2), one sentence (v3).
  "codemode-one-script-v2": {
    toolGuidelines: {
      codemode: [
        "Start with a codemode script when a task needs one tool many times: make all calls in it, the listing call too, and return only the answer.",
      ],
    },
  },
  "codemode-one-script-v3": {
    toolGuidelines: {
      codemode: [
        "A task that needs one tool many times belongs in a single codemode script from its first call; return only the answer.",
      ],
    },
  },
  // The benefit as the reason: what a script does not return costs nothing.
  "codemode-one-script-v4": {
    toolGuidelines: {
      codemode: [
        "A codemode script that makes all calls of a task, the first one too, and returns only the answer is cheaper than calling a tool many times: results you do not return cost nothing.",
      ],
    },
  },
  "codemode-one-script-v5": {
    toolGuidelines: {
      codemode: [
        "Tool results inside a codemode script cost nothing until you return them, so make repeated calls of one tool in a script, the first one too, and return only the answer.",
      ],
    },
  },
  // A condition, an instruction, and two facts as its reasons; as a rule (v6) and on codemode's
  // line in the tools section (v6-snippet).
  "codemode-one-script-v6": {
    toolGuidelines: {
      codemode: [
        "If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context.",
      ],
    },
  },
  "codemode-one-script-v6-snippet": {
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context.",
    },
  },
  // v6 made the first script return everything it fetched; v7 adds what to return.
  "codemode-one-script-v7": {
    toolGuidelines: {
      codemode: [
        "If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context. So does what a script returns: filter in the script and return only what answers the question.",
      ],
    },
  },
  "codemode-one-script-v7-snippet": {
    toolSnippets: {
      codemode:
        "Run JavaScript that calls other tools. If you plan to use codemode for a task, start with it and make no direct calls first: a script cannot see the results of direct calls, and they fill your context. So does what a script returns: filter in the script and return only what answers the question.",
    },
  },
  // How the model learns that scripts cannot call tools of `model-only` exposure (#728), with the
  // stubs of model-only-tools.ts; `baseline` says nothing beyond Pi's own prompt. The sentence each
  // tool description carried before commit ab1e58f1 (per-tool), the rule supi-pi-patches appends to
  // the codemode rules since then (rule), and the rule's words for one tool appended to Pi's error
  // when a script called it (error-note).
  "model-only-per-tool-v1": { modelOnlySentence: true },
  "model-only-rule-v1": { toolGuidelines: { codemode: [MODEL_ONLY_RULE] } },
  "model-only-error-note-v1": {
    codemodeResultNotes: [
      {
        pattern: String.raw`\btools\.(${MODEL_ONLY_TOOLS.join("|")}) (?:does not exist|is not a function)`,
        note: "`{1}` is not callable from codemode scripts; call it directly.",
      },
    ],
  },
};
