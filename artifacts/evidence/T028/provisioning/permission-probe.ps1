param([Parameter(Mandatory=$true)][string]$Root,[Parameter(Mandatory=$true)][string]$Evidence)
$ErrorActionPreference='Stop'
$absolute=[IO.Path]::GetFullPath($Root)
if(!$absolute.StartsWith('C:\Users\hdl\EveryoneCode-T028\samples-',[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $absolute) -ne 'generated'){throw 'Permission probe is limited to the isolated generated acceptance sample'}
$file=Join-Path $absolute 'lib/main.dart'
$acl=Get-Acl -LiteralPath $file
$sddl=$acl.Sddl
$beforeHash=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
$deny=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::ReadData,[Security.AccessControl.AccessControlType]::Deny)
try{
  $changed=Get-Acl -LiteralPath $file
  $changed.AddAccessRule($deny)
  Set-Acl -LiteralPath $file -AclObject $changed
  @{path=$file;at=[DateTime]::UtcNow.ToString('o');denied='ReadData';originalSddl=$sddl;originalSha256=$beforeHash} | ConvertTo-Json | Set-Content (Join-Path $Evidence 'permission-ready.json') -Encoding utf8
  for($i=0;$i -lt 250;$i++){if(Test-Path -LiteralPath (Join-Path $Evidence 'permission-probed.done')){break};Start-Sleep -Milliseconds 200}
}finally{
  $restored=[Security.AccessControl.FileSecurity]::new()
  $restored.SetSecurityDescriptorSddlForm($sddl)
  Set-Acl -LiteralPath $file -AclObject $restored
  $actualHash=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
  $actualSddl=(Get-Acl -LiteralPath $file).Sddl
  @{path=$file;at=[DateTime]::UtcNow.ToString('o');restored=($actualSddl -eq $sddl);sourceUnchanged=($actualHash -eq $beforeHash);sha256=$actualHash} | ConvertTo-Json | Set-Content (Join-Path $Evidence 'permission-restored.json') -Encoding utf8
}
