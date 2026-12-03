# CLAUDE.md

`@mrclrchtr/supi-ask-user` provides the redesigned `ask_user` tool: a small decision-form workflow for agent-user handoff.

## Design rules

- Treat `ask_user` as a **decision form**, not a survey engine.
- Keep the public contract aligned across `src/schema.ts`, `README.md`, and `src/tool/ask_user/guidance.ts`.
- The controller in `src/session/controller.ts` is the source of truth for selections, text values, form/question/option comments, unanswered state, navigation, and derived outcome.
- UI renderers are adapters — they should not invent extra answer semantics.
- The result states facts only: each response carries `answered`, and the model-visible summary shows `(unanswered)`. Do not derive user intent (such as "needs discussion") from a missing answer; users state intent in comments.
- Internal cancel/abort interaction results are NOT persisted as user responses — they are control-flow signals that abort the turn.

## Removed features (hard cut)

- `allowPartialSubmit`, `required`, `initial`, `allowOther` — no longer supported. All questions are expected.
- Action rows (`Other…`, `Discuss instead…`, `Submit partial answers`, `Skip question`) — removed.
- `answersById`, `missingQuestionIds` — replaced by ordered `responses` array.
- `status: "partial" | "discuss" | "cancelled" | "aborted"` — replaced by per-response `answered` plus `AskUserInteractionResult` for cancel/abort.
- `outcome: "submitted" | "needs_discussion"` and `AskUserOutcomeKind` — removed. Stored results that still carry `outcome` must keep rendering.

## API boundary

Reusable callers use `openAskUserForm()` from `@mrclrchtr/supi-ask-user/api`, not the registered tool. Keep model-visible result assembly separate from human-only transcript rendering.

## Non-obvious behavior

- Requires pi interactive (TUI) mode — no degraded fallback.
- Only one Ask User form may be active at a time; the shared API lock covers the tool and reusable callers.
- `openAskUserForm()` owns the shared renderer, editor integration, and form cleanup. It uses Pi's editor area by default; callers can request `overlay: true`. It returns answers or cancellation. It does not persist results or abort the main agent.
- The registered tool adapter owns transcript persistence, labels, and main-agent cancellation.
- Tool execution is registered as sequential so sibling tool calls do not run concurrently with a live form.
- Cancellation/abort stops the current agent turn (UI returns `AskUserInteractionResult`, then `ctx.abort()`, then tool execution throws to mark the result failed).
- Final question always moves to **review**, never submits directly. Submit row is focused by default so a single `Enter` submits.
- When a question is opened from review, saving/advancing returns to review instead of walking through later questions.
- `Enter` on single-select selects the focused option **and advances**; on multi-select it accepts current selections and advances (no toggling).
- Text questions reserve printable input for the editor; use `Alt+C` for question comments and `Alt+U` for unanswered. On choice questions, plain `c` and `u` work.
- Option comments are **preserved on deselection** — only removed when explicitly cleared. Only touched options (selected and/or commented) appear in responses.
- In comment editors, `Esc` discards unsaved edits and returns to form/review **without cancelling the interaction**.
- A registered custom editor is instantiated once per form and reused for text answers and every comment surface. Invalid or throwing factories warn and fall back to the default editor.
- Embedded `CustomEditor` instances receive `Esc` first for modal transitions; delegated interrupts return to Ask User's cancel/discard behavior. Main-prompt action handlers are not reproduced inside the form, except `app.clipboard.pasteImage` (Ctrl+V): Pi wires it only to its main editor, so the form reads the clipboard itself via `src/ui/clipboard-paste.ts`.
- `recommendation` on single-select defaults to first option; on multi-select defaults to none.
- Completed forms are labeled `decision` in the session tree for visibility and filtering (`labeled-only` filter mode in `/tree`). The custom `ask_user` entry stores title/question-count metadata; full answers and outcome are retained in tool-result `details`. In chat history, results can be expanded read-only with `Ctrl+O` — this does not reopen the live form.
- Model-visible result summaries are truncated to Pi's default 2,000-line / 50KB tool-output limits with a clear truncation notice.
