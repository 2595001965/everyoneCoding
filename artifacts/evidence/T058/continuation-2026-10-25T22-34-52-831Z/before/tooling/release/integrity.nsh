; Read-only Windows Mandatory Integrity Control queries.  No elevation, DACL,
; integrity-label or token changes are performed here.
;
; Call GetCurrentIntegrityLevel
; Pop $result                   ; mandatory SID's RID, or -1 on any query error
;
; Push "C:\absolute\existing\file-or-directory"
; Call GetPathIntegrityLevel
; Pop $result                   ; effective label RID; absent label = 8192
;
; Both functions preserve every NSIS register they use.  The uninstaller has
; identical entry points prefixed with "un.".  Callers must fail closed on -1.
; Supported baseline: Windows 11 x64, normal Unicode NSIS x86 executable.
; Pointer parameters/structures use p and NSIS_PTR_SIZE rather than fixed DWORD
; handles, so the same code can also compile for a native x64 NSIS target.
!ifndef EVERYONECODE_INTEGRITY_NSH
!define EVERYONECODE_INTEGRITY_NSH

!macro EveryoneCodeIntegrityFunctions PREFIX
Function ${PREFIX}GetCurrentIntegrityLevel
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  StrCpy $0 -1
  StrCpy $2 0
  StrCpy $4 0
  ; TOKEN_QUERY (0x8); GetCurrentProcess returns a pseudo-handle, not an owned
  ; handle.  Only the token handle below must be closed.
  System::Call 'kernel32::GetCurrentProcess() p.r1'
  System::Call 'advapi32::OpenProcessToken(p r1, i 0x8, *p.r2) i.r5'
  StrCmp $5 0 integrity_token_cleanup
  System::Call 'advapi32::GetTokenInformation(p r2, i 25, p 0, i 0, *i.r3) i.r5'
  ; TokenIntegrityLevel (25) returns TOKEN_MANDATORY_LABEL, whose first member
  ; is SID_AND_ATTRIBUTES.  Query length first; never inspect a partial buffer.
  IntCmp $3 ${NSIS_PTR_SIZE} integrity_token_cleanup integrity_token_cleanup
  IntCmp $3 65536 0 0 integrity_token_cleanup
  System::Alloc $3
  Pop $4
  StrCmp $4 0 integrity_token_cleanup
  System::Call 'advapi32::GetTokenInformation(p r2, i 25, p r4, i r3, *i.r3) i.r5'
  StrCmp $5 0 integrity_token_cleanup
  System::Call '*$4(p.r6)'
  StrCmp $6 0 integrity_token_cleanup
  System::Call 'advapi32::IsValidSid(p r6) i.r5'
  StrCmp $5 0 integrity_token_cleanup
  ; SECURITY_MANDATORY_LABEL_AUTHORITY is the six-byte big-endian value 16.
  ; A different valid SID authority is not an integrity level.
  System::Call '*$6(&i1, &i1, &i2.r8, &i4.r9)'
  IntCmp $8 0 0 integrity_token_cleanup integrity_token_cleanup
  IntCmp $9 0x10000000 0 integrity_token_cleanup integrity_token_cleanup
  System::Call 'advapi32::GetSidSubAuthorityCount(p r6) p.r7'
  StrCmp $7 0 integrity_token_cleanup
  System::Call '*$7(&i1.r8)'
  IntCmp $8 0 integrity_token_cleanup integrity_token_cleanup
  IntOp $8 $8 - 1
  System::Call 'advapi32::GetSidSubAuthority(p r6, i r8) p.r9'
  StrCmp $9 0 integrity_token_cleanup
  System::Call '*$9(i.r0)'
  integrity_token_cleanup:
  StrCmp $4 0 +2
  System::Free $4
  StrCmp $2 0 +2
  System::Call 'kernel32::CloseHandle(p r2)'
  Pop $9
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

