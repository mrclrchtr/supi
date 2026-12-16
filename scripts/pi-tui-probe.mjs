#!/usr/bin/env node
/**
 * Drive the workspace Pi in an isolated fullscreen tmux session (macOS/Linux).
 * Run with --help for examples. The probe limits configuration, not permissions:
 * use trusted extensions, fixtures and commands. No credentials are inherited.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";

const { values, positionals: steps } = parseArgs({
  allowPositionals: true,
  options: {
    extension: { type: "string", short: "e", multiple: true },
    fixture: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});
if (values.help || !steps.length) {
  console.log(`Usage: node scripts/pi-tui-probe.mjs [-e extension.ts]... [--fixture session.jsonl] steps...
  expect:text   wait up to 10 seconds for literal text in the current screen
  text:value    type literal text; key:name sends a tmux key (Enter, Escape, Tab, ...)
  click:x,y     left click at one-based screen coordinates (120 columns, 40 rows)
  screen        print the current rows, not terminal escape sequences or scrollback

Example (from the repo root, requires tmux):
  node scripts/pi-tui-probe.mjs -e packages/supi-extras/src/extension.ts \\
    --fixture scripts/pi-tui-probe-fixture.jsonl expect:hello click:119,7 expect:copy key:Escape \\
    text:/supi-capabilities key:Enter 'expect:Session Capabilities' key:Escape

Pi runs in a disposable project without your settings or login. The fixture is copied.
Use trusted inputs only. Pi commands can run processes and access files or the network.`);
  process.exit(values.help ? 0 : 2);
}

// Keep the socket short enough for macOS even with a long TMPDIR.
const home = mkdtempSync("/tmp/supi-tui-");
const cwd = join(home, "project");
const agent = join(home, ".pi/agent");
function tmux(...args) {
  return execFileSync("tmux", ["-S", join(home, "socket"), "-f", "/dev/null", ...args], {
    cwd,
    encoding: "utf8",
    timeout: 5000,
    stdio: "pipe",
    env: {
      HOME: home,
      TMPDIR: home,
      PATH: process.env.PATH,
      SHELL: "/bin/sh",
      LANG: "en_US.UTF-8",
      PI_CODING_AGENT_DIR: agent,
    },
  });
}

function click(arg) {
  const [x, y] = arg.split(",").map(Number);
  if (x < 1 || x > 120 || y < 1 || y > 40) throw new Error(`Outside screen: ${arg}`);
  tmux("send-keys", "-l", `\x1b[<0;${x};${y}M\x1b[<0;${x};${y}m`);
}

const interrupt = new AbortController();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => interrupt.abort());
}
const pause = () => sleep(100, undefined, { signal: interrupt.signal });

async function runStep(step) {
  const [action] = step.split(":");
  const arg = step.slice(action.length + 1);
  if (step === "screen") {
    console.log(tmux("capture-pane", "-p").trimEnd());
  } else if (action === "expect" && arg) {
    const deadline = Date.now() + 10000;
    while (!tmux("capture-pane", "-p").includes(arg)) {
      if (Date.now() >= deadline) throw new Error(`Text not found: ${arg}`);
      await pause();
    }
    console.log(`Found: ${arg}`);
  } else if (action === "text" && arg) {
    tmux("send-keys", "-l", "--", arg);
  } else if (action === "key" && arg) {
    tmux("send-keys", "--", arg);
  } else if (action === "click" && /^\d+,\d+$/.test(arg)) {
    click(arg);
  } else throw new Error(`Invalid step: ${step}`);
  await pause();
}

// Let Pi finish session_shutdown before removing HOME. A forced tmux exit alone
// can leave a late stash write that recreates the temporary directory.
async function stop() {
  const pid = Number(tmux("display-message", "-p", "#{pane_pid}").trim());
  tmux("kill-server");
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") return;
      throw error;
    }
    await sleep(100);
  }
  throw new Error("Pi did not exit after terminal shutdown");
}

let started = false;
try {
  mkdirSync(cwd);
  mkdirSync(agent, { recursive: true });
  writeFileSync(
    join(agent, "settings.json"),
    JSON.stringify({ quietStartup: true, tuiMode: "fullscreen", terminal: { images: "kitty" } }),
  );
  const cli = resolve(
    import.meta.dirname,
    "../node_modules/@earendil-works/pi-coding-agent/dist/cli.js",
  );
  const args = [cli, "--offline", "-na", "-ne", "-nc", "-ns", "-np", "--no-mcp"];
  for (const path of values.extension ?? []) args.push("-e", resolve(path));
  if (values.fixture) {
    const [first, ...rest] = readFileSync(values.fixture, "utf8").split("\n");
    const header = JSON.parse(first);
    if (header.type !== "session") throw new Error("Expected a Pi session header");
    const file = join(home, "probe.jsonl");
    writeFileSync(file, [JSON.stringify({ ...header, cwd }), ...rest].join("\n"));
    args.push("--session", file);
  } else args.push("--no-session");
  tmux("new-session", "-d", "-x", "120", "-y", "40", "--", process.execPath, ...args);
  started = true;
  tmux("set-option", "-w", "remain-on-exit", "on");
  const deadline = Date.now() + 10000;
  while (tmux("display-message", "-p", "#{alternate_on}").trim() !== "1") {
    if (Date.now() >= deadline) throw new Error("Pi did not enter fullscreen mode");
    await pause();
  }
  for (const step of steps) await runStep(step);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  try {
    if (started) await stop();
    rmSync(home, { recursive: true, force: true });
  } catch (error) {
    console.error(`${error.message}; check retained probe directory: ${home}`);
    process.exitCode = 1;
  }
}
