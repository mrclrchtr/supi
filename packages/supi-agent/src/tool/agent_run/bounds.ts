// ── Delegation Task input bounds ──────────────────────────────────

/** Maximum tasks in one Delegation Batch. */
export const MAX_TASKS = 4;
/** Maximum length of a task identifier. */
export const MAX_TASK_ID_LENGTH = 64;
/** Maximum instructions text length per task. */
export const MAX_INSTRUCTIONS_CHARS = 16_000;
/** Maximum shared context text length. */
export const MAX_SHARED_CONTEXT_CHARS = 16_000;

// ── Output lane bounds ───────────────────────────────────────────

import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "@earendil-works/pi-coding-agent";

/** Per-task UTF-8 bytes of final text visible to the parent model, notice included. */
export const MODEL_LANE_MAX_BYTES = 16_000;
/** Per-task characters visible to humans (expanded details). */
export const HUMAN_LANE_MAX_CHARS = 51_200; // 50 KB
/** Joined parent-visible result bytes — Pi's standard output default (50 KB). */
export const AGGREGATE_MAX_BYTES = DEFAULT_MAX_BYTES;
/** Joined parent-visible result lines — Pi's standard output default. */
export const AGGREGATE_MAX_LINES = DEFAULT_MAX_LINES;

// ── Conversation View bounds ─────────────────────────────────────

/** Maximum visible conversation entries per Agent Run. */
export const MAX_CONVERSATION_ENTRIES = 100;
/** Maximum visible text bytes (characters) per Agent Run conversation view. */
export const MAX_CONVERSATION_TEXT_CHARS = 51_200;
/** Maximum characters in a redacted bash first-line preview. */
export const MAX_BASH_PREVIEW_CHARS = 120;
