import type { ProjectServerStatusReason, ServerOperationSupportMap } from "@mrclrchtr/supi-lsp/api";
import { describe, expect, it } from "vitest";
import { collectServers } from "../../../../src/analysis/health/signals.ts";
import { createWorkspaceLspRuntimeFake } from "../../../helpers/workspace-runtime-fake.ts";

const reasons: ProjectServerStatusReason[] = [
  "process-crashed",
  "process-crash-recovery-pending",
  "process-crash-recovery-exhausted",
];

describe("collectServers", () => {
  it("preserves negotiated operation support", () => {
    const operationSupport: ServerOperationSupportMap = {
      source_action: { server: "advertised", supi: "supported", kinds: ["source.organizeImports"] },
      code_action: { server: "not-advertised", supi: "supported" },
    };
    const runtime = createWorkspaceLspRuntimeFake({
      getProjectServers: () => [
        {
          name: "typescript",
          root: "/project",
          fileTypes: ["ts"],
          status: "running" as const,
          openFiles: [],
          ready: true,
          operationSupport,
        },
      ],
    });

    expect(collectServers(runtime, ["servers"])[0]?.operationSupport).toEqual(operationSupport);
  });

  it("preserves structured process-crash status reasons", () => {
    const runtime = createWorkspaceLspRuntimeFake({
      getProjectServers: () =>
        reasons.map((statusReason) => ({
          name: "typescript",
          root: "/project",
          fileTypes: ["ts"],
          status: "error" as const,
          openFiles: [],
          ready: false,
          statusReason,
        })),
    });

    expect(collectServers(runtime, ["servers"]).map((server) => server.statusReason)).toEqual(
      reasons,
    );
  });
});
