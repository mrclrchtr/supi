import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createDefaultAutomaticLspPathPolicy } from "@mrclrchtr/supi-lsp/api";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  scanSources: vi.fn(async () => ({ status: "complete", files: [] as string[] })),
  lsp: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    shutdown: ReturnType<typeof vi.fn>;
    options: { fileAssociations?: unknown; isConfigurationCurrent?: () => boolean };
  }>,
  tree: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    shutdown: ReturnType<typeof vi.fn>;
    fileAssociations: unknown;
  }>,
  associations: {
    workspaceRoot: "/workspace",
    rules: [],
    languageForFile: vi.fn(() => "c"),
  },
  loadAssociations: vi.fn(() => mocks.associations),
}));
vi.mock("@mrclrchtr/supi-lsp/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mrclrchtr/supi-lsp/api")>()),
  createDefaultAutomaticLspPathPolicy: vi.fn(() => ({
    workspaceRoot: "/workspace",
    configuredPatterns: [],
    isEligible: () => true,
  })),
  LspRuntimeController: class {
    kind = "ready";
    workspaceRuntime = {
      scanWorkspaceSources: mocks.scanSources,
      scanWorkspaceSentinels: () => new Map(),
    };
    start = vi.fn(async () => ({ kind: "ready" as const }));
    shutdown = vi.fn(async () => {});
    constructor(
      _cwd: string,
      _runtime: unknown,
      options: { fileAssociations?: unknown; isConfigurationCurrent?: () => boolean },
    ) {
      mocks.lsp.push({ start: this.start, shutdown: this.shutdown, options });
    }
  },
  scanWorkspaceSentinels: vi.fn(() => new Map()),
}));
vi.mock("@mrclrchtr/supi-tree-sitter/api", () => ({
  TreeSitterRuntimeController: class {
    start = vi.fn(async () => ({ kind: "ready" as const }));
    shutdown = vi.fn(async () => {});
    constructor(_cwd: string, _runtime: unknown, fileAssociations: unknown) {
      mocks.tree.push({ start: this.start, shutdown: this.shutdown, fileAssociations });
    }
  },
}));
vi.mock("../../../src/config.ts", () => ({
  loadProjectFileAssociations: mocks.loadAssociations,
}));

import {
  acquireWorkspaceProviderHost,
  resetWorkspaceProviderHostsForTests,
} from "../../../src/substrate/workspace-provider-host.ts";

