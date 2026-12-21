import { type ExtensionFactory, truncateTail } from "@earendil-works/pi-coding-agent";
import { createOfflineSession } from "@mrclrchtr/supi-test-utils/session";
import { Type } from "typebox";
import { expect, it, onTestFinished, vi } from "vitest";
import processes from "../../src/extension.ts";

async function open(factory: ExtensionFactory = processes) {
  const errors: unknown[] = [];
  const offline = await createOfflineSession({
    settings: { compaction: { enabled: false, keepRecentTokens: 1 } },
    bindings: {
      mode: "rpc",
      onError: (error) => {
        errors.push(error);
      },
    },
    extensionFactories: [factory],
  });
  onTestFinished(() => offline.dispose());
  const notices = () =>
    offline.session.sessionManager
      .getBranch()
      .flatMap((entry) => (entry.type === "custom_message" ? [entry.content] : []));
  return { ...offline, notices, errors };
}

it("rejects a bad notifyOn sibling before calling Bash", async () => {
  const commands: unknown[] = [];
  const { callTool } = await open((pi) => {
    pi.on("tool_call", (event) => {
      if (event.toolName === "bash") commands.push(event.input);
    });
    return processes(pi);
  });
  const invalid: Record<string, string | number>[] = [
    {},
    { text: "" },
    { text: "ok", regex: "ok" },
    { regex: "(?=ready)" },
    { regex: "[" },
    { text: "x".repeat(513) },
    { text: "ready", repeat: 42 },
    { text: "ready", repeat: "true" },
  ];
  for (const rule of invalid) {
    const result = await callTool("process_start", {
      command: "true",
      notifyOn: [{ text: "ok" }, rule],
    });
    expect(result.isError).toBe(true);
    const field = "repeat" in rule ? "/notifyOn/1/repeat" : "notifyOn";
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining(field) });
  }
  expect(commands).toEqual([]);
  const valid = await callTool("process_start", {
    command: "true",
    notifyOn: [{ regex: "ready [0-9]+" }],
  });
  expect(valid.isError).toBe(false);
  expect(commands).toHaveLength(1);
});

async function watching() {
  const streams = new Map<string, { update(text: string): void; finish(): void }>();
  const offline = await open((pi) => {
    pi.registerTool({
      name: "bash",
      label: "Bash",
      description: "Controlled live snapshots",
      parameters: Type.Object({ command: Type.String(), timeout: Type.Optional(Type.Number()) }),
      outputSchema: Type.Object({ output: Type.String(), exit_code: Type.Number() }),
      async execute(_id, { command }, signal, onUpdate) {
        await new Promise<void>((finish) => {
          signal?.addEventListener("abort", () => finish(), { once: true });
          streams.set(command, {
            update(text) {
              const truncation = truncateTail(text);
              onUpdate?.({
                content: [{ type: "text", text: truncation.content }],
                details: truncation.truncated ? { truncation } : undefined,
              });
            },
            finish,
          });
        });
        return {
          content: [{ type: "text", text: "private" }],
          structuredContent: { output: "private", exit_code: 3 },
          details: undefined,
        };
      },
    });
    pi.on("tool_result", (event) => {
      if (event.toolName === "bash")
        return {
          content: [{ type: "text", text: "filtered" }],
          structuredContent: { output: "filtered", exit_code: 3 },
        };
    });
    return processes(pi);
  });
  async function start(command: string, timeout?: number) {
    const launch = await offline.callTool("process_start", {
      command,
      ...(timeout && { timeout }),
      notifyOn: [{ text: "private." }, { regex: "private[.] [0-9]+$", repeat: true }],
    });
    const block = launch.content[0];
    const stream = streams.get(command);
    if (!stream || block.type !== "text" || launch.isError) throw Error("Missing stream");
    return { ...stream, processId: block.text.split(" ")[0] };
  }
  return { ...offline, start };
}

it("enforces fractional deadlines even when a compatible Bash ignores timeout and returns an exit on abort", async () => {
  const { start, notices, callTool, session } = await watching();
  const { processId, finish } = await start("indefinite", 0.05);
  try {
    await vi.waitFor(() =>
      expect(notices()).toEqual([expect.stringContaining(`${processId} timed_out`)]),
    );
    await session.waitForIdle();
    const result = await callTool("process_result", { processId });
    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({
      text: expect.stringMatching(/timed_out.*0\.05.*filtered/s),
    });
  } finally {
    finish();
  }
});

