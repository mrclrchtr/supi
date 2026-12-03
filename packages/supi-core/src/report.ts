import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

/** Minimal theme surface required by the shared report helpers. */
export type ReportTheme = Pick<Theme, "fg">;

/** Color keys accepted by the report helpers. */
export type ReportColor = Parameters<Theme["fg"]>[0];

/** Options for rendering a themed key/value report row. */
export interface KeyValueLineOptions {
  /** The label shown on the left. */
  label: string;
  /** The value shown on the right. */
  value: string;
  /** Theme used for color formatting. */
  theme: ReportTheme;
  /** Maximum rendered width. */
  width: number;
  /** Left indentation in spaces. */
  indent?: number;
  /** Theme color applied to the label. Defaults to `"text"`. */
  labelColor?: ReportColor;
  /** Theme color applied to the value. Defaults to `"dim"`. */
  valueColor?: ReportColor;
  /** Separator placed between label and value. Defaults to `": "`. */
  separator?: string;
}

/** Options for rendering a preview-overflow hint. */
export interface OverflowHintOptions {
  /** Optional follow-up hint such as `run /supi-context full`. */
  hint?: string | null;
  /** Left indentation in spaces. Defaults to `2`. */
  indent?: number;
}

/** Ensure a report width never drops below the minimum readable width. */
export function clampReportWidth(width: number, minWidth = 24): number {
  return Math.max(minWidth, width);
}

/** Render a top-level report title line with theme color and truncation. */
export function formatReportTitle(
  title: string,
  theme: ReportTheme,
  width: number,
  color: ReportColor = "accent",
): string {
  return truncateToWidth(theme.fg(color, title), width);
}

/**
 * Render a section header with optional dimmed metadata.
 *
 * Example: `Usage by category  42.3k tokens`
 */
export function formatSectionHeader(
  title: string,
  meta: string | null,
  theme: ReportTheme,
  width: number,
): string {
  const left = theme.fg("text", title);
  const content = meta ? `${left}${theme.fg("dim", `  ${meta}`)}` : left;
  return truncateToWidth(content, width);
}

/** Render a single dimmed report line with optional left indentation. */
export function formatDimLine(text: string, theme: ReportTheme, width: number, indent = 0): string {
  const safeIndent = Math.max(0, indent);
  return truncateToWidth(`${" ".repeat(safeIndent)}${theme.fg("dim", text)}`, width);
}

/** Render a dimmed preview-overflow hint such as `… and 3 more — run /foo full`. */
export function formatOverflowHint(
  hiddenCount: number,
  theme: ReportTheme,
  width: number,
  options: OverflowHintOptions = {},
): string {
  const { hint = null, indent = 2 } = options;
  const suffix = hint ? ` — ${hint}` : "";
  return formatDimLine(`… and ${hiddenCount} more${suffix}`, theme, width, indent);
}

/** Render a single themed `label: value` row with truncation. */
export function formatKeyValueLine(options: KeyValueLineOptions): string {
  const {
    label,
    value,
    theme,
    width,
    indent = 2,
    labelColor = "text",
    valueColor = "dim",
    separator = ": ",
  } = options;
  const safeIndent = Math.max(0, indent);

  return truncateToWidth(
    `${" ".repeat(safeIndent)}${theme.fg(labelColor, label)}${separator}${theme.fg(valueColor, value)}`,
    width,
  );
}

/**
 * Wrap a report text block to the available width and optionally prefix each line.
 *
 * This is useful for wrapped bullets or explanatory notes that should align
 * under an existing report indent.
 */
export function wrapReportText(
  text: string,
  width: number,
  options: { indent?: string } = {},
): string[] {
  const indent = options.indent ?? "";
  const wrapped = wrapTextWithAnsi(text, Math.max(1, width - indent.length));
  return indent ? wrapped.map((line) => `${indent}${line}`) : wrapped;
}

/** One column of a {@link formatColumns} table. */
export interface ReportColumn {
  /** Text alignment inside the column. Defaults to `"left"`. */
  align?: "left" | "right";
  /** Upper bound for the measured width; longer cells are truncated. */
  maxWidth?: number;
  /** Lower bound for the width, also the floor when a flexible column shrinks. Defaults to `1`. */
  minWidth?: number;
  /** Theme color for the cells of this column; cells may override it. Uncolored by default. */
  color?: ReportColor;
  /**
   * Which end to cut when a cell is too wide. `"start"` keeps the tail, e.g. the file name of
   * a path. Defaults to `"end"`.
   */
  truncate?: "start" | "end";
  /** Shrink this column first when the table is wider than the report. */
  flex?: boolean;
}

