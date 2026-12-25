import { spawnSync } from "node:child_process";
import { convertResponsesTools } from "@earendil-works/pi-ai/api/openai-responses-shared";
import { expect, it } from "vitest";
import { parseProbeArgs, probe } from "../pi-tool-probe.mjs";

const model = { provider: "test", id: "synthetic" };
const args = ["submit_review", "--model", "test/synthetic"];

it("defaults to one call and preserves provider-qualified model paths", () => {
  expect(parseProbeArgs(["submit_review", "--model", "test/vendor/model"])).toEqual({
    provider: "test",
    id: "vendor/model",
    samples: 1,
    compare: false,
  });
  for (const bad of [
    [...args, "--samples", "0"],
    [...args, "--samples", "1.5"],
    [...args, "--compare", "force"],
    ["other", ...args.slice(1)],
    ["submit_review", "--model", "no-provider"],
  ]) {
    expect(() => parseProbeArgs(bad)).toThrow();
  }
});

it("exits before a live request on invalid CLI input", () => {
  const result = spawnSync("jiti", ["scripts/pi-tool-probe.mjs", ...args, "--samples", "-1"], {
    encoding: "utf8",
    timeout: 10000,
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Usage: pnpm probe:tool");
  expect(result.stdout).toBe("");
});

it("does not score a truncated tool call as a submission", async () => {
  const report = await probe(
    {
      streamSimple: () => ({
        result: async () => ({
          stopReason: "length",
          content: [{ type: "toolCall", name: "submit_review", arguments: {} }],
        }),
      }),
    },
    model,
    1,
    false,
  );
  expect(report.prefer).toMatchObject({ truncated: 1, checked: 0, accepted: 0, rejected: 0 });
});

it("alternates matched requests and distinguishes pre-validation schema failures from tool acceptance", async () => {
  const requests = [];
  const runtime = {
    streamSimple(_, context, options) {
      const [tool] = context.tools;
      const strict = Boolean(tool.constrainedSampling);
      requests.push([strict, context.messages[0].content]);
      const [declaration] = convertResponsesTools([tool], { supportsStrictMode: true });
      options.onPayload(
        strict ? { input: [{ tools: [declaration] }] } : { tools: [{ function: declaration }] },
      );
      return {
        result: async () => ({
          content: [
            {
              type: "toolCall",
              id: "call",
              name: tool.name,
              arguments: {
                summary: "Checked.",
                findings: strict ? [] : "invalid",
                criteriaCoverage: { status: "complete" },
              },
            },
          ],
          usage: { totalTokens: 10 },
        }),
      };
    },
  };
  const report = await probe(runtime, model, 2, true);
  expect(requests.map(([strict]) => strict)).toEqual([false, true, true, false]);
  expect(requests[0][1]).toBe(requests[1][1]);
  expect(requests[2][1]).toBe(requests[3][1]);
  expect(report.default).toMatchObject({ strict: 0, checked: 2, schemaValid: 0, rejected: 2 });
  expect(report.prefer).toMatchObject({
    strict: 2,
    checked: 2,
    schemaValid: 0,
    accepted: 2,
    tokens: 20,
  });
});

it("stops on provider failure without exposing the error or sending the other arm", async () => {
  let requests = 0;
  const report = await probe(
    {
      streamSimple() {
        requests++;
        throw new Error("private provider details");
      },
    },
    model,
    10,
    true,
  );
  expect(requests).toBe(1);
  expect(report.default).toMatchObject({ providerErrors: 1, failureStage: "before payload" });
  expect(JSON.stringify(report)).not.toContain("private provider details");
});
