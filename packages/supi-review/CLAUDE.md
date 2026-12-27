# supi-review

The Review Engine owns target resolution, canonical packets and hashes, frozen workspaces, structured submissions, usage accounting and verdicts. Keep resource, evidence, audit and completion policy here; shared Agent Run lifecycle mechanics belong in `@mrclrchtr/supi-agent-runtime`.

- Run one to four independent caller-owned tasks concurrently on one exact frozen target. Each selects `change` or `state`. Keep results separate; never aggregate or rerank verdicts.
- Treat inspection-only as a prompt protocol. The Sandboxed Pi Environment is the security boundary. Keep Target Evidence and Git history immutable.
- Resolve settings through `resolveReviewConfig(ctx)`. New project keys require trust by default. Check `REVIEW_TRUST_EXEMPT_KEYS` and disable-only exceptions in `src/config.ts` ([trust policy](../../docs/adr/0028-supi-project-config-trust.md)). Use the containing session's trust decision, never the reviewed target's config.
- Keep investigation isolated. Codemode is opt-in and may send evidence to providers at a cost. Submission Recovery gets only `submit_review` and `decline_review_recovery`, never codemode.
- Keep private evidence out of normal diagnostics. Parent-session checkpoints and opt-in local replays have different retention rules.

## Read before changing

- Reviewer trust, tools, protocol or bootstrap: [Reviewer resources](../../docs/conventions/review-engine.md#reviewer-resources). For headless registration, also read the [Code Intelligence boundary](../supi-code-intelligence/CLAUDE.md#headless-inspection).
- Target selection, patches or cleanup: [workspace materialization](../../docs/conventions/review-engine.md#workspace-materialization).
- Packet instruction selection or Orientation seeding: [ADR 0019](docs/adr/0019-embed-repository-instruction-files-in-reviewer-packets.md) (`src/target/instruction-files.ts`, `instructionFilesForMode`).
- Profiles or authoritative sources: [frozen criteria](docs/adr/0022-resolve-review-profiles-from-the-frozen-target.md) (`src/target/criteria.ts`), [packaged change methods](docs/adr/0023-package-change-review-methods.md) and [GitHub issue sources](docs/adr/0028-freeze-github-issues-per-review.md). For sources named in task instructions, follow [ADR 0019](docs/adr/0019-embed-repository-instruction-files-in-reviewer-packets.md): retrieve missing detail read-only or report incomplete Criteria Coverage.
- Submission Recovery or fallback inspection: [current evidence and turn limits](docs/adr/0024-require-target-evidence-before-submission-recovery.md) override [ADR 0020](docs/adr/0020-recover-structured-submission-in-the-reviewer-session.md). Start only after an accepted packet settles with usable history, never after creation, readiness, preflight, cancellation or timeout failure. Record fallback inspection separately.
- Review result fields or presentation: trace `src/types.ts` through `src/tool/review_run/{structured,format,render}.ts` and the shared output schema in `../supi-agent-runtime/src/tool/agent_result/review-schema.ts`. Check the full report, overview and TUI against the same facts.
- `agent_result` contracts: start at `../supi-agent-runtime/src/background/register.ts`. The first owner that supplies `collection` registers `agent_result` and `agent_cancel` once per Pi runtime. Check both bundled owners (`supi-review` and `supi-agent`) in either load order.
- Background execution or collection: [mode defaults and Completion Notices](docs/adr/0018-run-reviews-in-the-background-by-default.md) and [checkpoint delivery](../../docs/conventions/review-engine.md#checkpoint-delivery).
- Findings, coverage or verdicts: [submission grammar](../../docs/conventions/review-engine.md#submission-grammar). For the containing Agent's response, see [post-review policy](README.md#results).
- Follow-ups, claims or restoration: [checkpoint delivery](../../docs/conventions/review-engine.md#checkpoint-delivery).
- Saved pilot or feedback entries: read them through `src/comparison/`. `readReviewEntry()` interprets an entry, `savedSession()` follows branches, and `members.ts` decides which Reviews belong to a Review Comparison. Do not parse entries or follow parent links elsewhere.
- Debug events, checkpoints or auditing: [private data boundaries](../../docs/conventions/review-engine.md#private-data-boundaries).

## Test seams

For submission schema failures, provider payloads or constrained sampling, see [Tool call diagnostics](../../docs/pi/tool-call-diagnostics.md).

- For live background reviews and checkpoint restoration across restarts, use the [RPC probe](../../scripts/pi-rpc-probe.mjs) with `--session`. See its header for provider extensions and model selection.
- Exercise `runReview` with real temporary Git repositories and `fakeReviewers()` from `__tests__/helpers/fake-reviewers.ts`. Use `testReviewers()` from `__tests__/helpers/reviewers.ts` for production session settings and the real runner. For recovery, model switching or collection start with `__tests__/helpers/background-review.ts` and `__tests__/integration/background-review-collection.test.ts`.
- Test follow-ups through the default registered extension harness (`review-follow-up*.test.ts`, including `integration/review-follow-up-production.test.ts`). Assert reports, reviewer-visible restored context, errors and workspace lifetime, not private helpers or exact prompt wording.
- Exercise `verify` through the registered `review_run` tool in the default extension harness (`verification-progress.test.ts`, `verification-background.test.ts`). Collect background results through `agent_result`. Keep partial outcomes separate from full verdicts.
- For behavior that depends on multiple Review Tasks, run them together through the registered tool. If tasks can advance independently, cover partial success or retry after one task advances.
- Check materialization and cleanup against real Git, including marker recognition by runtime inventory and cleanup. Exercise headless registration and provider-host leases at their boundaries.
