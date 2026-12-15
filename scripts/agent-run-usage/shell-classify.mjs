import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { Language, Parser } from "web-tree-sitter";

await Parser.init();
const grammar = new URL(
  "../../packages/supi-tree-sitter/resources/grammars/bash/tree-sitter-bash.wasm",
  import.meta.url,
);
const parser = new Parser();
parser.setLanguage(await Language.load(fileURLToPath(grammar)));

function scriptCategory(script) {
  if (/^(?:type-?check|tsc)(?:[:.-]|$)/.test(script)) return "typecheck";
  if (/^(?:build|compile)(?:[:.-]|$)/.test(script)) return "build";
  if (/^(?:tests?|testing)(?:[:.-]|$)/.test(script)) return "test";
}

function category([program, ...args]) {
  if (!program) return;
  const name = basename(program);
  const first = args[0];
  if (/^(vitest|jest|pytest|mocha|rspec|phpunit|bats)$/.test(name)) return "test";
  if (name === "node" && first === "--test") return "test";
  if (/^(python3?|python3\.\d+)$/.test(name) && first === "-m") return category(args.slice(1));
  if (/^(tsc|vue-tsc|svelte-check|mypy|pyright)$/.test(name)) return "typecheck";
  if (/^(cargo|deno)$/.test(name) && first === "check") return "typecheck";
  if (/^(vite|next|nuxt|astro)$/.test(name) && first === "build") return "build";
  if (/^(playwright|supabase)$/.test(name) && first === "test") return "test";
  if (/^(go|cargo|deno|dotnet|gradlew?|mvn|make|just|turbo|nx)$/.test(name))
    return scriptCategory(first);
  return wrappedCategory(name, args);
}

function wrappedCategory(name, args) {
  const [first, second] = args;
  if (/^(pnpm|npm|yarn|bun|npx|bunx)$/.test(name)) {
    if (first === "run") return scriptCategory(second);
    if (first === "exec" || first === "x") return category(args.slice(1));
    return scriptCategory(first) ?? category(args);
  }
  if (name === "mise" && first === "exec" && args.includes("--"))
    return category(args.slice(args.indexOf("--") + 1));
  if (/^(env|time|exec|command)$/.test(name))
    return category(args.filter((arg) => !/^\w+=/.test(arg)));
}

/** Classify programs, not arbitrary arguments, comments or heredoc contents. */
export function commandCategories(command) {
  const tree = parser.parse(command);
  if (!tree) return [];
  try {
    const categories = new Set();
    for (const node of tree.rootNode.descendantsOfType("command")) {
      const tokens = node.namedChildren
        .filter((child) => child.type !== "variable_assignment")
        .map((child) => child.text);
      const match = category(tokens);
      if (match) categories.add(match);
    }
    return [...categories];
  } finally {
    tree.delete();
  }
}
