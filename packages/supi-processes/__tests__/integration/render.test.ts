import { captureToolRow } from "@mrclrchtr/supi-core/renderer-capture";
import { withOfflineRenderer } from "@mrclrchtr/supi-test-utils/renderer";
import { expect, it } from "vitest";
import processes from "../../src/extension.ts";
import { listResult } from "../../src/tool/process_list/result.ts";
import { processResult } from "../../src/tool/process_result/result.ts";
import { renderNotice } from "../../src/tool/render.ts";

it("links results to their launch and keeps only the diagnostic tail collapsed", async () => {
  const processId = "12345678-1122-3344-5566-123456789abc";
  await withOfflineRenderer("process_result", [processes], (frame) => {
    function draw(exit_code: number, expanded = false, filtered = false) {
      const result = processResult(
        {
          processId,
          status: exit_code ? "failed" : "succeeded",
          exit_code,
          output: "setup\na\nb\nc\ndiagnostic\n",
        },
        "tail",
        { label: "Build", elapsedMs: 12500 },
      );
      if (filtered) result.content[0].text = result.content[0].text.replace("setup", "[REDACTED]");
      const row = captureToolRow({
        ...frame,
        expanded,
        width: 100,
        format: "plain",
        selection: {
          toolName: "process_result",
          toolCallId: "collect",
          args: { processId, wait: true },
          result,
          isError: result.isError,
        },
      });
      expect(row.rendererErrors).toEqual([]);
      return row.lines.join("\n");
    }
    const success = draw(0);
    expect(success).toContain("Build");
    expect(success).toContain("12.5s");
    expect(success).toContain("5 lines");
    expect(success.match(/12345678/g)).toHaveLength(1);
    expect(success).not.toContain("diagnostic");
    const failure = draw(7);
    expect(failure).toContain("exit 7");
    expect(failure).toContain("diagnostic");
    expect(failure).not.toContain("setup");
    const full = draw(0, true);
    expect(full).toContain(processId);
    expect(full).toContain("setup");
    expect(full).not.toContain("exit_code=");
    expect(draw(0, true, true)).toContain("[REDACTED]");
  });
});

it("distinguishes matches from completion and expands the matching lines", async () => {
  await withOfflineRenderer("process_result", [processes], ({ theme }) => {
    function draw(expanded: boolean, match: boolean) {
      const row = renderNotice(
        {
          role: "custom",
          timestamp: 0,
          customType: match ? "supi-process-match" : "supi-process-complete",
          content: "",
          display: true,
          details: {
            processId: "12345678-abcdef",
            status: match ? "running" : "succeeded",
            elapsedMs: 1500,
            label: "Build",
            matches: [{ rule: 2, count: 3, first: 12, last: 42 }],
          },
        },
        { expanded, outputPad: 1, keyText: () => "", keyHint: () => "" },
        theme,
      );
      return row?.render(expanded ? 35 : 80).join("\n");
    }
    expect(draw(false, true)).toContain("Log match");
    expect(draw(false, true)).toContain("1.5s");
    expect(draw(false, false)).toContain("Succeeded");
    for (const match of [true, false]) {
      expect(draw(true, match)).toContain("Build");
      expect(draw(true, match)).toMatch(/Rule 2.*3.*12.*42/);
    }
  });
});

it("discloses omitted processes and restores them on expansion", async () => {
  await withOfflineRenderer("process_list", [processes], (frame) => {
    const result = listResult(
      Array.from({ length: 7 }, (_, i) => ({
        processId: String(i),
        label: `job${i}`,
        status: "running",
        elapsedMs: 500,
      })),
    );
    function draw(expanded: boolean) {
      const row = captureToolRow({
        ...frame,
        expanded,
        width: 80,
        format: "plain",
        selection: {
          toolName: "process_list",
          toolCallId: "list",
          args: {},
          result,
          isError: false,
        },
      });
      expect(row.rendererErrors).toEqual([]);
      return row.lines.join("\n");
    }
    expect(draw(false)).toContain("2 more");
    expect(draw(false)).not.toContain("job6");
    expect(draw(true)).toContain("job6");
  });
});
