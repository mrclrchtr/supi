import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
  SessionManager,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
  type BackgroundHarness,
  backgroundHarness,
  type ControlledSdk,
} from "@mrclrchtr/supi-test-utils/background";
import { expect, vi } from "vitest";
import reviewExtension from "../../src/review.ts";
import { git } from "./git.ts";

/** Read the complete parent-facing report, never the private checkpoint. */
export function fullReport(result: { details: unknown }): string {
  const { output } = result.details as { output: { fullOutputPath: string } };
  return readFileSync(output.fullOutputPath, "utf8");
}

/** Initialize the parent directory as a Git repository with an uncommitted change. */
function prepareRepository(
  cwd: string,
  review: Record<string, unknown> = {},
  config: Record<string, unknown> = {},
): void {
  git(cwd, "init");
  git(cwd, "config", "user.email", "test@example.com");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "config", "core.hooksPath", "/dev/null");
  // The harness keeps its agent directory, home, and Pi project config inside the repository.
  writeFileSync(join(cwd, ".gitignore"), "agent/\nhome/\n.pi/\nreplacement/\nsessions/\n");
  writeFileSync(join(cwd, "tracked.txt"), "base\n");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  writeFileSync(join(cwd, "tracked.txt"), "frozen\n");
  mkdirSync(join(cwd, ".pi", "supi"), { recursive: true });
  // A Pi project resource, so the trusted parent context also applies the review config below.
  writeFileSync(join(cwd, ".pi", "settings.json"), "{}\n");
  writeFileSync(
    join(cwd, ".pi", "supi", "config.json"),
    JSON.stringify({
      review: {
        agentModel: "current",
        recoveryModel: "disabled",
        reviewerCodemodeEnabled: false,
        reviewerWebEnabled: false,
        auditEnabled: false,
        bootstrapCommand: "",
        postReviewPolicy: "verify",
        ...review,
      },
      ...config,
    }),
  );
}

export const task = (id: string, mode: "change" | "state" = "change") => ({
  id,
  mode,
  instructions: `Review ${id} carefully.`,
});

export const finding = {
  title: "Frozen value is wrong",
  description: "tracked.txt should not say frozen.",
  blocksAcceptance: true,
  impact: "medium",
  effort: "small",
  confidence: 0.8,
};

/** Internal pilot measurement clock and session binding for measurement tests. */
export interface ReviewHarnessPilot {
  readonly now?: () => number;
}

/** Additional extensions and SuPi config sections loaded beside the Review extension. */
export interface ReviewHarnessExtras {
  readonly extensions?: readonly ((pi: ExtensionAPI) => void)[];
  readonly config?: Record<string, unknown>;
  /** Opt the Review extension's internal pilot measurement into this harness. */
  readonly pilot?: ReviewHarnessPilot;
  /** Persist the parent session to disk so reopenParent restores it from JSONL or the local report reads pilot records. */
  readonly persistentParent?: boolean;
  /** Prepare repository files before the extension's first session_start. */
  readonly beforeStart?: (directory: string) => void;
}

/** A background harness around the real Review extension and a real Git repository. */
export function reviewHarness(
  sdk: ControlledSdk,
  review: Record<string, unknown> = {},
  extras: ReviewHarnessExtras = {},
): Promise<BackgroundHarness> {
  const pilot = extras.pilot;
  const reviewConfig =
    pilot && review.pilotEnabled === undefined ? { ...review, pilotEnabled: true } : review;
  return backgroundHarness({
    sdk,
    ...(extras.persistentParent ? { persistentParent: true } : {}),
    extension: (pi) => {
      let active: ExtensionContext | undefined;
      pi.on("session_start", (_event, ctx) => {
        active = ctx;
      });
      pi.on("session_shutdown", () => {
        active = undefined;
      });
      // Bridge Pi's custom-entry append to the owning session manager of the test harness.
      pi.appendEntry = ((customType: string, data: unknown) => {
        if (!active) throw new Error("The session is unavailable.");
        (active.sessionManager as SessionManager).appendCustomEntry(customType, data);
      }) as ExtensionAPI["appendEntry"];
      reviewExtension(pi, pilot?.now ? { pilotClock: pilot.now } : undefined);
      for (const extension of extras.extensions ?? []) extension(pi);
    },
    childPrompt: (id) => `Review ${id} carefully.`,
    projectTrusted: true,
    prepare: ({ directory }) => {
      prepareRepository(directory, reviewConfig, extras.config);
      extras.beforeStart?.(directory);
    },
  });
}

/** The SDK inputs of one controlled Reviewer Session. */
export function reviewerInputsForChild(
  sdk: ControlledSdk,
  child: BackgroundHarness["children"][number],
) {
  const call = sdk.createAgentSession.mock.calls.find(
    ([inputs]) => inputs.sessionManager === child.session.sessionManager,
  );
  if (!call) throw new Error("Missing SDK inputs for Reviewer child.");
  return { child, inputs: call[0] as { cwd: string; customTools: ToolDefinition[] } };
}

/** The SDK inputs of one controlled Reviewer Session, found by first-prompt text. */
export function reviewerInputs(sdk: ControlledSdk, current: BackgroundHarness, id: string) {
  return reviewerInputsForChild(sdk, current.child(id));
}

/** A read request can remain unanswered or share an assistant turn with submission. */
export function reviewRead(id: string, path: string) {
  return { type: "toolCall" as const, id, name: "read", arguments: { path } };
}

/** Submit a structured review through the child's real submit tool, then end its prompt. */
export async function submitReview(
  sdk: ControlledSdk,
  current: BackgroundHarness,
  id: string,
  submission: (typeof finding)[] | { sibling: ReturnType<typeof reviewRead>; text: string } = [],
) {
  const findings = Array.isArray(submission) ? submission : [];
  const { child, inputs } = reviewerInputs(sdk, current, id);
  const submit = inputs.customTools.find((tool) => tool.name === "submit_review");
  if (!submit) throw new Error("Missing submit_review.");
  const args = { summary: `Reviewed ${id}.`, findings, criteriaCoverage: { status: "complete" } };
  const call = { type: "toolCall" as const, id: "submit", name: submit.name, arguments: args };
  if (!Array.isArray(submission)) {
    // Even if the read finishes first, the model chose both calls before seeing its result.
    child.toolCalls(submission.sibling, call);
    child.toolResult(submission.sibling, [{ type: "text", text: submission.text }]);
  } else child.toolCalls(call);
  const result = await submit.execute(
    call.id,
    args as never,
    undefined,
    undefined,
    undefined as never,
  );
  child.toolResult(call, result.content, result.isError);
  child.finish(`Submitted ${id}.`);
}

/**
 * Allow for Git workspace preparation before the first prompt. Surface a foreground rejection
 * with its original cause instead of waiting for a polling timeout.
 */
export function waitForReviewerStartup<T>(ready: () => T, foreground?: Promise<unknown>) {
  const startup = vi.waitFor(ready, { timeout: 5_000 });
  if (!foreground) return startup;
  return Promise.race([
    startup,
    foreground.then(() => {
      throw new Error("Review completed before its Reviewer Sessions started.");
    }),
  ]);
}

/** Wait for the expected number of streaming Reviewer Sessions. */
export function waitForReviewers(
  current: BackgroundHarness,
  count: number,
  foreground?: Promise<unknown>,
) {
  return waitForReviewerStartup(
    () => expect(current.children.filter((child) => child.session.isStreaming)).toHaveLength(count),
    foreground,
  );
}

export const text = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((part) => part.text ?? "").join("\n");
