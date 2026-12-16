# Herdr sidebar for the Login review demo session with two mocked background
# Agent Runs. record.sh starts an isolated named Herdr session under the
# temporary HOME and stops it afterwards.
Output "screenshots/tapes/.render/supi-extras-herdr.gif"
Set Width 1680
Set Height 530
Source "screenshots/tapes/_demo_setup.tape"
Type 'cd "$SCREENSHOT_DEMO_DIR" && clear && herdr --session "$SCREENSHOT_HERDR_SESSION"'
Enter
Sleep 2s
Escape
Sleep 500ms
Type 'clear; "$SCREENSHOT_PI_DEMO" -e "$HOME/.pi/agent/extensions/herdr-agent-state.ts" --session "$SCREENSHOT_SESSION"'
Enter
Wait+Screen@20s /2 agent runs/
Show
Screenshot "screenshots/tapes/.render/supi-extras-herdr-full.png"
Sleep 300ms
Hide
Ctrl+C
Sleep 300ms
Ctrl+C
Sleep 1s