/** One table cell: plain text, optionally indented inside its column or with its own color. */
export type ReportCell = string | { text: string; indent?: number; color?: ReportColor };

/** Options for {@link formatColumns}. */
export interface ColumnTableOptions {
  columns: ReportColumn[];
  rows: ReportCell[][];
  /** Optional column titles, rendered dimmed above the rows and counted in the widths. */
  header?: string[];
  theme: ReportTheme;
  /** Maximum rendered width. */
  width: number;
  /** Left indentation of every line in spaces. Defaults to `2`. */
  indent?: number;
  /** Separator between columns. Defaults to one space. */
  gap?: string;
}

function cutStart(text: string, width: number): string {
  if (visibleWidth(text) <= width) return text;
  if (width <= 1) return "…".slice(0, width);
  let tail = text;
  while (visibleWidth(tail) > width - 1) tail = tail.slice(1);
  return `…${tail}`;
}

/**
 * Render an aligned table whose column widths come from the cells it shows, so one long name
 * or label never shifts the columns after it. Cells hold plain text; color comes from the
 * column or the cell.
 *
 * Example:
 * ```
 *   tool                from                    tokens
 *   agent_run           supi-agent                1.5k
 *   code_refactor_plan  supi-code-intelligence    1.4k
 * ```
 */
export function formatColumns(options: ColumnTableOptions): string[] {
  const { columns, rows, header, theme, width, indent = 2, gap = " " } = options;
  const cell = (
    value: ReportCell | undefined,
  ): { text: string; indent: number; color?: ReportColor } => {
    if (value === undefined) return { text: "", indent: 0 };
    if (typeof value === "string") return { text: value, indent: 0 };
    return { ...value, indent: value.indent ?? 0 };
  };

  const widths = columns.map((column, index) => {
    const measured = Math.max(
      header ? visibleWidth(header[index] ?? "") : 0,
      ...rows.map((row) => {
        const { text, indent: cellIndent } = cell(row[index]);
        return cellIndent + visibleWidth(text);
      }),
    );
    return Math.max(column.minWidth ?? 1, Math.min(column.maxWidth ?? measured, measured));
  });

  const overflow =
    indent + widths.reduce((total, w) => total + w, 0) + gap.length * (columns.length - 1) - width;
  if (overflow > 0) {
    const flexIndex = columns.findIndex((column) => column.flex);
    if (flexIndex >= 0) {
      const floor = columns[flexIndex]?.minWidth ?? 1;
      widths[flexIndex] = Math.max(floor, (widths[flexIndex] ?? 0) - overflow);
    }
  }

  const renderCell = (column: ReportColumn, columnWidth: number, value: ReportCell | undefined) => {
    const { text, indent: cellIndent, color } = cell(value);
    const room = Math.max(0, columnWidth - cellIndent);
    const fitted =
      column.truncate === "start" ? cutStart(text, room) : truncateToWidth(text, room, "…");
    const pad = " ".repeat(Math.max(0, room - visibleWidth(fitted)));
    const aligned = column.align === "right" ? `${pad}${fitted}` : `${fitted}${pad}`;
    const tone = color ?? column.color;
    return `${" ".repeat(cellIndent)}${tone ? theme.fg(tone, aligned) : aligned}`;
  };

  const lines: string[] = [];
  const prefix = " ".repeat(Math.max(0, indent));
  if (header) {
    const titles = columns.map((column, index) =>
      renderCell({ ...column, color: undefined }, widths[index] ?? 0, header[index] ?? ""),
    );
    lines.push(truncateToWidth(theme.fg("dim", `${prefix}${titles.join(gap)}`.trimEnd()), width));
  }
  for (const row of rows) {
    const cells = columns.map((column, index) =>
      renderCell(column, widths[index] ?? 0, row[index]),
    );
    lines.push(truncateToWidth(`${prefix}${cells.join(gap)}`, width));
  }
  return lines;
}
