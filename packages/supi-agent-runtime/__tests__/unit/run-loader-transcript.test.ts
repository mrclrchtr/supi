import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { initTheme } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { makeCtx } from "@mrclrchtr/supi-test-utils";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { AgentRunRegistrySnapshot } from "../../src/session/agent-run-registry-types.ts";
import { withCancellableLoader } from "../../src/ui/run-loader.ts";
import { makeAgentsRun } from "../helpers/agents-viewer-fixtures.ts";

beforeAll(() => initTheme());

function fakeRegistry() {
  const listeners = new Set<(snapshot: AgentRunRegistrySnapshot) => void>();
  let snapshot: AgentRunRegistrySnapshot = { runs: [] };
  return {
    listeners,
    subscribe(listener: (snapshot: AgentRunRegistrySnapshot) => void) {
      listeners.add(listener);
      listener(snapshot);
      return () => listeners.delete(listener);
    },
    publish(next: AgentRunRegistrySnapshot) {
      snapshot = next;
      for (const listener of listeners) listener(snapshot);
    },
  };
}

function snapshotWith(messages: number, runKey = "critic"): AgentRunRegistrySnapshot {
  const { key: _key, ...run } = makeAgentsRun({
    runKey,
    conversation: {
      entries: Array.from({ length: messages }, (_, index) => ({
        kind: "assistant" as const,
        text: `message ${index + 1}`,
      })),
      omittedEntryCount: 0,
      omittedCharacterCount: 0,
      textTruncated: false,
    },
  });
  return { runs: [run] };
}

/** Open a loader with a live transcript and return its component and controls. */
function openLoader(rows: number) {
  const registry = fakeRegistry();
  const tui = { requestRender: vi.fn(), terminal: { rows } };
  const ctx = makeCtx();
  let component: (Component & { dispose(): void }) | undefined;
  ctx.ui.custom = vi.fn(async (...args: unknown[]) => {
    const factory = args[0] as (
      tui: unknown,
      theme: unknown,
      keys: unknown,
      done: (value: unknown) => void,
    ) => Component & { dispose(): void };
    return new Promise((resolve) => {
      component = factory(tui, ctx.ui.theme, {}, resolve);
    });
  });
  let settle: () => void = () => undefined;
  const result = withCancellableLoader(
    ctx as unknown as ExtensionCommandContext,
    "Checking…",
    () => new Promise<void>((resolve) => (settle = resolve)),
    { transcript: { registry, runKey: "critic" }, openAgents: async () => undefined },
  );
  if (!component) throw new Error("Loader was not created");
  return { registry, tui, component, result, settle: () => settle() };
}

const visible = (lines: readonly string[]) => lines.map((line) => line.trim());

describe("withCancellableLoader transcript", () => {
  it("follows the run registered after the loader opened, within two thirds of the terminal", async () => {
    const loader = openLoader(45);
    const before = loader.component.render(80).length;

    loader.registry.publish(snapshotWith(2, "other"));
    expect(loader.component.render(80)).toHaveLength(before);

    loader.registry.publish(snapshotWith(40));
    expect(loader.tui.requestRender).toHaveBeenCalled();
    const lines = visible(loader.component.render(80));
    expect(lines).toHaveLength(before + 30);
    expect(lines).toContain("message 40");
    expect(lines).toContain("message 11");
    expect(lines).not.toContain("message 10");

    loader.component.dispose();
    expect(loader.registry.listeners.size).toBe(0);
    loader.settle();
    await loader.result;
  });

  it("hides the transcript when the terminal leaves no room next to the loader", async () => {
    const loader = openLoader(12);
    const before = loader.component.render(80).length;
    loader.registry.publish(snapshotWith(5));
    expect(loader.component.render(80)).toHaveLength(before);
    expect(visible(loader.component.render(80))).not.toContain("message 5");

    loader.component.dispose();
    loader.settle();
    await loader.result;
  });
});
