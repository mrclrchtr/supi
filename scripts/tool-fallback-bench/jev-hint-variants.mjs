// Variants of the Jev hint on codemode's line in the tools section. Each loads `supi-pi-patches`
// and replaces the line the package writes, so only the wording of the hint differs from
// `package`. Frozen like those in variants.mjs.

const PACKAGE = "packages/supi-pi-patches/src/extension.ts";

export const JEV_HINT_VARIANTS = {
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
};
