import { PRODUCERS } from "./producers.mjs";
import { countSelection, emptySelection, TOOL_SELECTION_FAMILIES } from "./tool-selection.mjs";

const isRun = (record) => PRODUCERS[record.source] === "agent-run-retrospective";

/** Group reports from copied sessions together, falling back to the file for older snapshots. */
export const sessionOf = (record) => record.sessionId || record.sessionFile;

function concentration(records) {
  const counts = new Map();
  let busiest = 0;
  for (const record of records) {
    const session = sessionOf(record);
    const count = (counts.get(session) ?? 0) + 1;
    counts.set(session, count);
    busiest = Math.max(busiest, count);
  }
  return {
    parentSessions: counts.size,
    busiest,
    share: records.length ? busiest / records.length : null,
  };
}

function measurement(runs, key) {
  let measuredRuns = 0;
  let sum = 0;
  for (const run of runs) {
    const value = run.metrics?.[key];
    if (!Number.isFinite(value)) continue;
    measuredRuns++;
    sum += value;
  }
  return { measuredRuns, sum: measuredRuns ? sum : null };
}

/** Availability and direct calls are independent observations. Only their intersection
 * gives a denominator for non-use. Never infer a call from assessment text. */
function directTools(runs, key = (name) => name) {
  const tools = new Map();
  function tool(name) {
    if (!tools.has(name))
      tools.set(name, {
        available: 0,
        availableWithUsageData: 0,
        usedWhenAvailable: 0,
        callsWhenAvailable: 0,
        usedWhenUnknown: 0,
        callsWhenUnknown: 0,
      });
    return tools.get(name);
  }
  let runsWithAvailability = 0;
  let runsWithUsageData = 0;
  for (const { metrics } of runs) {
    const available = Array.isArray(metrics?.availableTools)
      ? new Set(metrics.availableTools.map(key).filter(Boolean))
      : null;
    const measured = Array.isArray(metrics?.tools);
    if (available) {
      runsWithAvailability++;
      for (const name of available) {
        const entry = tool(name);
        entry.available++;
        entry.availableWithUsageData += Number(measured);
      }
    }
    if (!measured) continue;
    runsWithUsageData++;
    countCalls(metrics.tools, available, tool, key);
  }
  return { runsWithAvailability, runsWithUsageData, tools: Object.fromEntries(tools) };
}

function countCalls(calls, available, tool, key) {
  for (const [name, entries] of Map.groupBy(calls, (call) => key(call.name))) {
    if (!name) continue;
    const uses = entries.reduce((sum, call) => sum + call.uses, 0);
    if (!uses) continue;
    const entry = tool(name);
    if (!available) {
      entry.callsWhenUnknown += uses;
      entry.usedWhenUnknown++;
    } else if (available.has(name)) {
      entry.callsWhenAvailable += uses;
      entry.usedWhenAvailable++;
    } else {
      // A call can name a tool outside the starting set.
      entry.callsWhenUnlisted = (entry.callsWhenUnlisted ?? 0) + uses;
      entry.usedWhenUnlisted = (entry.usedWhenUnlisted ?? 0) + 1;
    }
  }
}

function toolFamily(name) {
  return TOOL_SELECTION_FAMILIES.find((family) =>
    family.endsWith("*") ? name.startsWith(family.slice(0, -1)) : name === family,
  );
}

function groupMetrics(records) {
  const runs = records.filter(isRun);
  const toolSelection = emptySelection();
  for (const record of records) countSelection(toolSelection, record, isRun(record));
  return {
    reports: records.length,
    runs: runs.length,
    measuredRuns: runs.filter((run) => run.metrics).length,
    sessions: { reports: concentration(records), runs: concentration(runs) },
    durationMs: measurement(runs, "durationMs"),
    cost: measurement(runs, "cost"),
    toolErrors: measurement(runs, "toolErrors"),
    ...directTools(runs),
    toolFamilies: directTools(runs, toolFamily).tools,
    toolSelection,
  };
}

/** Aggregate the already deduplicated selection. Revisions are local to each producer. */
export function retrospectiveMetrics(records) {
  const bySource = {};
  const byRevision = {};
  for (const [source, reports] of Map.groupBy(records, (record) => record.source)) {
    bySource[source] = groupMetrics(reports);
    const revisions = Map.groupBy(reports, (record) => record.promptRevision ?? "unknown");
    byRevision[source] = Object.fromEntries(
      Array.from(revisions, ([revision, group]) => [revision, groupMetrics(group)]),
    );
  }
  return { total: groupMetrics(records), bySource, byRevision };
}