Function ${PREFIX}GetPathIntegrityLevel
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $9
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  StrCpy $1 $0
  StrCpy $0 -1
  StrCpy $2 0
  StrCpy $3 0
  StrCpy $4 0
  ; An absolute drive path or UNC/extended path is required.  A missing file or
  ; an access error is a failure, never an implicit Medium result.
  StrCpy $R0 $1 2
  StrCmp $R0 "\\" integrity_path_absolute
  StrCpy $R0 $1 2 1
  StrCmp $R0 ":\" integrity_path_absolute integrity_path_cleanup
  integrity_path_absolute:
  ; SE_FILE_OBJECT=1; LABEL_SECURITY_INFORMATION=0x10.  Querying only the
  ; mandatory label avoids asking for the audit SACL/SeSecurityPrivilege.
  System::Call 'advapi32::GetNamedSecurityInfoW(w r1, i 1, i 0x10, p 0, p 0, p 0, *p.r3, *p.r2) i.r9'
  StrCmp $9 0 0 integrity_path_cleanup
  StrCpy $0 8192
  StrCmp $3 0 integrity_path_cleanup
  StrCpy $0 -1
  System::Call 'advapi32::IsValidAcl(p r3) i.r9'
  StrCmp $9 0 integrity_path_cleanup
  System::Alloc 12
  Pop $4
  StrCmp $4 0 integrity_path_cleanup
  ; ACL_SIZE_INFORMATION (12 bytes), AclSizeInformation=2.  GetAce returns
  ; pointers owned by the security descriptor, not allocations to free.
  System::Call 'advapi32::GetAclInformation(p r3, p r4, i 12, i 2) i.r9'
  StrCmp $9 0 integrity_path_cleanup
  System::Call '*$4(i.r5, i, i)'
  IntCmp $5 65535 0 0 integrity_path_cleanup
  StrCpy $6 0
  StrCpy $R3 0
  StrCpy $0 8192
  integrity_path_next_ace:
  IntCmp $6 $5 integrity_path_cleanup 0 integrity_path_error
  System::Call 'advapi32::GetAce(p r3, i r6, *p.r7) i.r9'
  StrCmp $9 0 integrity_path_error
  StrCmp $7 0 integrity_path_error
  System::Call '*$7(&i1.r9, &i1.r8, &i2.r12)'
  ; SYSTEM_MANDATORY_LABEL_ACE_TYPE=0x11.  INHERIT_ONLY_ACE (0x8) does not
  ; apply to this object and must not make the current directory appear Low.
  IntCmp $9 0x11 0 integrity_path_advance integrity_path_advance
  IntOp $8 $8 & 0x8
  StrCmp $8 0 0 integrity_path_advance
  IntCmp $R2 20 0 integrity_path_error
  ; Header (4) + mandatory policy mask (4) precede the SID.  IntPtrOp avoids
  ; truncating a pointer if this include is compiled as native x64.
  IntPtrOp $R0 $7 + 8
  System::Call 'advapi32::IsValidSid(p r10) i.r9'
  StrCmp $9 0 integrity_path_error
  System::Call 'advapi32::GetLengthSid(p r10) i.r9'
  IntOp $9 $9 + 8
  IntCmp $R2 $9 0 integrity_path_error
  System::Call '*$R0(&i1, &i1, &i2.r8, &i4.r9)'
  IntCmp $8 0 0 integrity_path_error integrity_path_error
  IntCmp $9 0x10000000 0 integrity_path_error integrity_path_error
  System::Call 'advapi32::GetSidSubAuthorityCount(p r10) p.r11'
  StrCmp $R1 0 integrity_path_error
  System::Call '*$R1(&i1.r8)'
  IntCmp $8 0 integrity_path_error integrity_path_error
  IntOp $8 $8 - 1
  System::Call 'advapi32::GetSidSubAuthority(p r10, i r8) p.r12'
  StrCmp $R2 0 integrity_path_error
  System::Call '*$R2(i.r8)'
  StrCmp $R3 0 integrity_path_accept_label
  ; A normal file has one applicable mandatory label.  Ambiguous effective
  ; labels fail closed instead of hiding a conflicting lower label.
  IntCmp $0 $8 integrity_path_advance integrity_path_error integrity_path_error
  integrity_path_accept_label:
  StrCpy $0 $8
  StrCpy $R3 1
  integrity_path_advance:
  IntOp $6 $6 + 1
  Goto integrity_path_next_ace
  integrity_path_error:
  StrCpy $0 -1
  integrity_path_cleanup:
  StrCmp $4 0 +2
  System::Free $4
  ; GetNamedSecurityInfo allocates one descriptor.  Its SACL/ACE/SID pointers
  ; are borrowed slices; LocalFree the descriptor exactly once on every path.
  StrCmp $2 0 +2
  System::Call 'kernel32::LocalFree(p r2)'
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
  Pop $9
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd
!macroend

!insertmacro EveryoneCodeIntegrityFunctions ""
!insertmacro EveryoneCodeIntegrityFunctions "un."
!endif
