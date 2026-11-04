param([string]$OutputPath)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using System.Text;
public class RegistryDiagnosis {
 [DllImport("advapi32.dll", SetLastError=true)] public static extern bool OpenProcessToken(IntPtr h,int access,out IntPtr t);
 [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
 [DllImport("advapi32.dll", SetLastError=true)] public static extern bool GetTokenInformation(IntPtr t,int kind,IntPtr b,int n,out int needed);
 [DllImport("advapi32.dll")] public static extern bool IsTokenRestricted(IntPtr t);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] public static extern int RegCreateKeyEx(IntPtr root,string sub,int reserved,IntPtr cl,int options,int access,IntPtr sa,out IntPtr key,out int disposition);
 [DllImport("advapi32.dll")] public static extern int RegCloseKey(IntPtr key);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] public static extern int RegDeleteKeyEx(IntPtr root,string sub,int access,int reserved);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] public static extern int GetCurrentPackageFullName(ref int count,StringBuilder b);
 [DllImport("ntdll.dll")] public static extern int NtQueryKey(IntPtr key,int kind,IntPtr b,int n,out int needed);
}
"@
$token=[IntPtr]::Zero; [void][RegistryDiagnosis]::OpenProcessToken([RegistryDiagnosis]::GetCurrentProcess(),8,[ref]$token)
$buffer=[Runtime.InteropServices.Marshal]::AllocHGlobal(4096); $needed=0
$fields=[ordered]@{pid=$PID;user=[Security.Principal.WindowsIdentity]::GetCurrent().Name;sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;restricted=[RegistryDiagnosis]::IsTokenRestricted($token);pointerBytes=[IntPtr]::Size}
foreach($kind in @(18,20,21,25,29)) { $ok=[RegistryDiagnosis]::GetTokenInformation($token,$kind,$buffer,4096,[ref]$needed); if($ok) { $fields["token$kind"]=if($kind -eq 25){[Security.Principal.SecurityIdentifier]::new([Runtime.InteropServices.Marshal]::ReadIntPtr($buffer)).Value}else{[Runtime.InteropServices.Marshal]::ReadInt32($buffer)} } else { $fields["token$kind"]='failed' } }
$packageBuffer=[Text.StringBuilder]::new(2048);$packageSize=2048;$packageResult=[RegistryDiagnosis]::GetCurrentPackageFullName([ref]$packageSize,$packageBuffer);$fields['packageResult']=$packageResult;$fields['packageName']=$packageBuffer.ToString()
$key=[IntPtr]::Zero;$disposition=0;$result=[RegistryDiagnosis]::RegCreateKeyEx([IntPtr]::new(-2147483647),'Software\EveryoneCodeT044ContextProbe',0,[IntPtr]::Zero,0,0x102,[IntPtr]::Zero,[ref]$key,[ref]$disposition);$fields['nativeCreateResult']=$result
if($result -eq 0){[void][RegistryDiagnosis]::RegCloseKey($key);$fields['cleanupResult']=[RegistryDiagnosis]::RegDeleteKeyEx([IntPtr]::new(-2147483647),'Software\EveryoneCodeT044ContextProbe',0x100,0)}
$fields | ConvertTo-Json | Set-Content -LiteralPath $OutputPath -Encoding utf8