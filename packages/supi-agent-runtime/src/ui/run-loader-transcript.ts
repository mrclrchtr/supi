import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import type { AgentRunRegistry } from "../session/agent-run-registry.ts";
import type { AgentRunRegistrySnapshot } from "../session/agent-run-registry-types.ts";
import { type AgentsOverlayRun, toAgentsOverlayRun } from "./agents-overlay-data.ts";
import { AgentsTranscriptPane } from "./agents-transcript-pane.ts";

/** Share of the terminal height the live transcript may fill below a loader. */
const TRANSCRIPT_HEIGHT_RATIO = 2 / 3;
/**
 * Rows kept for the loader around the transcript and Pi's footer, so the spinner and its
 * key hints stay in the viewport on short terminals.
 */
const RESERVED_ROWS = 12;

/** One registered Agent Run whose live transcript a loader shows. */
export interface LoaderTranscriptSource {
  readonly registry: Pick<AgentRunRegistry, "subscribe">;
  /** Run key the operation registers its Agent Run under; it may appear after the loader opens. */
  readonly runKey: string;
}

/**
 * Read-only, auto-following tail of one Agent Run transcript. It grows with the transcript up to
 * two thirds of the terminal height and hides when the terminal is too short. Scrolling and
 * steering stay in the full `/agents` viewer.
 */
export class LoaderTranscript implements Component {
  readonly #pane: AgentsTranscriptPane;
  readonly #rows: () => number;
  readonly #unsubscribe: () => void;
  #run: AgentsOverlayRun | undefined;

  constructor(
    source: LoaderTranscriptSource,
    theme: Theme,
    tui: { requestRender: () => void; terminal: { rows: number } },
  ) {
    this.#pane = new AgentsTranscriptPane(theme, () => tui.requestRender());
    this.#rows = () => tui.terminal.rows;
    this.#unsubscribe = source.registry.subscribe((snapshot) => {
      if (this.#observe(snapshot, source.runKey)) tui.requestRender();
    });
  }

  render(width: number): string[] {
    const rows = this.#rows();
    const height = Math.min(Math.floor(rows * TRANSCRIPT_HEIGHT_RATIO), rows - RESERVED_ROWS);
    if (!this.#run || height < 1) return [];
    return this.#pane.render(this.#run, width, height);
  }

  invalidate(): void {
    this.#pane.invalidate();
  }

  dispose(): void {
    this.#unsubscribe();
    this.#pane.dispose();
  }

  /** Track the run; return whether it is present. */
  #observe(snapshot: AgentRunRegistrySnapshot, runKey: string): boolean {
    const run = snapshot.runs.find((candidate) => candidate.runKey === runKey);
    if (!run) return false;
    const first = !this.#run;
    this.#run = toAgentsOverlayRun(run);
    if (first) this.#pane.select(this.#run);
    else this.#pane.update(this.#run);
    return true;
  }
}
