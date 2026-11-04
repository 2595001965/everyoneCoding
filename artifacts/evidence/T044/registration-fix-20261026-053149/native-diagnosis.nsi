Unicode true
!include "LogicLib.nsh"
OutFile "${PROBE_EXE}"
RequestExecutionLevel user
SilentInstall silent
Section
FileOpen $9 "$EXEPATH.results.txt" w
ClearErrors
SetRegView 64
WriteRegStr HKCU "Software\EveryoneCodeT044NativeDiagnosis" "Builtin" "test"
IfErrors builtinFailed builtinPassed
builtinFailed:
FileWrite $9 "builtin64=failed$\r$\n"
Goto winapi
builtinPassed:
FileWrite $9 "builtin64=passed$\r$\n"
winapi:
System::Call 'advapi32::RegCreateKeyExW(p 0x80000001, w "Software\EveryoneCodeT044NativeDiagnosis", i 0, p 0, i 0, i 0x102, p 0, *p .r0, *i .r1) i .r2'
FileWrite $9 "create-set-64=$2 handle=$0 disposition=$1$\r$\n"
${If} $2 == 0
System::Call 'advapi32::RegSetValueExW(p r0, w "Direct", i 0, i 1, w "test", i 10) i .r3'
FileWrite $9 "set-direct=$3$\r$\n"
System::Call 'advapi32::RegCloseKey(p r0)'
${EndIf}
System::Call 'advapi32::RegCreateKeyExW(p 0x80000001, w "Software\EveryoneCodeT044NativeDiagnosis", i 0, p 0, i 0, i 0xf013f, p 0, *p .r0, *i .r1) i .r2'
FileWrite $9 "create-all-64=$2 handle=$0$\r$\n"
${If} $2 == 0
System::Call 'advapi32::RegCloseKey(p r0)'
${EndIf}
ClearErrors
SetRegView 32
WriteRegStr HKCU "Software\EveryoneCodeT044NativeDiagnosis" "Builtin32" "test"
IfErrors builtin32Failed builtin32Passed
builtin32Failed:
FileWrite $9 "builtin32=failed$\r$\n"
Goto cleanup
builtin32Passed:
FileWrite $9 "builtin32=passed$\r$\n"
cleanup:
System::Call 'advapi32::RegDeleteKeyExW(p 0x80000001, w "Software\EveryoneCodeT044NativeDiagnosis", i 0x100, i 0) i .r2'
FileWrite $9 "delete64=$2$\r$\n"
System::Call 'advapi32::RegDeleteKeyExW(p 0x80000001, w "Software\EveryoneCodeT044NativeDiagnosis", i 0x200, i 0) i .r2'
FileWrite $9 "delete32=$2$\r$\n"
FileClose $9
SectionEnd