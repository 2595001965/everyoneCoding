Unicode true
!include "LogicLib.nsh"
OutFile "${PROBE_EXE}"
RequestExecutionLevel user
SilentInstall silent
Section
FileOpen $9 "$EXEPATH.results.txt" w
System::Call 'kernel32::GetCurrentProcess() p .r0'
System::Call 'advapi32::OpenProcessToken(p r0, i 8, *p .r1) i .r2'
FileWrite $9 "OpenProcessToken=$2 token=$1$\r$\n"
System::Call 'advapi32::IsTokenRestricted(p r1) i .r2'
FileWrite $9 "restricted=$2$\r$\n"
System::Call 'advapi32::GetTokenInformation(p r1, i 18, *i .r2, i 4, *i .r3) i .r4'
FileWrite $9 "elevationType=$2 result=$4$\r$\n"
System::Call 'advapi32::GetTokenInformation(p r1, i 20, *i .r2, i 4, *i .r3) i .r4'
FileWrite $9 "elevated=$2 result=$4$\r$\n"
System::Call 'advapi32::GetTokenInformation(p r1, i 29, *i .r2, i 4, *i .r3) i .r4'
FileWrite $9 "appContainer=$2 result=$4$\r$\n"
System::Call 'kernel32::CloseHandle(p r1)'
System::Call 'advapi32::RegOpenCurrentUser(i 0x20019, *p .r0) i .r2'
FileWrite $9 "open-current-user=$2 handle=$0$\r$\n"
${If} $2 == 0
System::Call 'advapi32::RegCreateKeyExW(p r0, w "Software\EveryoneCodeT044NativeDiagnosis", i 0, p 0, i 0, i 0x102, p 0, *p .r1, *i .r3) i .r2'
FileWrite $9 "create-under-open-current-user=$2$\r$\n"
${If} $2 == 0
System::Call 'advapi32::RegCloseKey(p r1)'
System::Call 'advapi32::RegDeleteKeyExW(p r0, w "Software\EveryoneCodeT044NativeDiagnosis", i 0x100, i 0) i .r2'
${EndIf}
System::Call 'advapi32::RegCloseKey(p r0)'
${EndIf}
ExecWait '"$SYSDIR\reg.exe" add HKCU\Software\EveryoneCodeT044ChildProbe /v Native /t REG_SZ /d child /f /reg:64' $0
FileWrite $9 "child-reg-exit=$0$\r$\n"
ExecWait '"$SYSDIR\reg.exe" delete HKCU\Software\EveryoneCodeT044ChildProbe /f /reg:64' $0
FileWrite $9 "child-reg-cleanup-exit=$0$\r$\n"
FileClose $9
SectionEnd