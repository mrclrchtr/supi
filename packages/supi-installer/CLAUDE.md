# supi-installer

Standalone Node CLI, not a Pi extension: `/reload` does not load it. `docs/conventions/installer.md` is the contract; update it in the same commit when installer behavior changes.

## Manual terminal check

`y` in the review runs real `pi install` / `pi remove` against the selected settings. For a manual check, run the installer in a sandbox agent directory with saved trust for a sandbox project:

```sh
tmp=$(mktemp -d) && mkdir -p "$tmp/agent" "$tmp/project" \
  && printf '{"%s": true}\n' "$(cd "$tmp/project" && pwd -P)" > "$tmp/agent/trust.json" \
  && PI_CODING_AGENT_DIR="$tmp/agent" node packages/supi-installer/bin/supi-installer.mjs --project "$tmp/project"
```

In this repository's own checkout, the Project column is blocked: `.pi/settings.json` declares the local checkout `..`.
