#!/usr/bin/env bash
# Launch the repository-pinned Pi in the isolated demo project with only the
# extensions needed for the extras screenshots and the mock provider. record.sh
# supplies the temporary HOME and a clean environment.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)
DEMO_DIR="${SCREENSHOT_DEMO_DIR:?launch with record.sh}"

cd "$DEMO_DIR"
echo "$$" > "$HOME/pi-$$.pid"
exec node "$ROOT/node_modules/@earendil-works/pi-coding-agent/dist/cli.js" \
  --offline -ne -nc -ns -np --no-mcp -na \
  --model openai-codex/gpt-5.4:high \
  --use-theme system \
  -e "$ROOT/screenshots/tapes/fixtures/extras-demo/sample.ts" \
  -e "$ROOT/packages/supi-extras/src/extension.ts" \
  -e "$ROOT/packages/supi-skills/src/extension.ts" \
  -e "$ROOT/packages/supi-web/src/extension.ts" \
  -e "$ROOT/packages/supi-debug/src/extension.ts" \
  --skill "$ROOT/skills/engineering/code-review" \
  --skill "$ROOT/skills/engineering/implement" \
  --skill "$ROOT/skills/engineering/tdd" \
  "$@"