it("keeps the final blank line in clipped live ranges and match references", async () => {
  const { start, notices, session, callTool } = await watching();
  const { update, finish, processId } = await start("clipped");
  update(`${"row\n".repeat(1999)}private. 5\n\n`);
  await vi.waitFor(() => expect(notices()[0]).toContain("line 2000"));
  await session.waitForIdle();
  const page = await callTool("process_result", { processId, lines: { from: 2000, to: 2001 } });
  expect(page.content[0]).toMatchObject({ text: expect.stringMatching(/\nprivate\. 5\n$/) });
  finish();
});

it("reports live matches before Bash filters settlement and folds new matching lines into completion", async () => {
  const { start, notices, session, callTool } = await watching();
  const { update, finish, processId } = await start("watch");
  const line = "private. 5";
  update("privateX 5\nPRIVATE. 5\npriv");
  update(`privateX 5\nPRIVATE. 5\n${line}`);
  await vi.waitFor(() => expect(notices()).toHaveLength(1));
  await session.waitForIdle();
  expect(notices()[0]).toContain(processId);
  expect(notices()[0]).toContain("rule 1: 1 (line 3)");
  expect(notices()[0]).toContain("rule 2: 1 (line 3)");
  const next = `privateX 5\nPRIVATE. 5\n${line}\n${line}\n`;
  update(next);
  update(next);
  update(next + line);
  finish();
  await vi.waitFor(() => expect(notices()).toHaveLength(2));
  await session.waitForIdle();
  expect(notices()[1]).toContain("failed exit_code=3");
  expect(notices()[1]).toContain("rule 2: 2 (first line 4, last line 5)");
  expect(notices()[1]).not.toContain("rule 1");
  const messages = session.sessionManager.getBranch().filter((e) => e.type === "custom_message");
  expect(JSON.stringify(messages)).not.toContain("private");
  const result = await callTool("process_result", { processId });
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining("filtered") });
});

it("groups repeats for 15 seconds per process and drops pending hints on stop or branch loss", async () => {
  const { start, notices, session, callTool } = await watching();
  const before = session.sessionManager.appendCustomEntry("before", {});
  const first = await start("first");
  const second = await start("second");
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    const advance = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await session.waitForIdle();
    };
    const line = "private. 5\n";
    first.update(line);
    await advance(0);
    expect(notices()).toHaveLength(1);
    first.update(line.repeat(2));
    second.update(line);
    await advance(0);
    expect(notices()).toHaveLength(2);
    expect(notices()[1]).toContain(second.processId);
    first.update(line.repeat(3));
    await advance(14_999);
    expect(notices()).toHaveLength(2);
    await advance(1);
    expect(notices()[2]).toContain("rule 2: 2 (first line 2, last line 3)");
    await advance(15_000);
    expect(notices()).toHaveLength(3);
    first.update(line.repeat(4));
    await callTool("process_stop", { processId: first.processId });
    expect(notices()).toHaveLength(3);
    second.update(line.repeat(2));
    const original = session.sessionManager.getLeafId();
    if (!original) throw Error("Missing branch");
    await session.navigateTree(before);
    await session.navigateTree(original);
    await advance(15_000);
    expect(notices()).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});

it("steers once after the outer launch even when an instant command finishes inside a failed script", async () => {
  const { runScript, notices, session } = await open();
  const launch = await runScript(`
    const {processId} = await tools.process_start({command: "printf hidden; exit 7"});
    await tools.process_result({processId, wait:true});
    throw Error("script failed");
  `);
  expect(launch.isError).toBe(true);
  expect(notices()).toEqual([expect.stringMatching(/failed.*7.*process_result/)]);
  expect(notices()[0]).not.toContain("hidden");
  const branch = session.sessionManager.getBranch();
  const result = branch.findIndex(
    (e) =>
      e.type === "message" &&
      e.message.role === "toolResult" &&
      e.message.toolCallId === launch.toolCallId,
  );
  expect(result).toBeGreaterThan(-1);
  expect(branch.findIndex((e) => e.type === "custom_message")).toBeGreaterThan(result);
});

it("suppresses delivery after concurrent and repeated terminal reads including a failed command", async () => {
  const { runScript, notices } = await open();
  const result = await runScript(`
    const {processId} = await tools.process_start({command:"exit 2"});
    const read = () => tools.process_result({processId, wait:true});
    return [...await Promise.all([read(),read()]), await read()].map(r=>r.exit_code);
  `);
  expect(result.isError).toBe(false);
  expect(result.content.at(-1)).toMatchObject({ text: expect.stringMatching(/2\D+2\D+2/) });
  expect(notices()).toEqual([]);
});

