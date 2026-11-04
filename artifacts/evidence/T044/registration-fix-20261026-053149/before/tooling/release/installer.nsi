Unicode true
ManifestLongPathAware true
!include "LogicLib.nsh"
Name "EveryoneCode Internal"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\EveryoneCodeInternal"
InstallDirRegKey HKCU "Software\EveryoneCode\Internal" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
AutoCloseWindow true
ShowInstDetails show
ShowUninstDetails show
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "EveryoneCode Internal"
VIAddVersionKey "FileDescription" "EveryoneCode unsigned internal installer"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "EveryoneCode internal testing"
Page instfiles
UninstPage instfiles
!include "${REMOVAL_SCRIPT}"

Function .onInit
  SetRegView 64
FunctionEnd
Function un.onInit
  SetRegView 64
FunctionEnd

Section "Install"
  ; Do not overwrite an unrelated populated directory on first installation.
  IfFileExists "$INSTDIR\install-ready.json" targetReady
  IfFileExists "$INSTDIR\*.*" occupied targetReady
  occupied:
  IfSilent +2
  MessageBox MB_OK "Choose an empty folder. Existing user files are retained."
  SetErrorLevel 20
  Quit
  targetReady:
  ; Refuse to replace a running executable. Never kill another user process.
  IfFileExists "$INSTDIR\EveryoneCode.exe" 0 writePayload
  ClearErrors
  FileOpen $0 "$INSTDIR\EveryoneCode.exe" a
  IfErrors busy
  FileClose $0
  IfFileExists "$INSTDIR\Uninstall EveryoneCode.exe" 0 writePayload
  ExecWait '"$INSTDIR\Uninstall EveryoneCode.exe" /S _?=$INSTDIR' $0
  ${If} $0 != 0
    SetErrorLevel 18
    Quit
  ${EndIf}
  writePayload:
  StrCpy $2 "extract-payload"
  ClearErrors
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD_DIR}\*"
  IfErrors incomplete
  StrCpy $2 "write-uninstaller"
  WriteUninstaller "$INSTDIR\Uninstall EveryoneCode.exe"
  IfErrors incomplete
  StrCpy $2 "register-application"
  WriteRegStr HKCU "Software\EveryoneCode\Internal" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "DisplayName" "EveryoneCode Internal"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "UninstallString" '"$INSTDIR\Uninstall EveryoneCode.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "DisplayIcon" "$INSTDIR\EveryoneCode.exe"
  IfErrors incomplete
  CreateShortCut "$SMPROGRAMS\EveryoneCode Internal.lnk" "$INSTDIR\EveryoneCode.exe"
  ClearErrors
  StrCpy $2 "write-complete-record"
  FileOpen $0 "$INSTDIR\install-ready.json" w
  FileWrite $0 '{"version":"${APP_VERSION}","state":"complete"}'
  FileClose $0
  IfErrors incomplete
  ; A small receipt next to the invoked installer exposes the actual native
  ; install directory, including Windows/AppX path redirection. Its failure does
  ; not invalidate a completed installation in a read-only downloads directory.
  FileOpen $1 "$EXEPATH.install-result.txt" w
  FileWrite $1 "$INSTDIR$\r$\n${APP_VERSION}$\r$\n"
  FileClose $1
  SetErrorLevel 0
  Goto done
  busy:
  IfSilent +2
  MessageBox MB_OK "Close EveryoneCode before installing. Saved data and project sources are retained."
  SetErrorLevel 17
  Goto done
  incomplete:
  FileOpen $1 "$EXEPATH.install-error.txt" w
  FileWrite $1 "$INSTDIR$\r$\n$2$\r$\ninstaller-exit=19$\r$\n"
  FileClose $1
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "安装未完成（$2）。本地资料和用户项目保留。请检查目录与权限后重试，安装器旁的 .install-error.txt 保留失败阶段。"
  SetErrorLevel 19
  done:
SectionEnd

Section "Uninstall"
  IfFileExists "$INSTDIR\EveryoneCode.exe" 0 removePayload
  ClearErrors
  FileOpen $0 "$INSTDIR\EveryoneCode.exe" a
  IfErrors busyUninstall
  FileClose $0
  removePayload:
  !insertmacro customRemoveFiles
  IfFileExists "$INSTDIR\EveryoneCode.exe" busyUninstall
  ReadRegStr $0 HKCU "Software\EveryoneCode\Internal" "InstallDir"
  ${If} $0 == $INSTDIR
    DeleteRegKey HKCU "Software\EveryoneCode\Internal"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal"
    Delete "$SMPROGRAMS\EveryoneCode Internal.lnk"
  ${EndIf}
  ; Unknown files keep their directory. No userData or project paths are removed.
  SetErrorLevel 0
  Goto doneUninstall
  busyUninstall:
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "卸载未完成。请先关闭 EveryoneCode，再重试；本地资料和用户文件保留。"
  SetErrorLevel 17
  doneUninstall:
SectionEnd
