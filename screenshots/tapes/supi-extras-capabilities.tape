# Session Capabilities walkthrough: disable debug, hide a skill, then apply
# the deterministic research profile. record.sh prepares the isolated sandbox.
Output "screenshots/tapes/.render/supi-extras-capabilities.gif"
Set Width 1170
Set Height 520
Source "screenshots/tapes/_demo_setup.tape"
Type 'clear; "$SCREENSHOT_PI_DEMO" --no-session'
Enter
Wait+Screen /feature\/login/
Type "/supi-capabilities"
Sleep 400ms
Enter
Wait+Screen /Session Capabilities/
Show
Sleep 1s
Down 4
Sleep 700ms
Space
Sleep 1300ms
Tab
Sleep 800ms
Down 3
Sleep 500ms
Space
Sleep 1200ms
Tab
Sleep 700ms
Down 2
Sleep 1s
Enter
Sleep 1200ms
Screenshot "screenshots/tapes/.render/supi-extras-capabilities-profiles.png"
Enter
Wait+Screen /research \(global\)/
Sleep 1500ms
Screenshot "screenshots/tapes/.render/supi-extras-capabilities-final.png"
Hide
Escape
Sleep 200ms
Ctrl+C
Ctrl+C
Sleep 1s
