Unicode true
ManifestLongPathAware true
!include "LogicLib.nsh"
!include "FileFunc.nsh"
Name "EveryoneCode Internal"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\EveryoneCodeInternal"
InstallDirRegKey HKCU "Software\EveryoneCode\Internal" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
!include "integrity.nsh"
!include "update-handoff.nsh"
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
  Call GetCurrentIntegrityLevel
  Pop $0
  ${If} $0 < 8192
    FileOpen $1 "$EXEPATH.install-error.txt" w
    FileWrite $1 "startup-integrity=$0$\r$\ninstaller-exit=21$\r$\n"
    FileClose $1
    IfSilent +2
    MessageBox MB_ICONSTOP|MB_OK "安装包以低完整性运行，Windows 将拒绝注册当前用户的应用。请使用重新生成的安装包，在普通用户下载目录运行；不需要管理员权限。"
    SetErrorLevel 21
    Quit
  ${EndIf}
  Call PrepareUpdateHandoff
FunctionEnd
Function un.onInit
  SetRegView 64
  Call un.GetCurrentIntegrityLevel
  Pop $0
  ${If} $0 < 8192
    IfSilent +2
    MessageBox MB_ICONSTOP|MB_OK "卸载程序以低完整性运行，无法移除应用注册信息。请从原安装目录运行卸载程序；程序和用户资料保留。"
    SetErrorLevel 21
    Quit
  ${EndIf}
FunctionEnd

!macro CheckRegistrationAccess KEY
  StrCpy $2 "registry-preflight:${KEY}"
  ClearErrors
  WriteRegStr HKCU "${KEY}" "$8" "$INSTDIR"
  IfErrors incomplete
  ReadRegStr $0 HKCU "${KEY}" "$8"
  ${If} $0 != $INSTDIR
    DeleteRegValue HKCU "${KEY}" "$8"
    Goto incomplete
  ${EndIf}
  DeleteRegValue HKCU "${KEY}" "$8"
  IfErrors incomplete
!macroend

!macro WriteRegistration KEY NAME VALUE
  StrCpy $2 "register:${KEY}:${NAME}"
  ClearErrors
  WriteRegStr HKCU "${KEY}" "${NAME}" '${VALUE}'
  IfErrors incomplete
  ReadRegStr $0 HKCU "${KEY}" "${NAME}"
  ${If} $0 != '${VALUE}'
    Goto incomplete
  ${EndIf}
!macroend

