// Variants kept in their own files, by subject, so that variants.mjs stays readable.

import { CODEMODE_VARIANTS } from "./codemode-variants.mjs";
import { JEV_HINT_VARIANTS } from "./jev-hint-variants.mjs";
import { OUTPUT_VARIANTS } from "./output-variants.mjs";
import { PACKAGE_VARIANTS } from "./package-variants.mjs";

export const GROUPED_VARIANTS = {
  ...OUTPUT_VARIANTS,
  ...CODEMODE_VARIANTS,
  ...PACKAGE_VARIANTS,
  ...JEV_HINT_VARIANTS,
};
