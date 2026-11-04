Unicode true
OutFile "F:\code\program\everyonecode\artifacts\evidence\T044\nsis-registry-probe.exe"
RequestExecutionLevel user
SilentInstall silent
Section
SetRegView 64
FileOpen $0 "$EXEPATH.probe.txt" w
ClearErrors
WriteRegStr HKCU "Software\EveryoneCodeT044Probe" "Native" "test"
IfErrors err1 ok1
err1:
FileWrite $0 "write-new-key: failed$\r$\n"
Goto next1
ok1:
FileWrite $0 "write-new-key: passed$\r$\n"
DeleteRegKey HKCU "Software\EveryoneCodeT044Probe"
next1:
ClearErrors
WriteRegStr HKCU "Software\EveryoneCode\Internal" "InstallDir" "task-probe-no-files"
IfErrors err2 ok2
err2:
FileWrite $0 "write-product-key: failed$\r$\n"
Goto next2
ok2:
FileWrite $0 "write-product-key: passed$\r$\n"
DeleteRegValue HKCU "Software\EveryoneCode\Internal" "InstallDir"
next2:
FileClose $0
SectionEnd
