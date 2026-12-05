Unicode true
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!ifndef BUILD_ID
!error "Supply /DBUILD_ID=<unique payload revision>"
!endif
!define VER "0.1.5"
!define PAYLOAD "..\dist-release\everyoneCoding-${VER}"
Name "everyoneCoding ${VER}"
OutFile "..\dist-release\everyoneCoding-${VER}-windows-x64.candidate.exe"
RequestExecutionLevel user
SetCompressor zlib
CRCCheck on
AutoCloseWindow true
ShowInstDetails nevershow
Caption "everyoneCoding ${VER}"
Page instfiles
Var base
Var cache
Var stage
Var arguments
Function Launch
  SetOutPath "$cache"
  ClearErrors
  Exec '"$cache\everyoneCoding.exe" $arguments'
  IfErrors 0 +3
  MessageBox MB_ICONSTOP "Could not launch $cache\everyoneCoding.exe"
  Abort
FunctionEnd
Function .onInit
  ${GetParameters} $arguments
  ; Prefer the matching unpacked distribution when the two are shipped together.
  StrCpy $cache "$EXEDIR\everyoneCoding-${VER}"
  IfFileExists "$cache\resources\app\renderer\index.html" 0 standalone
  IfFileExists "$cache\everyoneCoding.exe" 0 standalone
  Call Launch
  SetErrorLevel 0
  Quit
  standalone:
  StrCpy $base "$LOCALAPPDATA\everyoneCoding-portable"
  StrCpy $cache "$base\${VER}-${BUILD_ID}"
  IfFileExists "$cache\resources\app\renderer\index.html" 0 extract
  IfFileExists "$cache\everyoneCoding.exe" 0 extract
  Call Launch
  SetErrorLevel 0
  Quit
  extract:
FunctionEnd
Section
  DetailPrint "Preparing everyoneCoding for first use..."
  ClearErrors
  CreateDirectory "$base"
  GetTempFileName $stage "$base"
  IfErrors failed
  Delete "$stage"
  SetOutPath "$stage"
  IfErrors failed
  File /r /x debug.log "${PAYLOAD}\*.*"
  IfErrors failed
  SetOutPath "$base"
  ClearErrors
  Rename "$stage" "$cache"
  IfErrors 0 ready
  IfFileExists "$cache\resources\app\renderer\index.html" 0 failed
  RMDir /r "$stage"
  ready:
  Call Launch
  Goto done
  failed:
  MessageBox MB_ICONSTOP "Could not prepare everyoneCoding in $base. Check available disk space and permissions."
  SetErrorLevel 1
  Abort
  done:
SectionEnd
