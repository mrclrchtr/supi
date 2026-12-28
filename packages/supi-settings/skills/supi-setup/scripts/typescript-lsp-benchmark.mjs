import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

// Use the JSON-RPC transport already bundled with the installed LSP package.
const [manifest, binary, overrides, query, ...files] = process.argv.slice(2);
if (!["darwin", "linux"].includes(process.platform) || !query || !files.length) {
  throw new Error(
    "Requires macOS or Linux: <supi-lsp/package.json> <native tsc> <candidate JSON> <symbol> <file.ts> ...",
  );
}
const { createMessageConnection } = createRequire(resolve(manifest))("vscode-jsonrpc/node");
const candidate = JSON.parse(overrides);
if (
  !candidate ||
  typeof candidate !== "object" ||
  Array.isArray(candidate) ||
  !Object.keys(candidate).some((key) => candidate[key] !== process.env[key])
)
  throw new Error("Provide a distinct candidate profile");
for (const [key, value] of Object.entries(candidate)) {
  if (
    !["GOGC", "GOMAXPROCS"].includes(key) ||
    typeof value !== "string" ||
    !/^[1-9]\d*$/.test(value) ||
    (key === "GOMAXPROCS" && Number(value) > availableParallelism())
  ) {
    throw new Error("Set only positive GOGC and/or GOMAXPROCS (at most available CPUs) as strings");
  }
}
const documents = files.map((file) => ({
  uri: pathToFileURL(resolve(file)).href,
  languageId: file.endsWith(".tsx") ? "typescriptreact" : "typescript",
  version: 1,
  text: readFileSync(file, "utf8"),
}));

// Normalize response order without printing source, diagnostics or paths.
function identities(items) {
  return items.map((item) => JSON.stringify(item)).sort();
}

// Linux containers may lack ps. Keep CPU in clock ticks for same-host comparisons.
function sample(pid) {
  if (process.platform === "linux") {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const rssKiB = Number(/^VmRSS:\s+(\d+) kB/m.exec(status)?.[1]);
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Discard pid and the parenthesized command (which can contain spaces and ')').
    // The remaining fields start at 3; utime and stime are fields 14 and 15.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const cpuTicks = Number(fields[11]) + Number(fields[12]);
    if (!(rssKiB > 0) || !Number.isFinite(cpuTicks)) throw new Error("Missing process sample");
    return { rssKiB, cpuTicks };
  }
  const [rss, cpuTime] = execFileSync("ps", ["-o", "rss=,time=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 3000,
  })
    .trim()
    .split(/\s+/);
  if (!(Number(rss) > 0) || !cpuTime) throw new Error("Missing process sample");
  return { rssKiB: Number(rss), cpuTime };
}

async function measure(env) {
  const start = performance.now();
  const child = spawn(resolve(binary), ["--lsp", "--stdio"], { env, stdio: "pipe" });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-1024);
  });
  const closed = new Promise((resolve) => child.once("close", resolve));
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  };
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, 60_000);
  process.once("exit", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const rpc = createMessageConnection(child.stdout, child.stdin);
  rpc.onClose(() => rpc.dispose());
  rpc.listen();
  try {
    await once(child, "spawn");
    await rpc.sendRequest("initialize", {
      processId: process.pid,
      rootUri: pathToFileURL(process.cwd()).href,
      capabilities: { textDocument: { diagnostic: {} } },
    });
    await rpc.sendNotification("initialized", {});
    const diagnostics = [];
    for (const doc of documents) {
      await rpc.sendNotification("textDocument/didOpen", { textDocument: doc });
      const report = await rpc.sendRequest("textDocument/diagnostic", {
        textDocument: { uri: doc.uri },
      });
      diagnostics.push(
        identities(report.items.map((d) => [d.range, d.code, d.severity, d.message])),
      );
    }
    const warmMs = Math.round(performance.now() - start);
    const t = performance.now();
    const matches = await rpc.sendRequest("workspace/symbol", { query });
    const symbolMs = Math.round(performance.now() - t);
    if (
      !matches?.some(
        (s) =>
          s.name === query &&
          documents.some((d) => fileURLToPath(d.uri) === fileURLToPath(s.location.uri)),
      )
    )
      throw new Error("Expected symbol not found in sample");
    const symbols = identities(
      matches.map((s) => [s.name, s.kind, s.location.uri, s.location.range]),
    );
    const metrics = { warmMs, symbolMs, ...sample(child.pid) };
    await rpc.sendRequest("shutdown");
    await rpc.sendNotification("exit");
    const code = await closed;
    // TS 7.1.2 can report cancellation after acknowledging shutdown.
    if (code !== 0 && !(code === 1 && stderr.trim() === "context canceled"))
      throw new Error(`LSP failed to shut down: ${code}`);
    return { metrics, symbols, diagnostics };
  } catch (error) {
    if (timedOut)
      throw new Error("LSP benchmark timed out after 60 seconds; try fewer files", {
        cause: error,
      });
    throw error;
  } finally {
    clearTimeout(timer);
    process.off("exit", stop);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    rpc.dispose();
    stop();
    await closed;
  }
}

const baseline = await measure(process.env);
const trial = await measure({ ...process.env, ...candidate });
if (
  !isDeepStrictEqual(baseline.symbols, trial.symbols) ||
  !isDeepStrictEqual(baseline.diagnostics, trial.diagnostics)
)
  throw new Error("Results differ; discard comparison");
process.stdout.write(
  JSON.stringify({
    baseline: baseline.metrics,
    candidate: trial.metrics,
    diagnostics: baseline.diagnostics.flat().length,
    symbols: baseline.symbols.length,
  }).concat("\n"),
);