Section "Install"
  ; Before any registration or payload mutation, wait for the exact caller.
  Call WaitForUpdateParent
  ; Never create a Low-integrity installed executable. Check the target or its
  ; nearest existing parent without relabelling the user's directory.
  StrCpy $7 "$INSTDIR"
  findTargetParent:
  System::Call 'kernel32::GetFileAttributesW(w r7) i .r0'
  ${If} $0 == -1
    ${GetParent} "$7" $6
    ${If} $6 == ""
      StrCpy $2 "target-directory-unavailable"
      Goto incomplete
    ${EndIf}
    StrCpy $7 "$6"
    Goto findTargetParent
  ${EndIf}
  Push $7
  Call GetPathIntegrityLevel
  Pop $0
  ${If} $0 < 8192
    FileOpen $1 "$EXEPATH.install-error.txt" w
    FileWrite $1 "$INSTDIR$\r$\ntarget-integrity=$0$\r$\ninstaller-exit=22$\r$\n"
    FileClose $1
    IfSilent +2
    MessageBox MB_ICONSTOP|MB_OK "安装目录带有低完整性标签，无法运行正常的桌面应用。请选择默认的当前用户程序目录；原目录和用户文件保留。"
    SetErrorLevel 22
    Quit
  ${EndIf}
  ; Do not overwrite an unrelated populated directory on first installation.
  IfFileExists "$INSTDIR\install-ready.json" targetReady
  IfFileExists "$INSTDIR\*.*" occupied targetReady
  occupied:
  IfSilent +2
  MessageBox MB_OK "Choose an empty folder. Existing user files are retained."
  SetErrorLevel 20
  Quit
  targetReady:
  ; A parent's inheritance-only Low ACE need not apply to the parent itself.
  ; Check the actual new target after inheritance, before registration/payload.
  CreateDirectory "$INSTDIR"
  Push $INSTDIR
  Call GetPathIntegrityLevel
  Pop $0
  ${If} $0 < 8192
    FileOpen $1 "$EXEPATH.install-error.txt" w
    FileWrite $1 "$INSTDIR$\r$\ncreated-target-integrity=$0$\r$\ninstaller-exit=22$\r$\n"
    FileClose $1
    IfSilent +2
    MessageBox MB_ICONSTOP|MB_OK "新安装目录继承了不适合运行应用的完整性标签。请改用默认用户程序目录；用户文件保留。"
    SetErrorLevel 22
    Quit
  ${EndIf}
  ; Discover registration denial before replacing a previous installed version.
  System::Call 'kernel32::GetCurrentProcessId() i .r8'
  StrCpy $8 "__EveryoneCodeRegistrationProbe_$8"
  !insertmacro CheckRegistrationAccess "Software\EveryoneCode\Internal"
  !insertmacro CheckRegistrationAccess "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal"
  ; Refuse to replace a running executable. Never kill another user process.
  IfFileExists "$INSTDIR\EveryoneCode.exe" 0 writePayload
  ; The browser process handle can signal before renderer/GPU image mappings
  ; are released. Probe without creating or modifying the file, then wait a
  ; bounded time only for the already confirmed update caller.
  StrCpy $5 0
  StrCpy $6 0
  probeExecutable:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\EveryoneCode.exe", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p.r0'
  StrCmp $0 -1 executableStillBusy
  System::Call 'kernel32::CloseHandle(p r0)'
  FileOpen $0 "$EXEPATH.handoff-unlock.txt" w
  FileWrite $0 "wait-ms=$5$\r$\nfirst-error=$6$\r$\n"
  FileClose $0
  Goto executableUnlocked
  executableStillBusy:
  System::Call 'kernel32::GetLastError() i.r7'
  StrCmp $6 0 0 +2
  StrCpy $6 $7
  StrCmp $UpdateParentPid "" busy
  IntCmp $5 30000 busy 0 busy
  Sleep 100
  IntOp $5 $5 + 100
  Goto probeExecutable
  executableUnlocked:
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
  !insertmacro WriteRegistration "Software\EveryoneCode\Internal" "InstallDir" "$INSTDIR"
  !insertmacro WriteRegistration "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "DisplayName" "EveryoneCode Internal"
  !insertmacro WriteRegistration "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "DisplayVersion" "${APP_VERSION}"
  !insertmacro WriteRegistration "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "InstallLocation" "$INSTDIR"
  !insertmacro WriteRegistration "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "UninstallString" '"$INSTDIR\Uninstall EveryoneCode.exe"'
  !insertmacro WriteRegistration "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal" "DisplayIcon" "$INSTDIR\EveryoneCode.exe"
  StrCpy $2 "create-start-menu-shortcut"
  ClearErrors
  CreateShortCut "$SMPROGRAMS\EveryoneCode Internal.lnk" "$INSTDIR\EveryoneCode.exe"
  IfErrors incomplete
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
  ${If} $UpdateParentPid != ""
    ClearErrors
    Exec '"$INSTDIR\EveryoneCode.exe"'
    IfErrors restartFailed
  ${EndIf}
  Goto done
  restartFailed:
  FileOpen $1 "$EXEPATH.install-error.txt" w
  FileWrite $1 "$INSTDIR$\r$\ninstalled-client-restart-failed$\r$\ninstaller-exit=24$\r$\n"
  FileClose $1
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "更新已安装，但客户端未能重新打开。请从原安装目录启动；项目与资料保留。"
  SetErrorLevel 24
  Goto done
  busy:
  FileOpen $1 "$EXEPATH.install-error.txt" w
  FileWrite $1 "$INSTDIR$\r$\nexecutable-unavailable=$7$\r$\nwait-ms=$5$\r$\ninstaller-exit=17$\r$\n"
  FileClose $1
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
    ClearErrors
    DeleteRegKey HKCU "Software\EveryoneCode\Internal"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\EveryoneCodeInternal"
    Delete "$SMPROGRAMS\EveryoneCode Internal.lnk"
    IfErrors registrationUninstallFailed
  ${EndIf}
  ; Unknown files keep their directory. No userData or project paths are removed.
  SetErrorLevel 0
  Goto doneUninstall
  busyUninstall:
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "卸载未完成。请先关闭 EveryoneCode，再重试；本地资料和用户文件保留。"
  SetErrorLevel 17
  Goto doneUninstall
  registrationUninstallFailed:
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "应用注册信息未能完全移除。用户资料保留；请使用当前用户重新运行卸载程序。"
  SetErrorLevel 19
  doneUninstall:
SectionEnd
