// Give every test file a private Pi agent directory before subject modules load.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, vi } from "vitest";

// Clear stale stubs from an earlier test file before establishing this file's baseline.
vi.unstubAllEnvs();

const agentDir = mkdtempSync(join(tmpdir(), "supi-vitest-agent-"));
mkdirSync(join(agentDir, "supi"), { recursive: true });
// An existing empty global config keeps the legacy-config advisory from inspecting the host's
// default ~/.pi/agent config, even when TUI-mock tests do not stub an agent directory.
writeFileSync(join(agentDir, "supi", "config.json"), "{}\n", "utf-8");

// Set the environment directly instead of vi.stubEnv so vi.unstubAllEnvs() in tests restores
// this isolated directory instead of the host's agent directory.
process.env.PI_CODING_AGENT_DIR = agentDir;

afterAll(() => {
  rmSync(agentDir, { recursive: true, force: true });
});
