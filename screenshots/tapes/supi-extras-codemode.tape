# record.sh draws the same offline fixture as the Codemode renderer test.
Output "screenshots/tapes/.render/supi-extras-codemode.gif"
Set Width 1060
Set Height 258
Source "screenshots/tapes/_demo_setup.tape"
Type 'clear; printf "\033[?25l%s" "$(<screenshots/tapes/.render/codemode.ansi)"; sleep 3'
Enter
Wait+Screen /Checks passed/
Show
Sleep 200ms
Screenshot "screenshots/tapes/.render/supi-extras-codemode-full.png"
Hide
