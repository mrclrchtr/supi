import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import type { ToolResultEvent } from "@earendil-works/pi-coding-agent";
import agentExtension from "@mrclrchtr/supi-agent/extension";
import { createOfflineSession, type OfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { expect, it } from "vitest";
import { LocalReviewAuditStore } from "../../src/audit/local-review-audit-store.ts";
import reviewExtension from "../../src/extension.ts";
import { registerReviewAuditTool } from "../../src/tool/review_audit/register.ts";
import { reviewAuditSpec } from "../../src/tool/review_audit/spec.ts";
import { expectStructuredContent } from "../helpers/structured-result.ts";

it.each(["agent", "review"])(
  "keeps structured orchestration tools out of Codemode with %s registered first",
  async (first) => {
    const cwd = await mkdtemp(join(tmpdir(), "supi-review-tools-"));
    let offline: OfflineSession | undefined;
    try {
      offline = await createOfflineSession({
        cwd,
        extensionFactories:
          first === "review"
            ? [reviewExtension, agentExtension]
            : [agentExtension, reviewExtension],
      });
      for (const name of ["review_run", "agent_result"]) {
        expect(offline.session.getToolDefinition(name)).toMatchObject({
          exposure: "model-only",
          outputSchema: expect.any(Object),
        });
      }
      const collector = offline.session.getToolDefinition("agent_result");
      for (const kind of ["review-progress", "delegation-progress"]) {
        expectStructuredContent(collector, {
          structuredContent: {
            kind,
            batchId: "batch",
            tasks: [],
            ...(kind === "delegation-progress" && { completedCount: 0, totalCount: 1 }),
          },
        });
      }
      const result = await offline.runScript(
        'return ["review_run" in tools, "agent_result" in tools];',
      );
      expect(textContent(result)).toContain("[false,false]");
      expect(result.isError).toBe(false);
    } finally {
      await offline?.dispose();
      await rm(cwd, { recursive: true, force: true });
    }
  },
);

function textContent(result: ToolResultMessage): string {
  return result.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

it("routes reviewer replay reads through Pi default codemode without expanding audit selection", async () => {
  const directory = await mkdtemp(join(tmpdir(), "supi-review-codemode-"));
  const audits = new LocalReviewAuditStore({ agentDir: directory });
  const observed: ToolResultEvent[] = [];
  const artifactId = "review-audit-11111111-1111-1111-1111-111111111111";
  const messages = [
    { role: "user", content: "UNSELECTED_REPLAY_SECRET" },
    { role: "assistant", content: [{ type: "text", text: "SELECTED_MESSAGE_SECRET" }] },
  ];
  const raw = JSON.stringify(
    { format: "supi-review-audit/v1", messages, packet: "PRIVATE_PACKET_".repeat(2_000) },
    null,
    2,
  );
  let offline: OfflineSession | undefined;
  try {
    const auditDirectory = join(directory, "supi-review", "audits");
    await mkdir(auditDirectory, { recursive: true });
    await writeFile(join(auditDirectory, `${artifactId}.json`), raw);
    offline = await createOfflineSession({
      cwd: directory,
      extensionFactories: [
        (pi) => {
          registerReviewAuditTool(pi, audits);
          pi.on("tool_result", (event) => {
            observed.push(event);
          });
        },
      ],
    });
    const { session } = offline;
    expect(session.getToolDefinition(reviewAuditSpec.name)?.outputSchema).toEqual(
      reviewAuditSpec.outputSchema,
    );
    const runScript = (code: string) => {
      if (!offline) throw new Error("Session not initialized");
      return offline.runScript(code);
    };
    const result = await runScript(`
      const listed = await tools.review_audit({});
      const outline = await tools.review_audit({ artifactId: listed.audits[0].artifactId });
      const message = await tools.review_audit({ artifactId: outline.artifactId, view: "message", messageIndex: outline.messageIndexes[1] });
      const raw = await tools.review_audit({ artifactId: outline.artifactId, view: "raw", limit: 1024 });
      return {
        listMode: listed.mode, totalAudits: listed.totalAudits,
        outlineMode: outline.mode, roles: outline.rows.map(row => row.role),
        metadataOnly: !JSON.stringify({ listed, outline }).includes("SECRET"),
        messageMode: message.mode, messageIndex: message.messageIndex,
        selectedOnly: message.text.includes("SELECTED_MESSAGE_SECRET") && !message.text.includes("UNSELECTED_REPLAY_SECRET"),
        rawMode: raw.mode, rawIsPage: raw.text.length < raw.totalCharacters && raw.nextOffset !== undefined,
        cleanPages: ![listed, outline, message, raw].some(page => page.text.includes("[output paged;"))
      };
    `);
    expect(result.isError).toBe(false);
    const text = textContent(result);
    for (const fragment of [
      '"listMode":"list","totalAudits":1',
      '"outlineMode":"outline","roles":["user","assistant"]',
      '"metadataOnly":true',
      '"messageMode":"message","messageIndex":1',
      '"selectedOnly":true',
      '"rawMode":"raw","rawIsPage":true',
      '"cleanPages":true',
    ])
      expect(text).toContain(fragment);

    const readerEvents = observed.filter((event) => event.toolName === "review_audit");
    expect(readerEvents).toHaveLength(4);
    for (const event of readerEvents) {
      expectStructuredContent(session.getToolDefinition(event.toolName), event);
      expect(event.isError).toBe(false);
    }

    for (const [code, error] of [
      [
        'return await tools.review_audit({ artifactId: "review-audit-22222222-2222-2222-2222-222222222222" });',
        "not found or has expired",
      ],
      [
        `return await tools.review_audit({ artifactId: "${artifactId}", view: "message" });`,
        "requires a non-negative integer messageIndex",
      ],
    ]) {
      const failure = await runScript(code);
      expect(failure.isError).toBe(true);
      expect(textContent(failure)).toContain(error);
    }
  } finally {
    await offline?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
