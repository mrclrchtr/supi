import { mkdirSync, writeFileSync } from "node:fs";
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
import { createPiSessionBoundary } from "../../src/session-boundary.ts";
import { git } from "./git.ts";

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
  /** Persist the parent session to disk so the local report can read pilot records. */
  readonly persistentParent?: boolean;
}

/** A background harness around the real Review extension and a real Git repository. */
export function reviewHarness(
  sdk: ControlledSdk,
  review: Record<string, unknown> = {},
  extras: ReviewHarnessExtras = {},
): Promise<BackgroundHarness> {
  return backgroundHarness({
    sdk,
    extension: (pi) => {
      let active: Pick<ExtensionContext, "sessionManager"> | undefined;
      pi.on("session_start", (_event, ctx) => {
        active = ctx;
      });
      pi.on("session_shutdown", () => {
        active = undefined;
      });
      const pilot = extras.pilot;
      const session = createPiSessionBoundary(
        {
          appendEntry: (customType, data) => {
            if (!active) throw new Error("The session is unavailable.");
            (active.sessionManager as SessionManager).appendCustomEntry(customType, data);
          },
        },
        () => active,
      );
      reviewExtension(
        pi,
        pilot
          ? {
              pilot: () => ({
                session,
                ...(pilot.now ? { now: pilot.now } : {}),
              }),
            }
          : undefined,
      );
      for (const extension of extras.extensions ?? []) extension(pi);
    },
    childPrompt: (id) => `Review ${id} carefully.`,
    ...(extras.persistentParent ? { persistentParent: true } : {}),
    projectTrusted: true,
    prepare: ({ directory }) => prepareRepository(directory, review, extras.config),
  });
}

/** The SDK inputs of one controlled Reviewer Session. */
export function reviewerInputs(sdk: ControlledSdk, current: BackgroundHarness, id: string) {
  const child = current.child(id);
  const call = sdk.createAgentSession.mock.calls.find(
    ([inputs]) => inputs.sessionManager === child.session.sessionManager,
  );
  if (!call) throw new Error(`Missing SDK inputs for ${id}.`);
  return { child, inputs: call[0] as { cwd: string; customTools: ToolDefinition[] } };
}

/** Submit a structured review through the child's real submit tool, then end its prompt. */
export async function submitReview(
  sdk: ControlledSdk,
  current: BackgroundHarness,
  id: string,
  findings: unknown[] = [],
) {
  const { child, inputs } = reviewerInputs(sdk, current, id);
  const submit = inputs.customTools.find((tool) => tool.name === "submit_review");
  if (!submit) throw new Error("Missing submit_review.");
  await submit.execute(
    "submit",
    { summary: `Reviewed ${id}.`, findings, criteriaCoverage: { status: "complete" } } as never,
    undefined,
    undefined,
    undefined as never,
  );
  child.finish(`Submitted ${id}.`);
}

/**
 * Wait for `count` streaming Reviewer Sessions. Rejections of a foreground Review call fail this
 * wait with the original error (including its cause chain) instead of surfacing later as an
 * unhandled rejection.
 */
export async function waitForReviewers(
  current: BackgroundHarness,
  count: number,
  foreground?: Promise<unknown>,
) {
  const reviewers = vi.waitFor(() =>
    expect(current.children.filter((child) => child.session.isStreaming)).toHaveLength(count),
  );
  if (!foreground) return reviewers;
  await Promise.race([
    reviewers,
    foreground.then(() => {
      throw new Error("Review completed before its Reviewer Sessions started.");
    }),
  ]);
}

export const text = (result: { content: { type: string; text?: string }[] }) =>
  result.content.map((part) => part.text ?? "").join("\n");
