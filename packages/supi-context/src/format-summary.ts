import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import {
  formatColumns,
  formatOverflowHint,
  formatSectionHeader,
  type ReportCell,
  type ReportColor,
  wrapReportText,
} from "@mrclrchtr/supi-core/report";
import type { ContextAnalysis } from "./analysis.ts";
import {
  allocateBlocks,
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  fromLabel,
  healthColor,
  pct,
} from "./format-helpers.ts";
import { formatTokens } from "./utils.ts";

function formatPercentage(value: number | null): string {
  return value === null ? "?" : `${value.toFixed(1)}%`;
}

export function renderSummary(analysis: ContextAnalysis, theme: Theme, width: number): string[] {
  const health = theme.fg(healthColor(analysis), "●");
  const usage =
    analysis.contextWindow !== null
      ? `${formatTokens(analysis.usedTokens)} / ${formatTokens(analysis.contextWindow)} tokens (${formatPercentage(analysis.usagePercent)} usage)`
      : `${formatTokens(analysis.usedTokens)} tokens`;
  const capacityParts: string[] = [];

  if (analysis.headroomTokens !== null) {
    capacityParts.push(`Headroom ${formatTokens(analysis.headroomTokens)}`);
  }
  if (analysis.compactionEnabled) {
    capacityParts.push(`Compaction reserve ${formatTokens(analysis.reserveTokens)}`);
  }
  if (analysis.pressurePercent !== null) {
    capacityParts.push(`Pressure ${formatPercentage(analysis.pressurePercent)}`);
  }

  const lines = [
    truncateToWidth(
      `${health} ${theme.fg("text", analysis.modelName)}${theme.fg("dim", `  ·  ${usage}`)}`,
      width,
    ),
  ];

  if (capacityParts.length > 0) {
    lines.push(...wrapReportText(theme.fg("dim", capacityParts.join("  ·  ")), width));
  }
  if (analysis.approximationNote) {
    lines.push(...wrapReportText(theme.fg("warning", analysis.approximationNote), width));
  }

  return lines;
}

export function renderUsageBar(analysis: ContextAnalysis, theme: Theme, width: number): string[] {
  if (analysis.contextWindow === null) {
    return [theme.fg("dim", "No model selected — usage bar unavailable")];
  }

  const percentLabel = formatPercentage(analysis.usagePercent);
  const barWidth = Math.max(12, Math.min(48, width - visibleWidth(percentLabel) - 3));
  const unattributed = Math.max(0, analysis.categories.unattributed);
  const values = [
    ...CATEGORY_ORDER.map((key) => analysis.categories[key]),
    unattributed,
    analysis.reserveTokens,
    analysis.headroomTokens ?? 0,
  ];
  const counts = allocateBlocks(values, barWidth);

  const segments = [
    ...CATEGORY_ORDER.map((key, index) => ({
      color: CATEGORY_COLORS[key],
      block: "█",
      count: counts[index] ?? 0,
    })),
    {
      color: "dim" as const,
      block: "▓",
      count: counts[CATEGORY_ORDER.length] ?? 0,
    },
    {
      color: "warning" as const,
      block: "▒",
      count: counts[CATEGORY_ORDER.length + 1] ?? 0,
    },
    {
      color: "dim" as const,
      block: "░",
      count: counts[CATEGORY_ORDER.length + 2] ?? 0,
    },
  ];

  const bar = segments
    .map((segment) =>
      segment.count > 0 ? theme.fg(segment.color, segment.block.repeat(segment.count)) : "",
    )
    .join("");

  const barLine = truncateToWidth(
    `${theme.fg("dim", "[")}${bar}${theme.fg("dim", "]")} ${theme.fg("text", percentLabel)}`,
    width,
  );

  const legendParts: string[] = [];
  for (const key of CATEGORY_ORDER) {
    if (analysis.categories[key] <= 0) continue;
    legendParts.push(`${theme.fg(CATEGORY_COLORS[key], "●")} ${CATEGORY_LABELS[key]}`);
  }
  if (unattributed > 0) {
    legendParts.push(`${theme.fg("dim", "▓")} Unattributed`);
  }
  if (analysis.reserveTokens > 0) {
    legendParts.push(`${theme.fg("warning", "▒")} Compaction reserve`);
  }
  if (analysis.headroomTokens !== null && analysis.headroomTokens > 0) {
    legendParts.push(`${theme.fg("dim", "░")} Headroom`);
  }

  return [barLine, ...wrapReportText(legendParts.join(theme.fg("dim", "  •  ")), width)];
}

