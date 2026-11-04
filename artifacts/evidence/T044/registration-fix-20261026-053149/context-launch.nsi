Unicode true
OutFile "${PROBE_EXE}"
RequestExecutionLevel user
SilentInstall silent
Section
ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "${PROBE_SCRIPT}" -OutputPath "${PROBE_OUTPUT}"' $0
FileOpen $1 "$EXEPATH.exit.txt" w
FileWrite $1 "$0"
FileClose $1
SectionEnd