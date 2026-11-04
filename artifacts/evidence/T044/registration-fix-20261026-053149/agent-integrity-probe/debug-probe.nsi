Unicode true
RequestExecutionLevel user
Name "EveryoneCode MIC query probe"
OutFile "F:\code\program\everyonecode\artifacts\evidence\T044\registration-fix-20261026-053149\agent-integrity-probe\debug-probe.exe"
SilentInstall silent
!include "F:\code\program\everyonecode\artifacts\evidence\T044\registration-fix-20261026-053149\agent-integrity-probe\debug-integrity.nsh"
Section
StrCpy $0 "sentinel-zero"
StrCpy $R0 "sentinel-rzero"
Call GetCurrentIntegrityLevel
Pop $1
FileOpen $2 "$EXEPATH.results.txt" w
StrCpy $R9 $2
FileWrite $2 "token=$1$\r$\n"
FileWrite $2 "preserve0=$0$\r$\n"
FileWrite $2 "preserveR0=$R0$\r$\n"
Push "$EXEPATH"
Call GetPathIntegrityLevel
Pop $1
FileWrite $2 "self=$1$\r$\n"
Push "$EXEDIR"
Call GetPathIntegrityLevel
Pop $1
FileWrite $2 "parent=$1$\r$\n"
Push "C:\Users\hdl\AppData\Local"
Call GetPathIntegrityLevel
Pop $1
FileWrite $2 "localappdata=$1$\r$\n"
Push "C:\no-such-path-everyonecode-integrity-test"
Call GetPathIntegrityLevel
Pop $1
FileWrite $2 "missing=$1$\r$\n"
Push "relative-file"
Call GetPathIntegrityLevel
Pop $1
FileWrite $2 "relative=$1$\r$\n"
FileWrite $2 "preserve0-after=$0$\r$\n"
FileWrite $2 "preserveR0-after=$R0$\r$\n"
FileClose $2
SectionEnd
