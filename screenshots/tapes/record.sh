#!/usr/bin/env bash
# Record README assets with VHS, ffmpeg, ImageMagick, jq and FiraCode Nerd Font Mono.
#   screenshots/tapes/record.sh                       # offline Extras demos
#   screenshots/tapes/record.sh supi-extras-stash     # selected demo
#   SCREENSHOT_AGENT_DIR=/path/to/demo/agent SCREENSHOT_MODEL=provider/model:off \
#     screenshots/tapes/record.sh --live supi-web     # may send prompts and incur costs
# Live tapes use a disposable copy of HEAD and a dedicated demo login. Supply
# only demo data: auth.json, optional models.json, themes and sample sessions.
# Check every frame before committing. Herdr needs its CLI; Insights needs Chrome.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd -P)
TAPES="$ROOT/screenshots/tapes"
FIX="$TAPES/fixtures/extras-demo"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
live=false
if [[ ${1:-} == --live ]]; then live=true; shift; fi
if [[ ${1:-} == --help ]]; then head -9 "$0"; exit 0; fi
if $live; then
  : "${SCREENSHOT_AGENT_DIR:?Set SCREENSHOT_AGENT_DIR to a dedicated demo agent directory}"
  : "${SCREENSHOT_MODEL:?Set SCREENSHOT_MODEL for live recording}"
  [[ $# -gt 0 ]] || { echo "Specify live tape names" >&2; exit 2; }
  agent=$(cd "$SCREENSHOT_AGENT_DIR" && pwd -P)
  [[ -f $agent/auth.json ]] || { echo "Missing demo auth.json" >&2; exit 2; }
elif [[ $# -eq 0 ]]; then
  set -- supi-extras-codemode supi-extras-stash supi-extras-capabilities supi-extras-input-footer
  if command -v herdr >/dev/null; then set -- "$@" supi-extras-herdr; fi
fi
for name in "$@"; do
  [[ $name =~ ^supi-[a-z-]+$ && -f $TAPES/$name.tape ]] || { echo "Unknown tape: $name" >&2; exit 2; }
  case $name in
    supi-extras-codemode|supi-extras-stash|supi-extras-capabilities|supi-extras-input-footer|supi-extras-herdr)
      if $live; then echo "Omit --live for $name" >&2; exit 2; fi ;;
    *) if ! $live; then echo "$name needs --live" >&2; exit 2; fi ;;
  esac
done

# Short paths also fit macOS's Unix socket limit for Herdr. Never reuse a
# recording directory or let a stale capture satisfy the current run.
TMP=$(mktemp -d /tmp/supi-shot.XXXXXXXX)
TMP=$(cd "$TMP" && pwd -P)
OUT="$TMP/screenshots"
RENDER="$OUT/tapes/.render"
work="$TMP/supi"
demo="$TMP/.pi/agent"
session="shot-${TMP##*.}"
herdr_started=false
clean() {
  env -i HOME="$TMP" PATH="$PATH" USER=demo SHELL=/bin/bash TERM=xterm-256color \
    LANG=en_US.UTF-8 PI_CODING_AGENT_DIR="$demo" TMPDIR="$TMP/tmp" "$@"
}
cleanup() {
  local failed=false file pid
  if $herdr_started && ! clean herdr session stop "$session" >/dev/null; then
    echo "Could not stop Herdr session $session" >&2
    failed=true
  fi
  # VHS can close its terminal before Pi finishes session_shutdown.
  for file in "$TMP"/pi-*.pid; do
    [[ -f $file ]] || continue
    pid=$(<"$file")
    for ((i = 0; i < 100; i++)); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.1
    done
    if kill -0 "$pid" 2>/dev/null; then
      echo "Pi process $pid is still running" >&2
      failed=true
    fi
  done
  if $failed; then
    echo "Check retained recording directory (may contain demo credentials): $TMP" >&2
    exit 1
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT
mkdir -p "$OUT" "$work" "$demo/supi" "$TMP/tmp"
cp -R "$TAPES" "$OUT/"
mkdir -p "$RENDER"
cd "$TMP"

if $live; then
  git -C "$ROOT" archive HEAD | tar -xf - -C "$work"
  clean git -C "$work" init -q -b main
  clean git -C "$work" add -A
  clean git -C "$work" -c user.name=Demo -c user.email=demo@example.org commit -qm Snapshot
  # Workspace links must point inside the snapshot, not into the developer checkout.
  clean pnpm --dir "$work" install --frozen-lockfile --ignore-scripts --package-import-method=copy
  for item in auth.json models.json themes sessions; do
    if [[ -e "$agent/$item" ]]; then cp -RL "$agent/$item" "$demo/"; fi
  done
  jq '.quietStartup = true' "$work/.pi/settings.json" > "$TMP/settings.json"
  mv "$TMP/settings.json" "$work/.pi/settings.json"
  cp "$work/.pi/supi/config.json" "$TMP/config.json"
  model=${SCREENSHOT_MODEL%%:*}
  for profile in explore general; do
    mkdir -p "$work/.pi/supi/agents/$profile"
    jq -n --arg model "$model" '{model:$model,thinking:"off"}' > "$work/.pi/supi/agents/$profile/profile.json"
  done
else
  cp "$FIX"/{settings,models}.json "$demo/"
  cp "$FIX/supi-config.json" "$demo/supi/config.json"
  cp "$FIX/prompt-stash.json" "$demo/supi/"
  mkdir -p "$TMP/.config/herdr"
  cp "$FIX/herdr-config.toml" "$TMP/.config/herdr/config.toml"
  clean git -C "$work" init -q -b main
  echo '// Login form' > "$work/login.ts"
  clean git -C "$work" add login.ts
  clean git -C "$work" -c user.name=Demo -c user.email=demo@example.org commit -qm Initial
  clean git -C "$work" switch -qc feature/login
  echo '// Keyboard shortcuts' >> "$work/login.ts"
  touch "$work/login.test.ts"
fi

render_insights() {
  local report="" candidate
  for candidate in "$demo"/supi/insights/report-*.html; do
    if [[ -f $candidate && $candidate -nt $report ]]; then report=$candidate; fi
  done
  [[ -n $report ]] || { echo "No demo Insights report" >&2; return 1; }
  # Header and stats only; project summaries can contain private details.
  sed 's#</head>#<style>.at-a-glance,.container > :not(h1):not(.subtitle):not(.failure-banner):not(.stats-row){display:none!important}</style></head>#' \
    "$report" > "$TMP/insights-2.html"
  # The template literal belongs to JavaScript.
  # shellcheck disable=SC2016
  node -e '
    const fs = require("fs");
    const html = fs.readFileSync(process.argv[1], "utf8");
    const rows = [];
    let start = 0;
    while ((start = html.indexOf("<div class=\"charts-row\"", start)) !== -1) {
      const re = /<div\b|<\/div>/g;
      re.lastIndex = start;
      let depth = 0, end = start, m;
      while ((m = re.exec(html))) {
        depth += m[0] === "</div>" ? -1 : 1;
        if (depth === 0) { end = re.lastIndex; break; }
      }
      rows.push(html.slice(start, end));
      start = end;
    }
    const head = html.slice(0, html.indexOf("<body"));
    fs.writeFileSync(process.argv[2], `${head}<body><div class="container">${rows.slice(0, 2).join("\n")}</div></body></html>`);
  ' "$report" "$TMP/insights-1.html"
  for n in 1 2; do
    clean "$CHROME" --user-data-dir="$TMP/chrome" --headless=new --hide-scrollbars --force-device-scale-factor=2 --window-size=1000,900 \
      --screenshot="$TMP/insights-$n.png" "file://$TMP/insights-$n.html" 2>/dev/null
    magick "$TMP/insights-$n.png" -trim -bordercolor '#f8fafc' -border 40 -resize 50% "$OUT/supi-insights-$n.png"
  done
}

record() {
  local name=$1 suggestion=disabled
  local theme=${SCREENSHOT_THEME:-system}
  echo "==> $name"
  if $live; then
    if [[ $name == supi-prompt-suggestions ]]; then suggestion=$model; fi
    if [[ $name == supi-context && -z ${SCREENSHOT_THEME:-} ]]; then theme=catppuccin-macchiato; fi
    jq --arg m "$model" --arg s "$suggestion" '
      .review += {agentModel:$m,reviewerThinkingLevel:"off",recoveryModel:"disabled",postReviewPolicy:"report",auditEnabled:false}
      | .promptSuggestions = {model:$s} | .promptImprover = {model:$m}
    ' "$TMP/config.json" > "$work/.pi/supi/config.json"
    # Redirect historical absolute scratch paths in the disposable tape only.
    sed "s|/tmp/supi-screenshots/|$RENDER/|g" "$TAPES/$name.tape" > "$OUT/tapes/$name.tape"
  else
    jq -c --arg cwd "$work" 'if .type == "session" then .cwd = $cwd else . end' "$FIX/demo.jsonl" > "$TMP/demo.jsonl"
    if [[ $name == supi-extras-codemode ]]; then
      clean COLORTERM=truecolor "$ROOT/node_modules/.bin/jiti" "$ROOT/scripts/renderer-preview.mjs" codemode success \
        --format ansi --width 88 > "$RENDER/codemode.ansi"
    fi
    if [[ $name == supi-extras-herdr ]]; then
      clean herdr integration install pi >/dev/null
      herdr_started=true
    fi
  fi
  clean SCREENSHOT_DEMO_DIR="$work" SCREENSHOT_PI_DEMO="$FIX/pi-demo.sh" \
    SCREENSHOT_SESSION="$TMP/demo.jsonl" SCREENSHOT_HERDR_SESSION="$session" \
    SCREENSHOT_MODEL="${SCREENSHOT_MODEL:-}" SCREENSHOT_THEME="$theme" \
    vhs "$OUT/tapes/$name.tape" > "$TMP/log" 2>&1 || { tail -12 "$TMP/log" >&2; return 1; }

  case $name in
    supi-extras-stash) cp "$RENDER/$name-full.png" "$OUT/$name.png" ;;
    supi-extras-input-footer) magick "$RENDER/$name-full.png" -gravity South -crop 1540x173+0+0 +repage "$OUT/$name.png" ;;
    supi-extras-herdr) magick "$RENDER/$name-full.png" -crop 424x136+24+266 +repage "$OUT/$name.png" ;;
    supi-extras-capabilities) cp "$RENDER/$name.gif" "$OUT/$name.gif" ;;
    supi-insights) render_insights ;;
    supi-extras-codemode) cp "$RENDER/$name-full.png" "$OUT/$name.png" ;;
    supi-context)
      local y
      for ((y = 20; y < 1200; y += 2)); do
        if [[ $(magick "$RENDER/$name-full.png" -format "%[pixel:p{30,$y}]" info:) == "srgb(136,173,246)" ]]; then break; fi
      done
      (( y < 1200 )) || { echo "Report heading not found" >&2; return 1; }
      magick "$RENDER/$name-full.png" -crop "1400x460+0+$((y - 10))" +repage -bordercolor '#24273a' -border 0x20 "$OUT/$name.png" ;;
  esac
}

for name in "$@"; do record "$name"; done
for file in "$OUT"/*.png; do
  [[ -f $file ]] || continue
  magick "$file" -strip +dither -colors 256 "PNG8:$file"
  [[ $(magick "$file" -format %k info:) -gt 4 ]] || { echo "Empty recording: $file" >&2; exit 1; }
done
for file in "$OUT"/*.gif; do
  [[ -f $file && $(wc -c < "$file") -gt 500000 ]] || continue
  ffmpeg -loglevel error -y -i "$file" -vf \
    "fps=6,scale=iw*3/4:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=32:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" \
    "$TMP/optimized.gif"
  mv "$TMP/optimized.gif" "$file"
done
for file in "$OUT"/*.png "$OUT"/*.gif; do
  if [[ -f $file && ! -L $file ]]; then
    [[ $(wc -c < "$file") -le 500000 ]] || { echo "Too large: $file" >&2; exit 1; }
  fi
done
for file in "$OUT"/*.png "$OUT"/*.gif; do
  if [[ -f $file && ! -L $file ]]; then cp "$file" "$ROOT/screenshots/"; fi
done
