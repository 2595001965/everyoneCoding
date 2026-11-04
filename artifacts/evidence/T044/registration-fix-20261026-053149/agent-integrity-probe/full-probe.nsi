Unicode true
RequestExecutionLevel user
Name "EveryoneCode isolated MIC probe"
OutFile "F:\code\program\everyonecode\artifacts\evidence\T044\registration-fix-20261026-053149\agent-integrity-probe\full-probe.exe"
SilentInstall silent
!include "F:\code\program\everyonecode\tooling\release\integrity.nsh"
Section
FileOpen $R9 "$EXEPATH.results.txt" w
StrCpy $0 "sentinel-0"
StrCpy $1 "sentinel-1"
StrCpy $2 "sentinel-2"
StrCpy $3 "sentinel-3"
StrCpy $4 "sentinel-4"
StrCpy $5 "sentinel-5"
StrCpy $6 "sentinel-6"
StrCpy $7 "sentinel-7"
StrCpy $8 "sentinel-8"
StrCpy $9 "sentinel-9"
StrCpy $R0 "sentinel-R0"
StrCpy $R1 "sentinel-R1"
StrCpy $R2 "sentinel-R2"
StrCpy $R3 "sentinel-R3"
Call GetCurrentIntegrityLevel
Pop $R8
FileWrite $R9 "token=$R8$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\low"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "low-dir=$R8$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\low\inherited-low.txt"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "low-file=$R8$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\medium"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "medium-dir=$R8$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\medium\default-medium.txt"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "medium-file=$R8$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\explicit-medium.txt"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "explicit-medium=$R8$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\absent"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "missing=$R8$\r$\n"
Push "relative-file"
Call GetPathIntegrityLevel
Pop $R8
FileWrite $R9 "relative=$R8$\r$\n"
FileWrite $R9 "register-0=$0$\r$\n"
FileWrite $R9 "register-1=$1$\r$\n"
FileWrite $R9 "register-2=$2$\r$\n"
FileWrite $R9 "register-3=$3$\r$\n"
FileWrite $R9 "register-4=$4$\r$\n"
FileWrite $R9 "register-5=$5$\r$\n"
FileWrite $R9 "register-6=$6$\r$\n"
FileWrite $R9 "register-7=$7$\r$\n"
FileWrite $R9 "register-8=$8$\r$\n"
FileWrite $R9 "register-9=$9$\r$\n"
FileWrite $R9 "register-R0=$R0$\r$\n"
FileWrite $R9 "register-R1=$R1$\r$\n"
FileWrite $R9 "register-R2=$R2$\r$\n"
FileWrite $R9 "register-R3=$R3$\r$\n"
FileClose $R9
WriteUninstaller "F:\code\program\everyonecode\artifacts\evidence\T044\registration-fix-20261026-053149\agent-integrity-probe\uninstall-probe.exe"
SectionEnd
Section "Uninstall"
Call un.GetCurrentIntegrityLevel
Pop $0
FileOpen $1 "$EXEPATH.results.txt" w
FileWrite $1 "token=$0$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\low\inherited-low.txt"
Call un.GetPathIntegrityLevel
Pop $0
FileWrite $1 "low-file=$0$\r$\n"
Push "C:\Users\hdl\AppData\Local\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\ECIntegrity-QCnSrc\medium\default-medium.txt"
Call un.GetPathIntegrityLevel
Pop $0
FileWrite $1 "medium-file=$0$\r$\n"
FileClose $1
SectionEnd
