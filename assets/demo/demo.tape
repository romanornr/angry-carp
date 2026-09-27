# Regenerate the README demo from the repository root: vhs assets/demo/demo.tape
# The demo email is synthetic. It recreates a real case with harmless names.

Output assets/demo/demo.gif

Set Shell "bash"
Set FontSize 15
Set Width 1400
Set Height 820
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 45ms
Set WindowBar Colorful

Hide
Type "export PATH=$PWD/node_modules/.bin:$PATH PS1='$ ' LESS=-R && clear"
Enter
Show

Type "angry-carp analyze assets/demo/demo.eml | less"
Sleep 600ms
Enter
Sleep 10s
