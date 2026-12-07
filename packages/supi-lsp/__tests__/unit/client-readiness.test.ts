// Unit tests for LspClient readiness state machine.

import { CodeRequestDeadlineError } from "@mrclrchtr/supi-code-runtime/api";
import {
  configureDebugRegistry,
  getDebugEvents,
  DEBUG_IDENTITY_TRUNCATION_MARKER as IDENTITY_TRUNCATION_MARKER,
  MAX_DEBUG_IDENTITY_STRING as MAX_IDENTITY_STRING,
  resetDebugRegistry,
} from "@mrclrchtr/supi-core/debug";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProgressToken } from "vscode-languageserver-protocol";
import { LspClient } from "../../src/client/client.ts";

// biome-ignore lint/suspicious/noExplicitAny: accessing private members for testing
type AnyClient = any;

function createClient(opts: { readinessTimeoutMs?: number; name?: string } = {}): LspClient {
  const client = new LspClient(
    opts.name ?? "test",
    {
      command: "echo",
      args: [],
      fileTypes: ["ts"],
      rootMarkers: ["tsconfig.json"],
      readinessTimeoutMs: opts.readinessTimeoutMs,
    },
    "/project",
    undefined,
    "/workspace",
  );
  // Simulate running state (no real process spawned)
  (client as AnyClient)._status = "running";
  (client as AnyClient).capabilities = { hoverProvider: true };
  (client as AnyClient).rpc = {
    sendNotification: vi.fn(),
    sendRequest: vi.fn().mockResolvedValue({}),
    onNotification: vi.fn(),
    onRequest: vi.fn(),
    dispose: vi.fn(),
  };
  // Arm the no-progress timer using the same production method called by start()
  (client as AnyClient).armNoProgressTimer();
  return client;
}

/**
 * Simulate a `$/progress` notification arriving from the server.
 * Calls the private handleProgress method directly.
 */
function sendProgress(
  client: LspClient,
  token: ProgressToken,
  kind: "begin" | "report" | "end",
): void {
  const c = client as AnyClient;
  c.handleProgress?.({
    token,
    value: { kind, title: kind === "begin" ? "Indexing" : undefined },
  });
}

/**
 * Simulate `window/workDoneProgress/create` request from the server.
 */
function sendCreateProgress(client: LspClient, token: ProgressToken): void {
  const c = client as AnyClient;
  // Call the real handler path so per-token timeout is started
  c.handleServerRequest?.("window/workDoneProgress/create", { token });
}

/**
 * Assert that `getReady()` resolves within the current fake-timer tick.
 */
async function assertGetReadyResolves(client: LspClient): Promise<void> {
  const c = client as AnyClient;
  const readyPromise = c.getReady?.();
  if (!readyPromise) throw new Error("getReady is not implemented");
  await vi.advanceTimersByTimeAsync(0);
  await expect(readyPromise).resolves.toBeUndefined();
}

