import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { writeSpillFile } from "@mrclrchtr/supi-core/spill";
import type { ContextAnalysis } from "../../analysis.ts";
import { type ContextPressureSnapshot, createContextPressureSnapshot } from "../../capacity.ts";
import type {
  ContextReportInlineResult,
  ContextReportOutput,
  ContextReportSnapshot,
} from "./result-schema.ts";

export interface ContextToolConciseDetails {
  mode: "concise";
  snapshot: ContextPressureSnapshot;
}

export interface ContextToolFullDetails {
  mode: "full";
  analysis: ContextAnalysis;
}

/** Mode-specific details retained separately for TUI rendering and reconstruction. */
export type ContextToolDetails = ContextToolConciseDetails | ContextToolFullDetails;

/** Assemble the concise-mode model-facing and native result without diagnostic analysis. */
export function buildConciseResult(
  snapshot: ContextPressureSnapshot,
): AgentToolResult<ContextToolConciseDetails> & { structuredContent: ContextReportSnapshot } {
  const data = { ...snapshot };
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
    details: { mode: "concise", snapshot },
  };
}

/**
 * Project the attribution facts; the categories and their unattributed remainder add up
 * to the measured total, and sections and parts break down the system prompt.
 * The complete compact public result alone determines whether attribution spills;
 * the human report, including excluded text, remains available only in details.
 */
export async function buildFullResult(
  analysis: ContextAnalysis,
): Promise<AgentToolResult<ContextToolFullDetails> & { structuredContent: ContextReportOutput }> {
  const snapshot = createContextPressureSnapshot(analysis.modelName, analysis);
  const full: ContextReportInlineResult = {
    ...snapshot,
    attribution: {
      calibrationFactor: analysis.calibrationFactor,
      estimatedTokens: analysis.estimatedTokens,
      categories: analysis.categories,
      promptSections: analysis.promptSections,
      toolDeclarations: analysis.toolDeclarations,
      injectedFiles: analysis.injectedFiles,
    },
  };
  let data: ContextReportOutput = full;
  let text = JSON.stringify(full);
  const size = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  if (size.truncated) {
    const path = writeSpillFile({
      owner: "context",
      name: "context-usage-report.json",
      content: text,
    });
    data = { ...snapshot, attributionFile: { path, bytes: Buffer.byteLength(text, "utf8") } };
    text = JSON.stringify(data);
  }
  return {
    content: [{ type: "text", text }],
    structuredContent: data,
    details: { mode: "full", analysis },
  };
}
