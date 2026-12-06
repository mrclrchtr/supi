/** Entry time in ms: the ISO entry timestamp, else `fallback` (a message's ms timestamp), else null. */
export function entryTime(entry, fallback) {
  const parsed = typeof entry.timestamp === "string" ? Date.parse(entry.timestamp) : Number.NaN;
  if (Number.isFinite(parsed)) return parsed;
  return Number.isFinite(fallback) ? fallback : null;
}

export function isoTime(ms) {
  return ms === null ? null : new Date(ms).toISOString();
}

/** True without `--since`, otherwise only for known times at or after it. */
export function inWindow(ms, config) {
  return config.since === null || (ms !== null && ms >= config.since);
}
