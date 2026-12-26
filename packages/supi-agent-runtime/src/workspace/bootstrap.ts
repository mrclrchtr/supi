import { type ChildProcess, execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { onExit } from "signal-exit";

/** Detachment also isolates the shell from terminal Ctrl+C. A fatal signal need not abort Pi tools. */
function guardParentExit(child: ChildProcess) {
  const pid = child.pid;
  if (!pid || process.platform === "win32") return;
  return onExit(() => {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The group may already be gone when the owner exits.
    }
  });
}

/** Only target a process group created by our detached POSIX spawn. */
async function stopBootstrap(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;

  try {
    if (process.platform === "win32") {
      const taskkill = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
      await promisify(execFile)(taskkill, ["/T", "/F", "/PID", String(pid)], { windowsHide: true });
      return;
    }
    process.kill(-pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
    return;
  }

  // Shell close alone does not establish that descendants have exited. Bound the
  // wait because unreaped zombies can keep the group visible in containers.
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      process.kill(-pid, 0);
    } catch {
      return;
    }
    await delay(10);
  }
}

/**
 * Run a Dependency Bootstrap shell command once in `cwd` without retaining its output.
 * Rejects with `Dependency Bootstrap failed.` for an empty command, a non-zero exit, a spawn
 * error, or an abort (after stopping the command tree and awaiting shell close).
 */
export async function runDependencyBootstrap(
  cwd: string,
  command: string,
  signal?: AbortSignal,
): Promise<void> {
  const failure = new Error("Dependency Bootstrap failed.");
  if (!command.trim() || signal?.aborted) throw failure;

  let child: ChildProcess;
  try {
    // Native signal handling kills only the shell and emits an error before close.
    child = spawn(command, {
      cwd,
      detached: process.platform !== "win32",
      shell: true,
      stdio: "ignore",
    });
  } catch {
    // biome-ignore lint/style/useErrorCause: spawn errors can include the private command.
    throw failure;
  }

  const removeExitGuard = guardParentExit(child);
  let stopping: Promise<void> | undefined;
  const abort = () => {
    stopping ??= stopBootstrap(child);
  };
  const closed = new Promise<boolean>((resolve) => {
    let failed = false;
    child.once("error", () => {
      failed = true;
    });
    child.once("close", (code) => resolve(!failed && code === 0));
  });
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const succeeded = await closed;
  removeExitGuard?.();
  signal?.removeEventListener("abort", abort);
  await stopping;
  if (stopping || !succeeded) throw failure;
}
