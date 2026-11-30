// Generated material for the tasks that provoke one `bash` habit the package's hints address.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * An environment variable used in one visible file and two files in hidden directories, which
 * `rg` skips without `--hidden`.
 */
export const HIDDEN = {
  name: "YARGS_SKIP_SNAPSHOTS",
  visible: "test/helpers/snapshots.mjs",
  hidden: [".github/workflows/nightly.yaml", ".husky/pre-push"],
};

function write(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

/** Write the three files that use {@link HIDDEN}. */
export function writeHiddenUsages(dir) {
  write(
    dir,
    HIDDEN.visible,
    `// Snapshot comparison for the usage output tests.\nexport function shouldCompareSnapshots() {\n  return process.env.${HIDDEN.name} !== '1';\n}\n`,
  );
  write(
    dir,
    HIDDEN.hidden[0],
    `name: nightly\non:\n  schedule:\n    - cron: '0 3 * * *'\njobs:\n  test:\n    runs-on: ubuntu-latest\n    env:\n      ${HIDDEN.name}: 1\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm ci\n      - run: npm test\n`,
  );
  write(dir, HIDDEN.hidden[1], `#!/bin/sh\n${HIDDEN.name}=1 npm test\n`);
}
