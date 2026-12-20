/** Row-local key shared across independently bundled copies of SuPi Core. */
export const RUNNING_PREVIEW = Symbol.for("@mrclrchtr/supi-core/running-preview");

/** Optional Pi renderer state for a single simulated call before output. */
export interface RunningPreviewState {
  [RUNNING_PREVIEW]?: {
    elapsedMs: number;
    /** Set only by a renderer that used the requested time for this frame. */
    applied: boolean;
  };
}