describe("LspClient readiness state machine", () => {
  beforeEach(() => {
    configureDebugRegistry({ enabled: true, maxEvents: 100 });
    vi.useFakeTimers();
  });

  afterEach(() => {
    resetDebugRegistry();
    vi.useRealTimers();
  });

  it("keeps readiness events ambient without a Debug Operation ID", () => {
    const client = createClient();

    sendProgress(client, "ambient-token", "begin");
    sendProgress(client, "ambient-token", "end");

    const events = getDebugEvents({ source: "lsp" }).events.filter((event) =>
      event.category.startsWith("readiness."),
    );
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.operationId === undefined)).toBe(true);
  });

  it("carries server and workspace identity on every readiness event", () => {
    const client = createClient();

    sendCreateProgress(client, "token-1");
    sendProgress(client, "token-1", "begin");
    sendProgress(client, "token-1", "end");

    const events = getDebugEvents({ source: "lsp" }).events.filter((event) =>
      event.category.startsWith("readiness."),
    );
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(event.cwd).toBe("/workspace");
      expect(event.data).toMatchObject({ server: "test", root: "/project" });
    }
  });

  it("bounds a long server name on every readiness event", () => {
    const longSuffix = "x".repeat(MAX_IDENTITY_STRING + 100);
    const longName = `server-${longSuffix}`;
    const client = createClient({ name: longName });

    sendCreateProgress(client, "token-1");
    sendProgress(client, "token-1", "begin");
    sendProgress(client, "token-1", "end");

    const events = getDebugEvents({ source: "lsp" }).events.filter((event) =>
      event.category.startsWith("readiness."),
    );
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      const server = (event.data as { server?: string } | undefined)?.server;
      expect(server).toBeDefined();
      expect(server?.length).toBe(MAX_IDENTITY_STRING);
      expect(server?.endsWith(IDENTITY_TRUNCATION_MARKER)).toBe(true);
      expect(server).not.toContain("x".repeat(MAX_IDENTITY_STRING));
    }
  });

  it("never embeds raw progress-token values in readiness messages or data", async () => {
    const client = createClient({ readinessTimeoutMs: 50 });

    sendProgress(client, "top-secret-token-1", "begin");
    sendProgress(client, "top-secret-token-1", "report");
    sendProgress(client, "top-secret-token-1", "end");
    sendCreateProgress(client, "top-secret-token-2");
    sendProgress(client, "top-secret-token-2", "begin");
    await vi.advanceTimersByTimeAsync(50);

    const events = getDebugEvents({ source: "lsp" }).events.filter((event) =>
      event.category.startsWith("readiness."),
    );
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("top-secret-token");
    // Timeout-duration facts stay available.
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "readiness.token-timeout",
          data: expect.objectContaining({ timeoutMs: 50 }),
        }),
      ]),
    );
  });

  it("names the stalled work by its begin title when a token times out", async () => {
    const client = createClient({ readinessTimeoutMs: 50 });

    sendProgress(client, "maven-import", "begin");
    await vi.advanceTimersByTimeAsync(50);

    const events = getDebugEvents({ source: "lsp" }).events;
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "readiness.progress-begin",
          data: expect.objectContaining({ title: "Indexing" }),
        }),
        expect.objectContaining({
          category: "readiness.token-timeout",
          data: expect.objectContaining({ title: "Indexing", timeoutMs: 50 }),
        }),
      ]),
    );
  });

  // ── Test 1: No progress → 2s window → ready ────────────────────────
  it("resolves ready after 2s when no progress token arrives", async () => {
    const client = createClient();

    // Initially not ready
    expect(client.ready).toBe(false);

    // Advance 2s to fire the no-progress timer
    await vi.advanceTimersByTimeAsync(2_000);

    expect(client.ready).toBe(true);
    await assertGetReadyResolves(client);
  });

  // ── Test 2: Single token → begin → end → ready ─────────────────────
  it("resolves ready after a single begin→end cycle", async () => {
    const client = createClient();

    sendCreateProgress(client, "token-1");
    sendProgress(client, "token-1", "begin");

    expect(client.ready).toBe(false);

    sendProgress(client, "token-1", "end");
    await vi.advanceTimersByTimeAsync(0);

    expect(client.ready).toBe(true);
    await assertGetReadyResolves(client);
  });

  // ── Test 3: Multi-token ─────────────────────────────────────────────
  it("resolves ready only after all concurrent tokens end", async () => {
    const client = createClient();

    sendCreateProgress(client, "token-1");
    sendProgress(client, "token-1", "begin");
    sendCreateProgress(client, "token-2");
    sendProgress(client, "token-2", "begin");

    expect(client.ready).toBe(false);

    // End token-1 first — still not ready
    sendProgress(client, "token-1", "end");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(false);

    // End token-2 — now ready
    sendProgress(client, "token-2", "end");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(true);
    await assertGetReadyResolves(client);
  });

  // ── Test 4: begin without end → per-token timeout → ready ──────────
  it("resolves ready after per-token timeout when no end arrives", async () => {
    const client = createClient({ readinessTimeoutMs: 100 });

    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);

    // Advance past the per-token timeout
    await vi.advanceTimersByTimeAsync(100);
    expect(client.ready).toBe(true);
    await assertGetReadyResolves(client);
  });

  // ── Test 5: New begin after ready → re-opens readiness ──────────────
  it("flips ready to false on new begin and re-resolves on end", async () => {
    const client = createClient();

    // First, get to ready state
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    // New begin arrives
    sendProgress(client, "token-2", "begin");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(false);

    // End → ready again
    sendProgress(client, "token-2", "end");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(true);
  });

  // ── Test 6: Crash during waiting → getReady() rejects ───────────────
  it("rejects getReady() when client crashes while waiting", async () => {
    const client = createClient();

    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);

    // Start waiting
    const readyPromise = (client as AnyClient).getReady?.();
    if (!readyPromise) throw new Error("getReady is not implemented");

    // getReady() is async, so it returns a new promise that mirrors
    // _readyPromise — the production .catch() on _readyPromise does not
    // propagate to this wrapper. Catch it here to prevent unhandled rejection.
    readyPromise.catch(() => {});

    // Simulate crash: process exits with error status
    (client as AnyClient).rejectReady?.(new Error("Client crashed"));
    await vi.advanceTimersByTimeAsync(0);

    await expect(readyPromise).rejects.toThrow("Client crashed");
    expect(client.ready).toBe(false);
  });

  // ── Test 7: Shutdown while waiting → rejects pending ────────────────
  it("rejects getReady() when client shuts down while waiting", async () => {
    const client = createClient();

    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);

    const readyPromise = (client as AnyClient).getReady?.();
    if (!readyPromise) throw new Error("getReady is not implemented");

    // getReady() is async, so it returns a new promise that mirrors
    // _readyPromise — the production .catch() on _readyPromise does not
    // propagate to this wrapper. Catch it here to prevent unhandled rejection.
    readyPromise.catch(() => {});

    // Shutdown: clear readiness state
    (client as AnyClient).rejectReady?.(new Error("Client shutdown"));
    await vi.advanceTimersByTimeAsync(0);

    await expect(readyPromise).rejects.toThrow("Client shutdown");
    expect(client.ready).toBe(false);
  });

  // ── Test 8: Token cleanup after end ─────────────────────────────────
  it("cleans up trackedTokens and tokenTimeouts after end", async () => {
    const client = createClient({ readinessTimeoutMs: 100 });

    sendProgress(client, "token-1", "begin");

    // Verify token is tracked before end
    const trackedBefore = (client as AnyClient).trackedTokens;
    expect(trackedBefore?.size).toBeGreaterThanOrEqual(1);

    sendProgress(client, "token-1", "end");
    await vi.advanceTimersByTimeAsync(0);

    // After end + all-tokens-check, trackedTokens should be cleared
    const trackedAfter = (client as AnyClient).trackedTokens;
    expect(trackedAfter?.size ?? 0).toBe(0);

    // tokenTimeouts should also be cleared
    const timeoutsAfter = (client as AnyClient).tokenTimeouts;
    expect(timeoutsAfter?.size ?? 0).toBe(0);
  });

  // ── Test 9: getReady() resolves when ready is already true ──────────
  it("resolves getReady() immediately when already ready", async () => {
    const client = createClient();

    // Get to ready state via no-progress timer
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    // getReady() should resolve immediately without waiting
    const readyPromise = (client as AnyClient).getReady?.();
    if (!readyPromise) throw new Error("getReady is not implemented");
    await expect(readyPromise).resolves.toBeUndefined();
  });

  // ── Test 10: create is pending and does not cancel the grace window ──
  it("resolves ready at 2s when create arrives without begin", async () => {
    const client = createClient({ readinessTimeoutMs: 100 });

    // Send create request at 1s (before the 2s timer fires)
    await vi.advanceTimersByTimeAsync(1_000);
    sendCreateProgress(client, "token-1");
    expect(client.ready).toBe(false);

    // No per-token timeout may resolve early for a pending token.
    await vi.advanceTimersByTimeAsync(100);
    expect(client.ready).toBe(false);

    // The 2s no-progress window still resolves readiness.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(client.ready).toBe(true);
  });

  // ── Test 11: No-progress timer cancelled by $/progress begin (no prior create) ──
  it("does not resolve ready at 2s when begin arrives without prior create", async () => {
    const client = createClient();

    // Send begin directly at 1s (server skips create)
    await vi.advanceTimersByTimeAsync(1_000);
    sendProgress(client, "token-1", "begin");

    // Advance to 2s+ — timer should have been cancelled by handleProgress
    await vi.advanceTimersByTimeAsync(1_500);
    expect(client.ready).toBe(false); // still waiting for end
  });

  // ── Test 12: Crash before no-progress timer leaves ready false ──────
  it("does not resolve ready at 2s after client crash", async () => {
    const client = createClient();

    // Crash at 1s — exit handler cancels timer then rejects
    await vi.advanceTimersByTimeAsync(1_000);
    (client as AnyClient).cancelNoProgressTimer?.();
    (client as AnyClient).rejectReady?.(new Error("Client crashed"));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(false);

    // Advance past 2s — timer was cancelled, ready stays false
    await vi.advanceTimersByTimeAsync(1_500);
    expect(client.ready).toBe(false);
  });

  // ── Test 13: create without begin never blocks a ready client ──────
  it("does not block readiness when create arrives without begin", async () => {
    const client = createClient({ readinessTimeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    sendCreateProgress(client, "token-1");
    expect(client.ready).toBe(true);
    // No per-token timeout is armed for a pending token.
    expect((client as AnyClient).tokenTimeouts.size ?? 0).toBe(0);
    // The pending token stays tracked until end, begin, or teardown.
    expect((client as AnyClient).trackedTokens.has("token-1")).toBe(true);
  });

  // ── Test 19: begin after create arms the bounded token timeout ─────
  it("starts the bounded token timeout only after begin", async () => {
    const client = createClient({ readinessTimeoutMs: 100 });

    sendCreateProgress(client, "token-1");
    expect(client.ready).toBe(false);
    expect((client as AnyClient).tokenTimeouts.size ?? 0).toBe(0);

    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);
    expect((client as AnyClient).tokenTimeouts.size ?? 0).toBe(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(client.ready).toBe(true);
  });

  // ── Test 20: duplicate create is inert ─────────────────────────────
  it("treats duplicate create requests as inert", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    sendCreateProgress(client, "token-1");
    sendCreateProgress(client, "token-1");
    expect(client.ready).toBe(true);
    expect((client as AnyClient).trackedTokens.get("token-1")).toBe("created");
    expect((client as AnyClient).tokenTimeouts.size ?? 0).toBe(0);
  });

  // ── Test 21: end for an unknown token is ignored ───────────────────
  it("ignores end for a token that was never created", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    sendProgress(client, "ghost-token", "end");
    expect(client.ready).toBe(true);
    expect((client as AnyClient).trackedTokens.has("ghost-token")).toBe(false);
  });

  // ── Test 22: end for a pending token removes it without blocking ───
  it("removes a pending token on end without blocking readiness", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    sendCreateProgress(client, "token-1");
    sendProgress(client, "token-1", "end");
    expect(client.ready).toBe(true);
    expect((client as AnyClient).trackedTokens.has("token-1")).toBe(false);
  });

  // ── Test 23: report retains the active state ───────────────────────
  it("retains the active state across report notifications", async () => {
    const client = createClient();

    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);
    sendProgress(client, "token-1", "report");
    expect(client.ready).toBe(false);
    sendProgress(client, "token-1", "report");
    expect(client.ready).toBe(false);

    sendProgress(client, "token-1", "end");
    expect(client.ready).toBe(true);
  });

  // ── Test 24: stray end after crash cannot restore readiness ────────
  it("does not restore readiness from a stray end after a crash", async () => {
    const client = createClient();
    sendProgress(client, "token-1", "begin");
    (client as AnyClient).rejectReady?.(new Error("Client crashed"));
    (client as AnyClient)._status = "error";
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(false);

    sendProgress(client, "token-1", "end");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.ready).toBe(false);
  });

  // ── Test 25: dispose tears down tokens and rejects readiness ───────
  it("tears down pending tokens and rejects readiness on dispose", async () => {
    const client = createClient();
    sendCreateProgress(client, "token-1");
    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);

    const readyPromise = (client as AnyClient).getReady?.();
    readyPromise.catch(() => {});
    (client as AnyClient).dispose?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(client.ready).toBe(false);
    expect((client as AnyClient).trackedTokens.size ?? 0).toBe(0);
    expect((client as AnyClient).tokenTimeouts.size ?? 0).toBe(0);
    await expect(readyPromise).rejects.toThrow("Client disposed");
  });

  // ── Test 14: process error handler rejects pending readiness ────────
  it("rejects getReady() when process error fires", async () => {
    const client = createClient();

    sendProgress(client, "token-1", "begin");
    expect(client.ready).toBe(false);

    const readyPromise = (client as AnyClient).getReady?.();
    if (!readyPromise) throw new Error("getReady is not implemented");
    // getReady() is async, so it returns a new promise that mirrors
    // _readyPromise — the production .catch() on _readyPromise does not
    // propagate to this wrapper. Catch it here to prevent unhandled rejection.
    readyPromise.catch(() => {});

    // Simulate process error (no exit event)
    (client as AnyClient).rejectReady?.(new Error("Client process error"));
    await vi.advanceTimersByTimeAsync(0);

    await expect(readyPromise).rejects.toThrow("Client process error");
    expect(client.ready).toBe(false);
  });

  // ── Test 15: getReady() after crash does not auto-resolve ──────────
  it("does not auto-resolve getReady() after crash when status is error", async () => {
    const client = createClient();

    // Simulate crash: cancel timer, reject readiness, set status to error
    (client as AnyClient).cancelNoProgressTimer?.();
    (client as AnyClient).rejectReady?.(new Error("Client crashed"));
    (client as AnyClient)._status = "error";
    await vi.advanceTimersByTimeAsync(0);

    // After crash, getReady() must not set isReady to true
    const readyPromise = (client as AnyClient).getReady?.();
    await vi.advanceTimersByTimeAsync(0);

    // getReady() returns a resolved promise (immediate-return path),
    // but must not flip isReady because the client crashed.
    await expect(readyPromise).resolves.toBeUndefined();
    expect(client.ready).toBe(false);
  });

  // ── Test 16: getReady() after shutdown does not auto-resolve ───────
  it("does not auto-resolve getReady() after shutdown when status is shutdown", async () => {
    const client = createClient();

    // Simulate shutdown: cancel timer, reject readiness, set status to shutdown
    (client as AnyClient).cancelNoProgressTimer?.();
    (client as AnyClient).rejectReady?.(new Error("Client shutdown"));
    (client as AnyClient)._status = "shutdown";
    await vi.advanceTimersByTimeAsync(0);

    const readyPromise = (client as AnyClient).getReady?.();
    await vi.advanceTimersByTimeAsync(0);

    await expect(readyPromise).resolves.toBeUndefined();
    expect(client.ready).toBe(false);
  });

  // ── Test 17: read queries preserve unavailability after crash ──────
  it("returns unavailable from semantic read queries after crash", async () => {
    const client = createClient();

    // Let the no-progress timer fire so the client becomes ready initially
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    // Crash the client: cancel timer, reject readiness, set status to error
    (client as AnyClient).cancelNoProgressTimer?.();
    (client as AnyClient).rejectReady?.(new Error("Client crashed"));
    (client as AnyClient)._status = "error";
    // Clear the rpc reference so the early-return guard in request() fires
    (client as AnyClient).rpc = null;
    await vi.advanceTimersByTimeAsync(0);

    // Read queries retain a typed unavailable outcome when the client is down.
    expect((await client.hover("test.ts", { line: 0, character: 0 })).kind).toBe("unavailable");
    expect((await client.definition("test.ts", { line: 0, character: 0 })).kind).toBe(
      "unavailable",
    );
    expect((await client.references("test.ts", { line: 0, character: 0 })).kind).toBe(
      "unavailable",
    );
    expect((await client.documentSymbols("test.ts")).kind).toBe("unavailable");
    expect((await client.workspaceSymbol("foo")).kind).toBe("unavailable");
    expect(await client.rename("test.ts", { line: 0, character: 0 }, "newName")).toBeNull();
    expect(
      await client.codeActions(
        "test.ts",
        { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        { diagnostics: [], only: [] },
      ),
    ).toBeNull();
  });

  it("preserves protocol null as a completed empty query", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    (client as AnyClient).rpc.sendRequest = vi.fn().mockResolvedValue(null);

    await expect(client.hover("test.ts", { line: 0, character: 0 })).resolves.toEqual({
      kind: "completed",
      data: null,
    });
  });

  it("forwards signal, deadline, and Debug Operation ID from semantic request control", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    const sendRequest = vi.fn().mockResolvedValue(null);
    (client as AnyClient).rpc.sendRequest = sendRequest;
    const controller = new AbortController();
    const control = {
      operationId: "op-AAAAAAAAAAAAAAAAAAAAAA",
      signal: controller.signal,
      deadline: Date.now() + 60_000,
    };

    await client.hover("test.ts", { line: 0, character: 0 }, control);

    expect(sendRequest).toHaveBeenCalledWith("textDocument/hover", expect.any(Object), {
      operationId: control.operationId,
      signal: controller.signal,
      deadline: control.deadline,
    });
  });

  it("rejects with a deadline error when the deadline already elapsed", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    const sendRequest = vi.fn();
    (client as AnyClient).rpc.sendRequest = sendRequest;

    await expect(
      client.hover("test.ts", { line: 0, character: 0 }, { deadline: Date.now() - 1 }),
    ).rejects.toThrow("Code request deadline exceeded");

    expect(sendRequest).not.toHaveBeenCalled();
  });

  it("rethrows the abort when the in-flight request is cancelled", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    const controller = new AbortController();
    const sendRequest = vi.fn(() => {
      controller.abort(new Error("cancelled mid-request"));
      return Promise.reject(controller.signal.reason);
    });
    (client as AnyClient).rpc.sendRequest = sendRequest;

    await expect(
      client.hover("test.ts", { line: 0, character: 0 }, { signal: controller.signal }),
    ).rejects.toThrow("cancelled mid-request");
  });

  it("rethrows the deadline error instead of reporting unavailable", async () => {
    const client = createClient();
    await vi.advanceTimersByTimeAsync(2_000);
    const controller = new AbortController();
    const sendRequest = vi.fn().mockRejectedValue(new CodeRequestDeadlineError());
    (client as AnyClient).rpc.sendRequest = sendRequest;

    await expect(
      client.hover(
        "test.ts",
        { line: 0, character: 0 },
        { signal: controller.signal, deadline: Date.now() + 60_000 },
      ),
    ).rejects.toThrow("Code request deadline exceeded");
  });

  it("rejects promptly when the caller aborts during the readiness wait", async () => {
    const client = createClient();
    const controller = new AbortController();
    const ready = client.getReady({ signal: controller.signal });

    controller.abort(new Error("cancelled during readiness"));

    await expect(ready).rejects.toThrow("cancelled during readiness");
  });

  it("rejects immediately when the caller is already aborted", async () => {
    const client = createClient();
    const controller = new AbortController();
    controller.abort(new Error("cancelled before readiness"));

    await expect(client.getReady({ signal: controller.signal })).rejects.toThrow(
      "cancelled before readiness",
    );
  });

  // ── Test 18: query() preserves sendRequest errors ──────────────────
  it("returns unavailable when rpc.sendRequest throws", async () => {
    const client = createClient();

    // Let the no-progress timer fire so the client becomes ready
    await vi.advanceTimersByTimeAsync(2_000);
    expect(client.ready).toBe(true);

    // Make the RPC sendRequest throw
    (client as AnyClient).rpc.sendRequest = vi
      .fn()
      .mockRejectedValue(new Error("RPC connection lost"));

    const result = await client.hover("test.ts", { line: 0, character: 0 });
    expect(result).toMatchObject({
      kind: "unavailable",
      reason: expect.stringContaining("RPC connection lost"),
    });
  });
});
