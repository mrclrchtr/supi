# Shared terminal style and Pi launch for live-dependent tapes. Each tape sets
# Output, Width, and Height before sourcing this file. record.sh exports
# SCREENSHOT_MODEL, SCREENSHOT_THEME, and an isolated HOME and
# PI_CODING_AGENT_DIR; the project config is trusted for this run.
Set Shell "bash"
Set FontFamily "FiraCode Nerd Font Mono"
Set FontSize 16
Set Padding 20
Set Theme "Catppuccin Macchiato"
Set TypingSpeed 15ms
Set WaitTimeout 120s
Hide
Type 'cd "$SCREENSHOT_DEMO_DIR" && clear && echo $$ > "$HOME/pi-$$.pid" && exec pi --no-session --approve --model "$SCREENSHOT_MODEL" --use-theme "$SCREENSHOT_THEME" --append-system-prompt "Always reply in English. Keep replies short."'
Enter
Wait+Screen /thinking off/
Sleep 3s
Show
