import { execFileSync } from "node:child_process";

/** Check the result module naming rule against repository-relative paths, in any order. */
export function misplacedToolResults(paths) {
  const toolPackages = new Set();
  const candidates = [];
  for (const path of paths) {
    // Git emits slash paths; native CLI or glob arguments may use backslashes.
    const [root, pkg, src, ...parts] = path.replaceAll("\\", "/").split("/");
    if (root !== "packages" || src !== "src") continue;
    if (parts[0] === "tool") toolPackages.add(pkg);
    else if (/^(result|output|.+-result)\.ts$/.test(parts.at(-1))) candidates.push({ pkg, path });
  }
  return candidates.filter(({ pkg }) => toolPackages.has(pkg)).map(({ path }) => path);
}

if (import.meta.main) {
  // The index includes unchanged files affected by adding a package's first tool. hk may
  // also select untracked paths for a working-tree check. No file contents are needed.
  const indexed = execFileSync("git", ["ls-files", "-z", "--cached", "--", "packages/*/src/*"], {
    encoding: "utf8",
  });
  const misplaced = misplacedToolResults(
    new Set([...indexed.split("\0"), ...process.argv.slice(2)]),
  );
  if (misplaced.length) {
    console.error(`Misplaced tool result modules:\n${misplaced.join("\n")}`);
    console.error(
      "Result assembly belongs under src/tool/. Name readers of stored results after their domain (e.g. review-session-entry.ts).",
    );
    process.exitCode = 1;
  }
}