describe("Workspace provider host", () => {
  const temporaryDirectories: string[] = [];

  function createAgentDir(): string {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "supi-provider-agent-")));
    temporaryDirectories.push(directory);
    return directory;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const directory of temporaryDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
    vi.clearAllMocks();
    mocks.lsp.length = 0;
    mocks.tree.length = 0;
    mocks.loadAssociations.mockClear();
    resetWorkspaceProviderHostsForTests();
  });

  it("keeps a releasable lease without inferring an empty baseline on scan failure", async () => {
    mocks.scanSources.mockRejectedValueOnce(new Error("scan failed"));
    const lease = await acquireWorkspaceProviderHost(createAgentDir(), { projectTrusted: true });
    expect(lease.sourceBaseline).toBeNull();
    await lease.release();
    expect(mocks.lsp[0]?.shutdown).toHaveBeenCalledOnce();
  });

  it("captures each session's own starting files on a shared host", async () => {
    const cwd = createAgentDir();
    const options = { projectTrusted: true };
    const base = join(cwd, "base.ts");
    const added = join(cwd, "new.ts");
    mocks.scanSources
      .mockResolvedValueOnce({ status: "complete", files: [base] })
      .mockResolvedValueOnce({ status: "complete", files: [base, added] });
    const first = await acquireWorkspaceProviderHost(cwd, options);
    const second = await acquireWorkspaceProviderHost(cwd, options);
    expect(second.lspController).toBe(first.lspController);
    expect(first.sourceBaseline).toEqual(new Set([base]));
    expect(second.sourceBaseline).toEqual(new Set([base, added]));
    await second.release();
    await first.release();
  });

  it.each([true, false])(
    "shares equivalent explicit and default exclusions (explicit first: %s)",
    async (explicitFirst) => {
      const cwd = createAgentDir();
      const first = await acquireWorkspaceProviderHost(cwd, {
        projectTrusted: true,
        exclude: explicitFirst ? [] : undefined,
      });
      const second = await acquireWorkspaceProviderHost(cwd, {
        projectTrusted: true,
        exclude: explicitFirst ? undefined : [],
      });
      expect(second.automaticPathPolicy).toBe(first.automaticPathPolicy);
      await second.release();
      await first.release();
    },
  );

  it("shares caller exclusions without granting trust to workspace LSP commands", async () => {
    const cwd = createAgentDir();
    const options = { projectTrusted: true, exclude: ["generated/"] };
    const first = await acquireWorkspaceProviderHost(cwd, options);
    const second = await acquireWorkspaceProviderHost(cwd, { ...options, exclude: ["generated/"] });
    expect(second.automaticPathPolicy.isEligible("generated/file.ts", "file")).toBe(false);
    expect(mocks.lsp[0]?.options).toMatchObject({
      trust: { trusted: false },
      automaticPathPolicy: first.automaticPathPolicy,
    });
    await expect(acquireWorkspaceProviderHost(cwd, { ...options, exclude: [] })).rejects.toThrow(
      /exclusion/i,
    );
    await second.release();
    await first.release();
  });

  it("rejects a trust change while a workspace host is active", async () => {
    vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());
    const trusted = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });

    expect(trusted.lspController).not.toBeNull();
    await expect(
      acquireWorkspaceProviderHost("/workspace", { projectTrusted: false }),
    ).rejects.toThrow("already uses projectTrusted=true");
    expect(mocks.loadAssociations).toHaveBeenCalledOnce();

    await trusted.release();
    const untrusted = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: false });
    expect(untrusted.lspController).toBeNull();
    expect(mocks.loadAssociations).toHaveBeenCalledTimes(2);
    await untrusted.release();
  });

  it("shares providers until the final lease releases them", async () => {
    vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());
    const first = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });
    const second = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });

    expect(mocks.lsp).toHaveLength(1);
    expect(mocks.tree).toHaveLength(1);
    expect(first.fileAssociations).toBe(mocks.associations);
    expect(second.fileAssociations).toBe(first.fileAssociations);
    expect(mocks.lsp[0]?.options.fileAssociations).toBe(first.fileAssociations);
    expect(mocks.tree[0]?.fileAssociations).toBe(first.fileAssociations);
    expect(mocks.lsp[0]?.start).toHaveBeenCalledOnce();
    expect(mocks.tree[0]?.start).toHaveBeenCalledOnce();

    await first.release();
    expect(mocks.lsp[0]?.shutdown).not.toHaveBeenCalled();
    await second.release();
    expect(mocks.lsp[0]?.shutdown).toHaveBeenCalledOnce();
    expect(mocks.tree[0]?.shutdown).toHaveBeenCalledOnce();
  });

  it("shares relative and symbolic-link paths to the same agent directory", async () => {
    const agentDir = createAgentDir();
    const link = join(createAgentDir(), "agent-link");
    symlinkSync(agentDir, link, "dir");
    vi.stubEnv("PI_CODING_AGENT_DIR", relative(process.cwd(), agentDir));
    const first = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });
    const guard = mocks.lsp[0]?.options.isConfigurationCurrent;
    expect(guard?.()).toBe(true);
    vi.stubEnv("PI_CODING_AGENT_DIR", link);
    const second = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });

    expect(guard?.()).toBe(true);
    expect(second.automaticPathPolicy).toBe(first.automaticPathPolicy);
    expect(createDefaultAutomaticLspPathPolicy).toHaveBeenCalledExactlyOnceWith("/workspace", {
      trust: expect.anything(),
    });
    await first.release();
    await second.release();
  });

  it.each([true, false])(
    "rejects a different active agent directory for trust=%s without acquiring a lease",
    async (projectTrusted) => {
      vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());
      const first = await acquireWorkspaceProviderHost("/workspace", { projectTrusted });
      vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());

      await expect(acquireWorkspaceProviderHost("/workspace", { projectTrusted })).rejects.toThrow(
        "already uses Pi agent directory",
      );
      expect(createDefaultAutomaticLspPathPolicy).toHaveBeenCalledOnce();
      expect(mocks.lsp).toHaveLength(projectTrusted ? 1 : 0);
      expect(mocks.tree).toHaveLength(1);
      await first.release();
      expect(mocks.tree[0]?.shutdown).toHaveBeenCalledOnce();
      if (projectTrusted) expect(mocks.lsp[0]?.shutdown).toHaveBeenCalledOnce();

      const next = await acquireWorkspaceProviderHost("/workspace", { projectTrusted });
      expect(createDefaultAutomaticLspPathPolicy).toHaveBeenLastCalledWith("/workspace", {
        trust: expect.anything(),
      });
      expect(mocks.tree).toHaveLength(2);
      expect(mocks.lsp).toHaveLength(projectTrusted ? 2 : 0);
      await next.release();
      expect(mocks.tree[1]?.shutdown).toHaveBeenCalledOnce();
    },
  );

  it("guards a pending acquisition against an owner change and recovers after release", async () => {
    const firstAgentDir = createAgentDir();
    const secondAgentDir = createAgentDir();
    vi.stubEnv("PI_CODING_AGENT_DIR", firstAgentDir);
    const first = acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });
    vi.stubEnv("PI_CODING_AGENT_DIR", secondAgentDir);
    await expect(
      acquireWorkspaceProviderHost("/workspace", { projectTrusted: true }),
    ).rejects.toThrow("already uses Pi agent directory");

    const firstLease = await first;
    expect(firstLease.lspController).not.toBeNull();
    const guard = mocks.lsp[0]?.options.isConfigurationCurrent;
    expect(guard).toBeTypeOf("function");
    expect(guard?.()).toBe(false);

    vi.stubEnv("PI_CODING_AGENT_DIR", firstAgentDir);
    expect(guard?.()).toBe(true);
    vi.stubEnv("PI_CODING_AGENT_DIR", secondAgentDir);

    await firstLease.release();
    expect(mocks.lsp[0]?.shutdown).toHaveBeenCalledOnce();
    expect(mocks.tree[0]?.shutdown).toHaveBeenCalledOnce();

    const recovered = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });
    expect(mocks.lsp).toHaveLength(2);
    expect(mocks.lsp[1]?.options.isConfigurationCurrent?.()).toBe(true);
    await recovered.release();
    expect(mocks.lsp[1]?.shutdown).toHaveBeenCalledOnce();
  });

  it("does not bind an agent directory when policy validation fails", async () => {
    vi.mocked(createDefaultAutomaticLspPathPolicy).mockImplementationOnce(() => {
      throw new Error("Invalid exclusion configuration");
    });
    vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());
    await expect(
      acquireWorkspaceProviderHost("/workspace", { projectTrusted: true }),
    ).rejects.toThrow("Invalid exclusion configuration");
    expect(mocks.tree).toHaveLength(0);
    vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());
    const next = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });
    await next.release();
    expect(mocks.lsp[0]?.shutdown).toHaveBeenCalledOnce();
  });

  it("keeps a pending acquirer alive while the prior lease releases", async () => {
    vi.stubEnv("PI_CODING_AGENT_DIR", createAgentDir());
    const first = await acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });
    const pending = acquireWorkspaceProviderHost("/workspace", { projectTrusted: true });

    await first.release();
    const second = await pending;

    expect(second.lspController).not.toBeNull();
    expect(mocks.lsp[0]?.shutdown).not.toHaveBeenCalled();
    await second.release();
    expect(mocks.lsp[0]?.shutdown).toHaveBeenCalledOnce();
  });
});
