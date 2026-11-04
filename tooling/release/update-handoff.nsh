; The parent stays alive until this installer has acquired and validated its
; process handle. No process is killed. Waiting uses the handle, not PID polling.
Var UpdateParentHandle
Var UpdateParentPid
Function PrepareUpdateHandoff
  StrCpy $UpdateParentHandle 0
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/ECPID=" $UpdateParentPid
  IfErrors handoff_none
  StrCmp $UpdateParentPid "" handoff_invalid
  ; Canonical positive decimal DWORD in NSIS's signed range. Reject suffixes,
  ; whitespace, hexadecimal and PID 0 rather than coercing them to another PID.
  IntOp $1 $UpdateParentPid + 0
  StrCmp $1 $UpdateParentPid 0 handoff_invalid
  IntCmp $1 1 0 handoff_invalid
  System::Call 'kernel32::OpenProcess(i 0x101000, i 0, i r1) p.r0'
  StrCpy $UpdateParentHandle $0
  StrCmp $0 0 handoff_invalid
  StrCpy $2 ${NSIS_MAX_STRLEN}
  System::Call 'kernel32::QueryFullProcessImageNameW(p r0, i 0, w .r1, *i r2) i.r3'
  StrCmp $3 0 handoff_invalid
  StrCmp $1 "$INSTDIR\EveryoneCode.exe" 0 handoff_invalid
  ClearErrors
  FileOpen $0 "$EXEPATH.handoff-ready.txt" w
  FileWrite $0 "$UpdateParentPid$\r$\n${APP_VERSION}$\r$\n"
  FileClose $0
  IfErrors handoff_invalid
  Return
  handoff_invalid:
  StrCmp $UpdateParentHandle 0 +2
  System::Call 'kernel32::CloseHandle(p $UpdateParentHandle)'
  StrCpy $UpdateParentHandle 0
  FileOpen $0 "$EXEPATH.install-error.txt" w
  FileWrite $0 "$INSTDIR$\r$\ninvalid-update-parent$\r$\ninstaller-exit=23$\r$\n"
  FileClose $0
  SetErrorLevel 23
  Quit
  handoff_none:
  StrCpy $UpdateParentPid ""
FunctionEnd

Function WaitForUpdateParent
  StrCmp $UpdateParentHandle 0 handoff_wait_done
  DetailPrint "Waiting for the saved client to exit..."
  System::Call 'kernel32::WaitForSingleObject(p $UpdateParentHandle, i 30000) i.r0'
  System::Call 'kernel32::CloseHandle(p $UpdateParentHandle)'
  StrCpy $UpdateParentHandle 0
  StrCmp $0 0 handoff_wait_done
  FileOpen $1 "$EXEPATH.install-error.txt" w
  FileWrite $1 "$INSTDIR$\r$\nupdate-parent-exit-timeout-or-error=$0$\r$\ninstaller-exit=23$\r$\n"
  FileClose $1
  IfSilent +2
  MessageBox MB_ICONSTOP|MB_OK "客户端尚未完全退出，更新已停止。原安装与资料保留；请关闭客户端后重新运行已核对的安装包。"
  SetErrorLevel 23
  Quit
  handoff_wait_done:
FunctionEnd
