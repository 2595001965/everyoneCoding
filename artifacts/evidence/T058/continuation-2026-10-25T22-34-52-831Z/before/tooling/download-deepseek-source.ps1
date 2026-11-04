param([Parameter(Mandatory=$true)][string]$SourceUrl,[Parameter(Mandatory=$true)][string]$DestinationPath)
$ErrorActionPreference = 'Stop'
Invoke-WebRequest -Uri $SourceUrl -OutFile $DestinationPath -TimeoutSec 30
