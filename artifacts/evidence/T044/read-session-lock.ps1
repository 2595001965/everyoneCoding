param([int]$TargetPid)
$ErrorActionPreference = 'Stop'
# Read-only session metadata. No window activation, input or security changes.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ReadOnlyWts {
 [DllImport("wtsapi32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
 public static extern bool WTSQuerySessionInformationW(IntPtr server,int session,int infoClass,out IntPtr buffer,out int bytes);
 [DllImport("wtsapi32.dll")] public static extern void WTSFreeMemory(IntPtr memory);
}
'@
$target = Get-Process -Id $TargetPid
$session = $target.SessionId
$buffer = [IntPtr]::Zero
$bytes = 0
if (-not [ReadOnlyWts]::WTSQuerySessionInformationW([IntPtr]::Zero,$session,25,[ref]$buffer,[ref]$bytes)) { throw "WTS read failed: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
try {
 if ([IntPtr]::Size -ne 8 -or $bytes -lt 20) { throw 'Unknown WTS information layout' }
 $level = [Runtime.InteropServices.Marshal]::ReadInt32($buffer,0)
 $returnedSession = [Runtime.InteropServices.Marshal]::ReadInt32($buffer,8)
 $state = [Runtime.InteropServices.Marshal]::ReadInt32($buffer,12)
 $flags = [Runtime.InteropServices.Marshal]::ReadInt32($buffer,16)
 if ($level -ne 1 -or $returnedSession -ne $session) { throw 'WTS level/session mismatch; state not inferred' }
 [pscustomobject]@{recordedAt=(Get-Date).ToUniversalTime().ToString('o');targetPid=$TargetPid;sessionId=$session;level=$level;bytes=$bytes;connectionState=$state;sessionFlags=$flags;locked=($flags -eq 0);unlocked=($flags -eq 1);readOnly=$true;inputActions=0;reference='https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/ns-wtsapi32-wtsinfoex_level1_w'} | ConvertTo-Json -Compress
} finally { [ReadOnlyWts]::WTSFreeMemory($buffer) }
