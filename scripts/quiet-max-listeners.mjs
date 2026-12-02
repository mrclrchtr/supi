// Every SuPi package with settings listens on `supi:settings:collect` on Pi's shared extension
// event bus, which exceeds Node's default of 10 listeners per event. Pi's CLI disables process
// warnings (dist/cli/setup.js), so sessions never show it. SDK scripts and tests that load many
// SuPi extensions drop only this warning, so other warnings stay visible.

const PATCHED = Symbol.for("supi/scripts/quiet-max-listeners");

/** Drop `MaxListenersExceededWarning` from this process; repeated calls are harmless. */
export function quietMaxListenersWarnings() {
  if (process.emitWarning[PATCHED]) return;
  const emitWarning = process.emitWarning.bind(process);
  const filtered = (warning, ...rest) => {
    if (warning?.name === "MaxListenersExceededWarning") return;
    emitWarning(warning, ...rest);
  };
  filtered[PATCHED] = true;
  process.emitWarning = filtered;
}
