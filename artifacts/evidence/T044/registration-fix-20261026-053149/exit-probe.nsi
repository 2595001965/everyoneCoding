Unicode true
OutFile "${PROBE_EXE}"
RequestExecutionLevel user
SilentInstall silent
Section
ClearErrors
WriteRegStr HKCU "Software\EveryoneCodeT044NativeDiagnosis" "Probe" "test"
IfErrors failed passed
failed:
SetErrorLevel 19
Goto done
passed:
DeleteRegKey HKCU "Software\EveryoneCodeT044NativeDiagnosis"
SetErrorLevel 0
done:
SectionEnd