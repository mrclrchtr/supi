# Stash picker in the disposable demo project with deterministic demo stashes
# and mocked usage. record.sh prepares the isolated sandbox.
Output "screenshots/tapes/.render/supi-extras-stash.gif"
Set Width 1400
Set Height 520
Source "screenshots/tapes/_demo_setup.tape"
Type 'clear; "$SCREENSHOT_PI_DEMO" --no-session'
Enter
Wait+Screen /feature\/login/
Show
Type "/supi-stash"
Sleep 500ms
Enter
Wait+Screen /Stashed Prompts/
Screenshot "screenshots/tapes/.render/supi-extras-stash-full.png"
Sleep 300ms
Hide
Ctrl+C
Ctrl+C
Sleep 1s