async function gated(
  command = "printf private",
  replace: boolean | "prefix" = false,
  timeout = 5,
  cancelTree = false,
) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let finished!: () => void;
  const bashEnded = new Promise<void>((resolve) => {
    finished = resolve;
  });
  async function finishDuringSummary() {
    release();
    await bashEnded;
    // Allow the nested Bash promise to settle while Pi is still summarizing.
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  let wakes = 0;
  const offline = await open((pi) => {
    pi.on("tool_call", async (event) => {
      if (event.toolName === "bash" && event.parentToolCallId) await gate;
    });
    pi.on("session_shutdown", release);
    pi.on("tool_execution_end", (event) => {
      if (event.toolName === "bash") finished();
    });
    pi.on("session_before_compact", async ({ preparation }) => {
      await finishDuringSummary();
      const { firstKeptEntryId, tokensBefore } = preparation;
      return { compaction: { summary: "Earlier work", firstKeptEntryId, tokensBefore } };
    });
    pi.on("session_before_tree", async ({ preparation }) => {
      if (!preparation.userWantsSummary) return;
      await finishDuringSummary();
      if (cancelTree) return { cancel: true };
      return { summary: { summary: "Side branch" } };
    });
    pi.on("tool_execution_update", (event) => {
      if (event.toolName === "process_result") release();
    });
    pi.on("tool_result", (event) => {
      if (replace === "prefix" && event.toolName === "process_result")
        return {
          content: [{ type: "text", text: "hooked" }, ...event.content],
          structuredContent: event.structuredContent,
        };
      if (replace && event.toolName === "process_result")
        return {
          isError: true,
          content: [{ type: "text", text: "collection denied" }],
          structuredContent: event.structuredContent,
        };
    });
    pi.on("before_agent_start", (event) => {
      if (event.messageType === "custom") wakes++;
    });
    return processes(pi);
  });
  onTestFinished(release);
  const before = offline.session.sessionManager.appendCustomEntry("before", {});
  const launch = await offline.callTool("process_start", { command, timeout });
  const block = launch.content[0];
  if (block?.type !== "text" || launch.isError) throw Error("Missing launch");
  const processId = block.text.split(" ")[0];
  return { ...offline, before, release, processId, wakes: () => wakes };
}

it("wakes an idle session once despite a running read and list, without sending log text", async () => {
  const { callTool, processId, release, notices, wakes, session } = await gated();
  await callTool("process_result", { processId });
  await callTool("process_list", {});
  expect(notices()).toEqual([]);
  release();
  await vi.waitFor(() => expect(wakes()).toBe(1));
  await session.waitForIdle();
  expect(notices()).toEqual([expect.stringContaining(`${processId} succeeded`)]);
  expect(notices()[0]).not.toContain("private");
  await callTool("process_result", { processId });
  expect(notices()).toHaveLength(1);
});

it.each(["compact", "tree", "canceled tree"])(
  "wakes after %s if completion occurred during summarization",
  async (operation) => {
    const { session, processId, notices, wakes, callTool, errors } = await gated(
      undefined,
      false,
      5,
      operation === "canceled tree",
    );
    if (operation === "compact") {
      await callTool("process_list", {});
      await session.compact();
    } else {
      const target = session.sessionManager.getLeafId();
      if (!target) throw Error("Missing launch branch");
      await callTool("process_list", {});
      await session.navigateTree(target, { summarize: true });
    }
    await vi.waitFor(() => expect(wakes()).toBe(1));
    await session.waitForIdle();
    expect(errors).toEqual([]);
    expect(notices()).toEqual([expect.stringContaining(`${processId} succeeded`)]);
  },
);

it("does not steer for a deliberate stop even if the script fails afterwards", async () => {
  const { runScript, notices } = await open();
  const result = await runScript(`
    const {processId} = await tools.process_start({command:"sleep 10"});
    await tools.process_stop({processId});
    const result = await tools.process_result({processId,wait:true});
    throw Error(result.status);
  `);
  expect(result.content.at(-1)).toMatchObject({ text: expect.stringContaining("canceled") });
  expect(notices()).toEqual([]);
});

