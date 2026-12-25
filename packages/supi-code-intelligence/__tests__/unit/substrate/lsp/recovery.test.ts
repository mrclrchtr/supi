import { createPiMock, getHandlerOrThrow, makeCtx } from "@mrclrchtr/supi-test-utils";
import { describe, expect, it, vi } from "vitest";
import { registerWorkspaceRecoveryHandler } from "../../../../src/substrate/lsp/recovery.ts";
import { createLspAdapterState } from "../../../../src/substrate/lsp/state.ts";

describe("workspace LSP recovery", () => {
  it("notifies the runtime about the literal @ path written by Pi", async () => {
    const pi = createPiMock();
    const noteWorkspaceWrites = vi.fn();
    const state = createLspAdapterState();
    state.controller = {
      cwd: "/workspace",
      workspaceRuntime: { noteWorkspaceWrites },
    } as never;
    registerWorkspaceRecoveryHandler(pi, state);

    await getHandlerOrThrow(pi, "tool_result")(
      { toolName: "write", isError: false, input: { path: "@src/a.ts" } },
      makeCtx({ cwd: "/workspace" }),
    );

    expect(noteWorkspaceWrites).toHaveBeenCalledWith([
      { uri: "file:///workspace/@src/a.ts", type: 2 },
    ]);
  });

  it("notifies the runtime about every successfully applied refactor file", async () => {
    const pi = createPiMock();
    const noteWorkspaceWrites = vi.fn();
    const state = createLspAdapterState();
    state.controller = {
      cwd: "/workspace",
      workspaceRuntime: { noteWorkspaceWrites },
    } as never;
    registerWorkspaceRecoveryHandler(pi, state);

    const handler = getHandlerOrThrow(pi, "tool_result");
    await handler(
      {
        toolName: "code_refactor_apply",
        isError: false,
        details: {
          type: "search",
          data: {
            confidence: "semantic",
            changedFiles: ["src/a.ts", "src/b.ts"],
            recoveryFiles: ["/workspace/link/a.ts", "/workspace/link/b.ts", "/workspace/link/a.ts"],
          },
        },
      },
      makeCtx({ cwd: "/workspace" }),
    );

    expect(noteWorkspaceWrites).toHaveBeenCalledTimes(2);
    expect(noteWorkspaceWrites).toHaveBeenNthCalledWith(1, [
      { uri: "file:///workspace/link/a.ts", type: 2 },
    ]);
    expect(noteWorkspaceWrites).toHaveBeenNthCalledWith(2, [
      { uri: "file:///workspace/link/b.ts", type: 2 },
    ]);
  });

  it("reconciles workspace files after every shell call, including failed ones", async () => {
    const pi = createPiMock();
    const reconcileWorkspaceFiles = vi.fn().mockResolvedValue(undefined);
    const state = createLspAdapterState();
    state.controller = {
      cwd: "/workspace",
      workspaceRuntime: { reconcileWorkspaceFiles },
    } as never;
    registerWorkspaceRecoveryHandler(pi, state);

    const handler = getHandlerOrThrow(pi, "tool_execution_end");
    await handler({ toolName: "bash", isError: true }, makeCtx({ cwd: "/workspace" }));
    await handler({ toolName: "powershell", isError: false }, makeCtx({ cwd: "/workspace" }));
    await handler({ toolName: "read", isError: false }, makeCtx({ cwd: "/workspace" }));

    expect(reconcileWorkspaceFiles).toHaveBeenCalledTimes(2);
  });
});
