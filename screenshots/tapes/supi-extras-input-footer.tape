# Two-line prompt in the input frame above the deterministic footer with Git
# status, context use, and mocked Codex limits. record.sh prepares the sandbox.
Output "screenshots/tapes/.render/supi-extras-input-footer.gif"
Set Width 1540
Set Height 380
Source "screenshots/tapes/_demo_setup.tape"
Type 'clear; "$SCREENSHOT_PI_DEMO" --session "$SCREENSHOT_SESSION"'
Enter
Wait+Screen /62%/
Type "Review the login form for accessibility."
Ctrl+J
Type "Check keyboard navigation and focus after a failed sign-in."
Sleep 600ms
Show
Screenshot "screenshots/tapes/.render/supi-extras-input-footer-full.png"
Sleep 300ms
Hide
Ctrl+C
Ctrl+C
Sleep 1s
