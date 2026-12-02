import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import {
  formatDimLine,
  formatKeyValueLine,
  formatOverflowHint,
  formatSectionHeader,
} from "@mrclrchtr/supi-core/report";
import type { ContextAnalysis } from "./analysis.ts";
import { padLeft, padRight, pct, sum } from "./format-helpers.ts";
import { formatTokens, pluralize } from "./utils.ts";

interface FileSectionOptions {
  title: string;
  subtitle: string;
  files: Array<{ path: string; tokens: number; lines: number; extra?: string }>;
  total: number;
  theme: Theme;
  width: number;
}

function renderFileSection(options: FileSectionOptions): string[] {
  const { title, subtitle, files, total, theme, width } = options;
  if (files.length === 0) return [];

  const sorted = [...files].sort((a, b) => b.tokens - a.tokens);
  const totalTokens = sum(sorted.map((file) => file.tokens));
  const header = formatSectionHeader(
    title,
    `${pluralize(sorted.length, "file", "files")}, ${formatTokens(totalTokens)} tokens${subtitle ? ` · ${subtitle}` : ""}`,
    theme,
    width,
  );

  const tokenWidth = 8;
  const lineWidth = 10;
  const pctWidth = 7;
  const extraWidth = sorted.some((file) => file.extra) ? 10 : 0;
  const reserved =
    2 + 2 + lineWidth + 2 + tokenWidth + 2 + pctWidth + (extraWidth ? 2 + extraWidth : 0);
  const pathWidth = Math.max(16, width - reserved);

  const lines = [header];
  for (const file of sorted) {
    const path = padRight(truncateToWidth(file.path, pathWidth), pathWidth);
    const lineCol = padLeft(`${file.lines} lines`, lineWidth);
    const tokenCol = padLeft(formatTokens(file.tokens), tokenWidth);
    const pctCol = padLeft(pct(file.tokens, total), pctWidth);
    const extra = extraWidth ? `  ${theme.fg("dim", padRight(file.extra ?? "", extraWidth))}` : "";
    lines.push(
      truncateToWidth(
        `  ${theme.fg("text", path)}  ${theme.fg("dim", lineCol)}  ${theme.fg("dim", tokenCol)}${extra}  ${theme.fg("dim", pctCol)}`,
        width,
      ),
    );
  }

  return lines;
}

export function renderInstructionFilesSection(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
): string[] {
  return renderFileSection({
    title: "Instruction Files (AGENTS.md / CLAUDE.md)",
    subtitle: "share of system prompt",
    files: analysis.contextFiles
      .filter((file) => file.kind === "instruction")
      .map((file) => ({
        path: file.path,
        tokens: file.tokens,
        lines: file.lines,
        extra: file.origin,
      })),
    total: analysis.categories.systemPrompt,
    theme,
    width,
  });
}

export function renderContextFilesSection(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
): string[] {
  return renderFileSection({
    title: "Context Files (system prompt)",
    subtitle: "share of system prompt",
    files: analysis.contextFiles
      .filter((file) => file.kind === "context")
      .map((file) => ({
        path: file.path,
        tokens: file.tokens,
        lines: file.lines,
      })),
    total: analysis.categories.systemPrompt,
    theme,
    width,
  });
}

export function renderInjectedFilesSection(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
): string[] {
  return renderFileSection({
    title: "Context Files (injected · supi-claude-md)",
    subtitle: "share of full context",
    files: analysis.injectedFiles.map((file) => ({
      path: file.file,
      tokens: file.tokens,
      lines: file.lines,
      extra: `turn ${file.turn}`,
    })),
    total: analysis.usedTokens,
    theme,
    width,
  });
}

export function renderToolDeclarationsSection(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
  full: boolean,
): string[] {
  const tools = analysis.toolDeclarations;
  if (tools.length === 0) return [];

  const lines = [
    formatSectionHeader(
      `Tool declarations (${tools.length} sent)`,
      `${formatTokens(analysis.categories.toolDeclarations)} tokens`,
      theme,
      width,
    ),
  ];

  const previewLimit = full ? tools.length : Math.min(8, tools.length);
  const nameWidth = Math.max(12, Math.min(24, Math.max(...tools.map((tool) => tool.name.length))));
  for (const tool of tools.slice(0, previewLimit)) {
    lines.push(
      truncateToWidth(
        `  ${theme.fg("text", padRight(tool.name, nameWidth))}  ${theme.fg("dim", padRight(tool.owner ?? tool.source, 12))} ${padLeft(formatTokens(tool.tokens), 8)}`,
        width,
      ),
    );
  }

  if (tools.length > previewLimit) {
    lines.push(
      formatOverflowHint(tools.length - previewLimit, theme, width, {
        hint: "run /supi-context full",
      }),
    );
  }

  return lines;
}

export function renderCompactionNote(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
): string[] {
  if (!analysis.compacted) return [];
  return [formatDimLine("↳ Compaction present on the active branch", theme, width)];
}

export function renderProviderSections(
  analysis: ContextAnalysis,
  theme: Theme,
  width: number,
): string[] {
  if (analysis.providerSections.length === 0) return [];

  const lines: string[] = [];
  for (const section of analysis.providerSections) {
    lines.push(formatSectionHeader(section.label, null, theme, width));
    for (const [key, value] of Object.entries(section.data)) {
      lines.push(
        formatKeyValueLine({
          label: key,
          value: String(value),
          theme,
          width,
        }),
      );
    }
  }

  return lines;
}
