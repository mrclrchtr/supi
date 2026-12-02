import { TARGET_SYMBOL_KINDS } from "../session/target-input.ts";

/**
 * The accepted `symbolKind` values, listed once in the system prompt instead of as an enum in
 * every tool schema. Each tool that takes a symbol target ships this identical bullet, and Pi
 * keeps only the first copy of identical guidelines. Input validation lists the same values.
 */
export const SYMBOL_KIND_GUIDELINE = `symbolKind in code_resolve, code_graph, and code_orientation accepts: ${TARGET_SYMBOL_KINDS.join(", ")}.`;
