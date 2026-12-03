import type { Theme } from "@earendil-works/pi-coding-agent";
import { clampReportWidth, formatReportTitle } from "@mrclrchtr/supi-core/report";
import type { ContextAnalysis } from "./analysis.ts";
import {
  renderAttributionLegend,
  renderCompactionNote,
  renderContextFilesSection,
  renderInjectedFilesSection,
  renderInstructionFilesSection,
  renderProviderSections,
  renderToolDeclarationsSection,
} from "./format-sections.ts";
import {
  renderCategoryBreakdown,
  renderPromptSections,
  renderSummary,
  renderUsageBar,
} from "./format-summary.ts";

/** Presentation mode for a Context Usage Report. */
export type ContextReportMode = "preview" | "full";

export function formatContextReport(
  analysis: ContextAnalysis,
  theme: Theme,
  width = 200,
  mode: ContextReportMode = "preview",
): string[] {
  const safeWidth = clampReportWidth(width);
  const lines: string[] = [];

  lines.push(formatReportTitle("◆ Context Usage", theme, safeWidth));
  lines.push("");
  lines.push(...renderSummary(analysis, theme, safeWidth));
  lines.push("");
  lines.push(...renderUsageBar(analysis, theme, safeWidth));
  lines.push("");
  lines.push(...renderCategoryBreakdown(analysis, theme, safeWidth));

  const sections = [
    renderPromptSections(analysis, theme, safeWidth, mode === "full"),
    renderToolDeclarationsSection(analysis, theme, safeWidth, mode === "full"),
    renderAttributionLegend(analysis, theme, safeWidth),
    renderInstructionFilesSection(analysis, theme, safeWidth),
    renderContextFilesSection(analysis, theme, safeWidth),
    renderInjectedFilesSection(analysis, theme, safeWidth),
    renderCompactionNote(analysis, theme, safeWidth),
    renderProviderSections(analysis, theme, safeWidth),
  ].filter((section) => section.length > 0);

  for (const section of sections) {
    lines.push("");
    lines.push(...section);
  }

  return lines;
}
