import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  configureDebugRegistry,
  getDebugEvents,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestTimingBatch } from "../../src/debug-telemetry.ts";
import { createPullTestClient, createRunningTestClient } from "../helpers/client-test-harness.ts";

const fsPromisesMock = vi.hoisted(() => ({ readFile: vi.fn() }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: fsPromisesMock.readFile };
});

let cwd = "";

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "lsp-diagnostic-timing-"));
  configureDebugRegistry({ enabled: true, maxEvents: 20 });
  fsPromisesMock.readFile.mockImplementation((filePath: string) =>
    Promise.resolve(readFileSync(filePath, "utf8")),
  );
});

afterEach(() => {
  resetDebugRegistry();
  rmSync(cwd, { recursive: true, force: true });
  fsPromisesMock.readFile.mockReset();
});

describe("LSP diagnostic timing observations", () => {
  it("records a pull refresh with workspace identity but no source text", async () => {
    const file = join(cwd, "private-source.ts");
    writeFileSync(file, "const privateSource = true;\n");
    const { client, rpc } = createPullTestClient({ root: cwd, cwd });
    client.didOpen(file, "const privateSource = true;\n");
    rpc.sendRequest.mockResolvedValue({ kind: "full", items: [] });

    await client.refreshOpenDiagnostics({ maxWaitMs: 500, quietMs: 20 });

    const events = getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events;
    expect(events).toEqual([
      expect.objectContaining({
        message: "LSP diagnostic refresh-open completed",
        cwd,
        data: {
          operation: "refresh-open",
          collection: "pull",
          pull: "completed",
          push: "not-used",
          fallback: false,
          settle: "not-used",
          timedOut: false,
          freshness: "observed",
          documentCount: 1,
          outcome: "completed",
          server: "test",
          timing: {
            durationMs: expect.any(Number),
            phasesMs: {
              synchronize: expect.any(Number),
              pull: expect.any(Number),
            },
          },
        },
      }),
    ]);
    // refresh-open stays aggregate: no file identity in data.
    expect(events[0]?.data).not.toHaveProperty("file");
    expect(JSON.stringify(events)).not.toContain("privateSource");
  });

  it("reports the pull requests of a refresh as totals on its one event", async () => {
    const files = ["a.ts", "b.ts", "c.ts"].map((name) => join(cwd, name));
    const { client, rpc } = createPullTestClient({ root: cwd, cwd });
    for (const file of files) {
      writeFileSync(file, "const value = true;\n");
      client.didOpen(file, "const value = true;\n");
    }
    // Stand in for the transport, which adds each completed request to the batch.
    rpc.sendRequest.mockImplementation(
      (method: string, _params: unknown, options: { requestTimings?: RequestTimingBatch }) => {
        options.requestTimings?.add(method, 5);
        return { kind: "full", items: [] };
      },
    );

    await client.refreshOpenDiagnostics({ maxWaitMs: 500, quietMs: 20 });

    const events = getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events;
    expect(events).toHaveLength(1);
    expect(events[0]?.data).toMatchObject({
      operation: "refresh-open",
      documentCount: 3,
      requests: { "textDocument/diagnostic": { count: 3, totalMs: 15, maxMs: 5 } },
    });
  });

  it("records cache reuse for a fully reusable push-only refresh", async () => {
    const file = join(cwd, "cache-refresh.ts");
    writeFileSync(file, "const cacheRefresh = true;\n");
    const { client, rpc } = createRunningTestClient({ root: cwd, cwd });
    client.didOpen(file, "const cacheRefresh = true;\n");
    // Push publications remain observations without request evidence.
    client.handlePublishDiagnostics({
      uri: `file://${file}`,
      version: client.getOpenDocumentVersion(file) ?? undefined,
      diagnostics: [],
    });
    client.handlePublishDiagnostics({
      uri: `file://${file}`,
      version: client.getOpenDocumentVersion(file) ?? undefined,
      diagnostics: [],
    });
    rpc.sendNotification.mockClear();

    await client.refreshOpenDiagnostics({ maxWaitMs: 500, quietMs: 20 });

    const event = getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0];
    expect(event).toEqual(
      expect.objectContaining({
        message: "LSP diagnostic refresh-open incomplete",
        cwd,
        data: expect.objectContaining({
          operation: "refresh-open",
          collection: "push",
          pull: "not-supported",
          push: "settled",
          fallback: false,
          settle: "quiet",
          timedOut: false,
          freshness: "observed",
          documentCount: 1,
          outcome: "incomplete",
          server: "test",
        }),
      }),
    );
    expect(event?.data).not.toHaveProperty("reopen");
    expect(rpc.sendNotification).not.toHaveBeenCalled();
  });

  it("records pull fallback, push settle, and observed freshness", async () => {
    const file = join(cwd, "fallback.ts");
    writeFileSync(file, "const fallback = true;\n");
    const { client, rpc } = createPullTestClient({ root: cwd, cwd });
    client.didOpen(file, "const fallback = true;\n");
    rpc.sendRequest.mockRejectedValue(new Error("pull failed"));
    setTimeout(
      () =>
        client.handlePublishDiagnostics({
          uri: `file://${file}`,
          version: client.getOpenDocumentVersion(file) ?? undefined,
          diagnostics: [],
        }),
      10,
    );
    setTimeout(
      () =>
        client.handlePublishDiagnostics({
          uri: `file://${file}`,
          version: client.getOpenDocumentVersion(file) ?? undefined,
          diagnostics: [],
        }),
      40,
    );

    await client.refreshOpenDiagnostics({ maxWaitMs: 500, quietMs: 20 });

    expect(
      getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0]?.data,
    ).toEqual({
      operation: "refresh-open",
      collection: "pull",
      pull: "failed",
      push: "not-used",
      fallback: false,
      settle: "not-used",
      timedOut: false,
      freshness: "not-observed",
      documentCount: 1,
      outcome: "incomplete",
      server: "test",
      timing: {
        durationMs: expect.any(Number),
        phasesMs: {
          synchronize: expect.any(Number),
          request: expect.any(Number),
        },
      },
    });
  });

  it("does not complete a multi-file refresh when one document has no fresh evidence", async () => {
    const first = join(cwd, "first.ts");
    const second = join(cwd, "second.ts");
    writeFileSync(first, "const first = true;\n");
    writeFileSync(second, "const second = true;\n");
    const { client, rpc } = createPullTestClient({ root: cwd, cwd });
    client.didOpen(first, "const first = true;\n");
    client.didOpen(second, "const second = true;\n");
    rpc.sendRequest.mockImplementation(
      (_method: string, params: { textDocument: { uri: string } }) =>
        params.textDocument.uri.endsWith("first.ts")
          ? Promise.resolve({ kind: "full", items: [] })
          : Promise.resolve({ kind: "unchanged", resultId: "unlinked" }),
    );

    await client.refreshOpenDiagnostics({ maxWaitMs: 80, quietMs: 20 });

    expect(
      getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0]?.data,
    ).toEqual(
      expect.objectContaining({
        collection: "pull",
        pull: "failed",
        freshness: "not-observed",
        outcome: "incomplete",
      }),
    );
  });

  it("records push settle timeout separately from observed freshness", async () => {
    const file = join(cwd, "timeout.ts");
    writeFileSync(file, "const timeout = true;\n");
    const { client } = createRunningTestClient({ root: cwd, cwd });
    client.didOpen(file, "const timeout = true;\n");
    const interval = setInterval(
      () =>
        client.handlePublishDiagnostics({
          uri: `file://${file}`,
          version: client.getOpenDocumentVersion(file) ?? undefined,
          diagnostics: [],
        }),
      10,
    );

    try {
      await client.refreshOpenDiagnostics({ maxWaitMs: 80, quietMs: 30 });
    } finally {
      clearInterval(interval);
    }

    expect(
      getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0]?.data,
    ).toEqual(
      expect.objectContaining({
        collection: "push",
        pull: "not-supported",
        push: "timed-out",
        fallback: false,
        settle: "timed-out",
        timedOut: true,
        freshness: "observed",
        outcome: "timed-out",
      }),
    );
  });

  it("does not classify waiter release as fresh push evidence", async () => {
    vi.useFakeTimers();
    try {
      const file = join(cwd, "released.ts");
      writeFileSync(file, "const released = true;\n");
      const { client } = createRunningTestClient({ root: cwd, cwd });
      let releaseRead!: () => void;
      const readStarted = new Promise<void>((resolve) => {
        fsPromisesMock.readFile.mockImplementationOnce(async (filePath: string) => {
          resolve();
          await new Promise<void>((resolveRead) => {
            releaseRead = resolveRead;
          });
          return readFileSync(filePath, "utf8");
        });
      });

      const pending = client.syncAndWaitForDiagnostics(file, "const released = true;\n");
      await readStarted;
      releaseRead();
      await vi.runAllTicks();
      setTimeout(() => client.didClose(file), 10);
      await vi.advanceTimersByTimeAsync(10);
      await pending;

      expect(
        getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0]?.data,
      ).toEqual(
        expect.objectContaining({
          collection: "push",
          push: "released",
          settle: "released",
          timedOut: false,
          freshness: "not-observed",
          outcome: "incomplete",
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
  it("records a failed single-file request without push confirmation", async () => {
    const file = join(cwd, "single.ts");
    writeFileSync(file, "const single = true;\n");
    const { client, rpc } = createPullTestClient({ root: cwd, cwd });
    rpc.sendRequest.mockRejectedValue(new Error("pull failed"));
    setTimeout(
      () =>
        client.handlePublishDiagnostics({
          uri: `file://${file}`,
          version: client.getOpenDocumentVersion(file) ?? undefined,
          diagnostics: [],
        }),
      10,
    );
    setTimeout(
      () =>
        client.handlePublishDiagnostics({
          uri: `file://${file}`,
          version: client.getOpenDocumentVersion(file) ?? undefined,
          diagnostics: [],
        }),
      40,
    );

    await client.syncAndWaitForDiagnostics(file, "const single = true;\n");

    const event = getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0];
    expect(event).toEqual(
      expect.objectContaining({
        cwd,
        data: expect.objectContaining({
          operation: "sync-file",
          server: "test",
          // The file identity is workspace-relative.
          file: "single.ts",
          collection: "pull",
          pull: "failed",
          push: "not-used",
          fallback: false,
          settle: "not-used",
          timedOut: false,
          freshness: "not-observed",
          documentCount: 1,
          outcome: "incomplete",
        }),
      }),
    );
  });

  it("records a stale single-file answer as superseded, not failed", async () => {
    const file = join(cwd, "superseded.ts");
    writeFileSync(file, "const superseded = true;\n");
    const { client, rpc } = createPullTestClient({ root: cwd, cwd });
    let resolvePull: (report: unknown) => void = () => {};
    rpc.sendRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePull = resolve;
        }),
    );

    const sync = client.syncAndWaitForDiagnostics(file, "const superseded = true;\n");
    await vi.waitFor(() => expect(rpc.sendRequest).toHaveBeenCalledTimes(1));
    // A server-requested refresh advances the evidence revision mid-request.
    (
      client as unknown as { handleServerRequest(method: string, params: unknown): unknown }
    ).handleServerRequest("workspace/diagnostic/refresh", {});
    resolvePull({ kind: "full", items: [] });
    await sync;

    expect(
      getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events.find(
        (event) => (event.data as { operation?: string } | undefined)?.operation === "sync-file",
      )?.data,
    ).toEqual(expect.objectContaining({ pull: "superseded", outcome: "incomplete" }));
  });

  it("records a bounded push-only timeout without a confirmation fallback", async () => {
    vi.useFakeTimers();
    try {
      const file = join(cwd, "reopen-timing.ts");
      writeFileSync(file, "const reopenTiming = true;\n");
      const { client } = createRunningTestClient({ root: cwd, cwd });
      client.didOpen(file, "const reopenTiming = true;\n");
      // A real disk change forces one didChange resynchronization. The push
      // route stays unconfirmed and has no confirmation fallback.
      setTimeout(
        () => client.handlePublishDiagnostics({ uri: `file://${file}`, diagnostics: [] }),
        120,
      );
      setTimeout(
        () => client.handlePublishDiagnostics({ uri: `file://${file}`, diagnostics: [] }),
        135,
      );

      const refresh = client.refreshOpenDiagnostics({ maxWaitMs: 80, quietMs: 20 });
      await vi.advanceTimersByTimeAsync(200);
      await refresh;

      expect(
        getDebugEvents({ source: "lsp", category: "diagnostics.timing" }).events[0]?.data,
      ).toEqual(
        expect.objectContaining({
          operation: "refresh-open",
          collection: "push",
          pull: "not-supported",
          push: "timed-out",
          settle: "timed-out",
          freshness: "not-observed",
          outcome: "timed-out",
          timedOut: true,
          timing: expect.objectContaining({
            phasesMs: expect.objectContaining({
              synchronize: expect.any(Number),
              "push-settle": expect.any(Number),
            }),
          }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});