export function renderCategoryBreakdown(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
): string[] {
  const lines: string[] = [];
  lines.push(
    formatSectionHeader(
      "Usage by category",
      analysis.calibrationFactor === null
        ? `${formatTokens(analysis.estimatedTokens)} estimated (chars/4)`
        : `${formatTokens(analysis.estimatedTokens)} estimated (×${analysis.calibrationFactor} calibrated)`,
      theme,
      width,
    ),
  );

  const total = analysis.contextWindow ?? 0;
  const rows: ReportCell[][] = [];
  for (const key of CATEGORY_ORDER) {
    const tokens = analysis.categories[key];
    if (tokens <= 0) continue;
    rows.push([
      { text: "●", color: CATEGORY_COLORS[key] },
      CATEGORY_LABELS[key],
      formatTokens(tokens),
      pct(tokens, total),
    ]);
  }
  const unattributed = analysis.categories.unattributed;
  const sign = unattributed < 0 ? "-" : "";
  if (unattributed !== 0) {
    rows.push([
      { text: "▓", color: "dim" },
      "Unattributed",
      `${sign}${formatTokens(Math.abs(unattributed))}`,
      `${sign}${pct(Math.abs(unattributed), total)}`,
    ]);
  }
  lines.push(
    ...formatColumns({
      columns: [
        {},
        { minWidth: 18, flex: true },
        { align: "right", minWidth: 8 },
        { align: "right" },
      ],
      header: ["", "category", "tokens", "% window"],
      rows,
      theme,
      width,
    }),
  );

  if (unattributed !== 0) {
    lines.push(
      ...wrapReportText(
        theme.fg(
          "dim",
          unattributed > 0
            ? "Measured total minus estimates: provider overhead and remaining estimation error"
            : "Estimates exceed the measured total",
        ),
        width,
        { indent: "    " },
      ),
    );
  }

  return lines;
}

export function renderPromptSections(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
  full: boolean,
): string[] {
  const sections = analysis.promptSections;
  if (sections.length === 0) return [];
  const total = analysis.categories.systemPrompt;
  const lines = [
    formatSectionHeader(
      `System prompt (${sections.length} sections)`,
      `${formatTokens(total)} tokens`,
      theme,
      width,
    ),
  ];

  const partLimit = full ? Number.POSITIVE_INFINITY : 5;
  const rows: ReportCell[][] = [];
  // Overflow hints follow the row at the given index; the table header shifts lines by one.
  const hints = new Map<number, string>();
  const row = (
    item: { name: string; source: string; owner?: string | null; tokens: number },
    indent: number,
    color: ReportColor,
  ): ReportCell[] => [
    { text: item.name, indent, color },
    fromLabel(item),
    formatTokens(item.tokens),
    pct(item.tokens, total),
  ];
  for (const section of [...sections].sort((a, b) => b.tokens - a.tokens)) {
    rows.push(row(section, 0, "text"));
    const shown = section.parts.slice(0, partLimit);
    for (const part of shown) rows.push(row(part, 2, "dim"));
    if (section.parts.length > shown.length) {
      hints.set(
        rows.length - 1,
        formatOverflowHint(section.parts.length - shown.length, theme, width, {
          indent: 4,
          hint: "run /supi-context full",
        }),
      );
    }
  }

  const [header, ...body] = formatColumns({
    columns: [
      { maxWidth: 48, minWidth: 12, truncate: "start", flex: true },
      { maxWidth: 28, color: "dim", truncate: "start" },
      { align: "right", minWidth: 6 },
      { align: "right", color: "dim" },
    ],
    header: ["section / part", "from", "tokens", "% prompt"],
    gap: "  ",
    rows,
    theme,
    width,
  });
  lines.push(header ?? "");
  body.forEach((line, index) => {
    lines.push(line);
    const hint = hints.get(index);
    if (hint) lines.push(hint);
  });
  return lines;
}
