import { SYMBOL_KIND_GUIDELINE } from "../symbol-kind-guideline.ts";

export const toolDescription =
  "Return observed workspace or focused code context to choose what source to inspect next. Omit `focus` for workspace context. A directory focus can surface local instruction files.";

export const promptSnippet = "orient around workspace or code context";

export const promptGuidelines = [
  "Use code_orientation before broad source reading when workspace or path context can narrow the files.",
  SYMBOL_KIND_GUIDELINE,
];
