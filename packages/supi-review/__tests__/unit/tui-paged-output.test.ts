import type { Theme } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { renderAuditCall, renderAuditResult } from "../../src/tool/review_audit/render.ts";

const theme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
} as unknown as Theme;

function rendered(component: { render(width: number): readonly string[] }): string {
  return component
    .render(200)
    .map((line) => line.trimEnd())
    .join("\n");
}

describe("paged review tool TUI", () => {
  it("identifies outline, message, and raw audit views", () => {
    const modes = [
      ["outline", "Replay Outline", {}],
      ["message", "Replay message 3", { messageIndex: 3 }],
      ["raw", "Raw reviewer replay", {}],
    ] as const;
    for (const [mode, label, extra] of modes) {
      const result = {
        content: [{ type: "text", text: "private replay body" }],
        details: {
          kind: "review-audit",
          mode,
          artifactId: "review-audit-1",
          offset: 0,
          totalCharacters: 10,
          ...extra,
        },
      };
      const collapsed = rendered(
        renderAuditResult(result, { expanded: false, isPartial: false }, theme),
      );
      expect(collapsed).toContain(label);
      expect(collapsed).not.toContain("private replay body");
      expect(
        rendered(renderAuditResult(result, { expanded: true, isPartial: false }, theme)),
      ).toContain("private replay body");
    }
    const artifactId = "review-audit-abcdef01-2345-4678-9101-234567890123";
    expect(rendered(renderAuditCall({ artifactId }, theme))).toContain(
      "abcdef01 — outline · offset 0",
    );
    expect(rendered(renderAuditCall({ artifactId }, theme, { expanded: true }))).toContain(
      artifactId,
    );
    expect(
      rendered(
        renderAuditCall({ artifactId: "review-audit-1", view: "message", messageIndex: 3 }, theme),
      ),
    ).toContain("message 3 · offset 0");
  });

  it("renders audit lists from structured details rather than agent-facing markdown", () => {
    const result = {
      content: [{ type: "text", text: "# agent-only replay list" }],
      details: {
        kind: "review-audit",
        mode: "list",
        audits: [{ artifactId: "review-audit-1", expiresAt: "2026-01-08T00:00:00.000Z" }],
      },
    };

    const collapsed = rendered(
      renderAuditResult(result, { expanded: false, isPartial: false }, theme),
    );
    expect(collapsed).toBe("1 local reviewer replay");
    expect(collapsed).not.toContain("agent-only");
    expect(
      rendered(renderAuditResult(result, { expanded: true, isPartial: false }, theme)),
    ).toContain("review-audit-1 expires 2026-01-08T00:00:00.000Z");
    expect(
      rendered(
        renderAuditResult(result, { expanded: false, isPartial: false }, theme, { isError: true }),
      ),
    ).toContain("review_audit failed");
  });
});
