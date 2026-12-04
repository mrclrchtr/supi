import { catalog } from "./catalog.mjs";
import { skillsHint } from "./skills.mjs";
import { sourceOf } from "./sources.mjs";

/** Successor hints for obsolete declarations removed by these operations. @param {import('./types.ts').Operation[]} operations */
function replacementLines(operations) {
  const names = new Set(
    operations.filter((operation) => operation.action === "remove").map(({ name }) => name),
  );
  return catalog
    .filter((item) => item.replacement && names.has(item.name))
    .map((item) => `  ${item.name}: ${item.replacement}`);
}

/** Keep settings and child output from sending terminal control sequences. @param {string} text */
export function cleanLine(text) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ");
}

/** Read-only declarations, not a claim about loaded resources. @param {import('./types.ts').Inventory} inventory */
export function formatInventory(inventory) {
  const lines = [
    "Direct package declarations",
    `Project: ${inventory.context.project}`,
    `Global: ${inventory.context.settingsPaths.global}`,
  ];
  if (inventory.context.project === inventory.context.home)
    lines.push("Warning: Project is your home directory.");
  for (const scope of /** @type {const} */ (["project", "global"]))
    lines.push(...formatScope(inventory, scope));
  return lines.map(cleanLine);
}

/** @param {import('./types.ts').Inventory} inventory @param {import('./types.ts').Scope} scope */
function formatScope(inventory, scope) {
  const lines = ["", `${scope.toUpperCase()} (${inventory.context.settingsPaths[scope]})`];
  const blocked = inventory.blocked[scope];
  if (inventory.entries[scope].length === 0) lines.push("  No package declarations.");
  // List each declaration once, annotated with how the installer treats it.
  for (const entry of inventory.entries[scope]) {
    const source = sourceOf(entry);
    const status = blocked.includes(source)
      ? " [BLOCKED]"
      : inventory.unmanaged[scope].includes(source)
        ? " [unmanaged; retained]"
        : "";
    const filter =
      typeof entry === "string" ? "" : ` (filtered/object entry: ${JSON.stringify(entry)})`;
    lines.push(`  ${source}${filter}${status}`);
  }
  if (blocked.length)
    lines.push(
      `  Remove ${blocked.length === 1 ? "the BLOCKED source" : "each BLOCKED source"} with Pi before changing this scope: pi remove <source>${scope === "project" ? " --local" : ""}`,
    );
  return lines;
}

/** @typedef {'heading' | 'install' | 'remove' | 'warning' | 'muted'} Tone */
/** @typedef {{text: string, tone?: Tone}} ReviewLine */

/** @param {string} text @param {Tone} [tone] @returns {ReviewLine} */
const reviewLine = (text, tone) => ({ text: cleanLine(text), ...(tone ? { tone } : {}) });

/** Which failure and removal risks apply to a plan. @param {import('./types.ts').Operation[]} operations */
export function planRisks(operations) {
  const installs = operations.filter((operation) => operation.action === "install");
  const removals = operations.filter((operation) => operation.action === "remove");
  return {
    removals: removals.length > 0,
    projectRemovals: removals.some((operation) => operation.scope === "project"),
    mixed: installs.length > 0 && removals.length > 0,
    // A scope move installs a package in one scope and removes it from the other.
    moves: installs.some((install) => removals.some((removal) => removal.name === install.name)),
  };
}

/** Show planned changes first, then the independent-failure risks that apply, and current declarations. Tones are presentation hints. @param {import('./matrix.mjs').Matrix} matrix @param {import('./types.ts').Operation[]} operations @returns {ReviewLine[]} */
export function formatReview(matrix, operations) {
  const replacements = withHeading(
    "Replacements for removed obsolete declarations:",
    replacementLines(operations),
  );
  return [
    reviewLine("Planned changes:", "heading"),
    ...operations.map((operation) =>
      reviewLine(
        `${operation.action.toUpperCase()} ${operation.scope}: ${operation.source}`,
        operation.action,
      ),
    ),
    ...(operations.length === 0
      ? [reviewLine("No changes. No package commands will run.", "muted")]
      : []),
    ...replacements.map((text, index) => reviewLine(text, index === 1 ? "heading" : undefined)),
    ...withBlankLine(riskLines(operations).map((text) => reviewLine(text, "warning"))),
    reviewLine(""),
    ...formatInventory(matrix.inventory).map((text, index) =>
      reviewLine(text, index === 0 ? "heading" : undefined),
    ),
  ];
}

/** @param {import('./types.ts').Operation[]} operations */
function riskLines(operations) {
  const risks = planRisks(operations);
  return [
    ...(risks.projectRemovals ? ["Clearing Project can expose a global declaration."] : []),
    ...(risks.removals
      ? ["Removal retains user data. Bundled behavior can remain available."]
      : []),
    ...(risks.mixed
      ? ["Commands are independent. A failed install does NOT prevent a planned removal."]
      : []),
    ...(risks.moves
      ? ["A failed scope move can leave neither declaration. There is no automatic rollback."]
      : []),
  ];
}

/** @param {ReviewLine[]} lines */
function withBlankLine(lines) {
  return lines.length === 0 ? [] : [reviewLine(""), ...lines];
}

/** Prefix nonempty sections with a blank line and heading. @param {string} heading @param {string[]} lines */
function withHeading(heading, lines) {
  return lines.length === 0 ? [] : ["", heading, ...lines];
}

/** @param {import('./types.ts').ExecutionReport} report */
export function formatReport(report) {
  const lines = [report.ok ? "Changes complete." : "Changes did not complete successfully."];
  for (const { operation, status, output } of report.results) {
    lines.push(
      `${status.toUpperCase()}: ${operation.action} ${operation.scope}: ${operation.source}`,
    );
    if (output.trim())
      lines.push(
        ...output
          .trim()
          .split(/\r?\n/)
          .map((line) => `  ${line}`),
      );
  }
  if (report.cancelled) lines.push("Cancelled. No more commands will start.");
  if (report.error) lines.push(`Error: ${report.error}`);
  if (report.inventory) lines.push("", ...formatInventory(report.inventory));
  else lines.push("Final declarations could not be read. Inspect them with Pi before retrying.");
  if (report.results.some((result) => result.status !== "unattempted"))
    lines.push("", "Run /reload or restart Pi after package changes.");
  const removed = report.results
    .filter((result) => result.status === "success")
    .map((result) => result.operation);
  lines.push(
    ...withHeading("Replacements for removed obsolete declarations:", replacementLines(removed)),
  );
  if (report.ok) lines.push("", ...skillsHint());
  return lines.map(cleanLine).join("\n");
}