it("isolates a failed send from sibling delivery and repeat collection", async () => {
  const { runScript, notices, errors } = await open((pi) => {
    vi.spyOn(pi, "sendMessage").mockImplementationOnce(() => {
      throw Error("delivery unavailable");
    });
    return processes(pi);
  });
  const result = await runScript(`
    for (const command of ["true","sleep 2"]) {
      const {processId} = await tools.process_start({command,timeout:command==="true"?5:0.1});
      await tools.process_result({processId,wait:true});
    }
    throw Error("not collected");
  `);
  expect(result.isError).toBe(true);
  expect(errors).toEqual([]);
  expect(notices()).toEqual([expect.stringContaining("timed_out")]);
  const repeat = await runScript(`
    const {processId} = (await tools.process_list({})).processes[1];
    return (await tools.process_result({processId})).status;
  `);
  expect(repeat.content.at(-1)).toMatchObject({ text: expect.stringContaining("succeeded") });
  expect(notices()).toHaveLength(1);
});

it("drops a completion racing parent abort, then allows a fresh launch on user input", async () => {
  let ready!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { runScript, notices, session, callTool } = await open((pi) => {
    pi.on("tool_result", async (event) => {
      if (event.toolName === "codemode") {
        ready();
        await gate;
      }
    });
    return processes(pi);
  });
  const script = `
    const {processId} = await tools.process_start({command:"true"});
    await tools.process_result({processId,wait:true});
    throw Error("not collected");
  `;
  const running = runScript(script).catch(() => undefined);
  await blocked;
  const abort = session.abort();
  release();
  await Promise.all([abort, running]);
  expect(notices()).toEqual([]);
  await callTool("process_list", {});
  expect(notices()).toEqual([]);
  await runScript(script);
  expect(notices()).toEqual([expect.stringContaining("succeeded")]);
});

it("suppresses a direct failed exit collected by a wait", async () => {
  const { callTool, processId, notices } = await gated("exit 3", "prefix");
  const failed = await callTool("process_result", { processId, wait: true });
  expect(failed.isError).toBe(true);
  expect(failed.content.at(-1)).toMatchObject({ text: expect.stringContaining("exit_code=3") });
  expect(notices()).toEqual([]);
});

it.each([
  ["true", "succeeded", 5],
  ["exit 3", "failed", 5],
  ["sleep 2", "timed_out", 0.1],
] as const)(
  "still notifies when a hook rejects collection of %s",
  async (command, status, timeout) => {
    const { callTool, processId, notices } = await gated(command, true, timeout);
    const denied = await callTool("process_result", { processId, wait: true });
    expect(denied.isError).toBe(true);
    expect(denied.content[0]).toMatchObject({ text: "collection denied" });
    expect(notices()).toEqual([expect.stringContaining(`${processId} ${status}`)]);
  },
);

it("does not feed stale collection instructions to the replacement session after reload", async () => {
  const { runScript, session, callTool, notices } = await open();
  await runScript(`
    const {processId} = await tools.process_start({command:"true"});
    await tools.process_result({processId,wait:true});
    throw Error("not collected");
  `);
  expect(notices()).toHaveLength(1);
  const request = async () => {
    let context = "";
    await callTool(
      "process_list",
      {},
      {
        onRequest: (value) => {
          context = JSON.stringify(value);
        },
      },
    );
    expect(context).not.toBe("");
    return context;
  };
  const notice = notices()[0];
  if (typeof notice !== "string") throw Error("Missing completion");
  const encoded = JSON.stringify(notice).slice(1, -1);
  expect(await request()).toContain(encoded);
  await session.reload();
  expect(await request()).not.toContain(encoded);
});

it("does not wake the replacement when blocked Bash startup is released by shutdown", async () => {
  const { session, callTool, processId, notices, wakes } = await gated();
  await session.reload();
  const result = await callTool("process_result", { processId });
  expect(result.isError).toBe(true);
  expect(result.content[0]).toMatchObject({ text: "Unknown process" });
  expect(notices()).toEqual([]);
  expect(wakes()).toBe(0);
});

it("does not revive an abandoned launch notice when returning to its branch", async () => {
  const { session, before, release, callTool, processId, notices, wakes } = await gated();
  const original = session.sessionManager.getLeafId();
  if (!original) throw Error("Missing launch branch");
  await session.navigateTree(before);
  release();
  await callTool("process_list", {});
  expect(notices()).toEqual([]);
  await session.navigateTree(original);
  const list = await callTool("process_list", {});
  expect(list.content[0]).toMatchObject({ text: expect.stringContaining(processId) });
  expect(notices()).toEqual([]);
  expect(wakes()).toBe(0);
});
