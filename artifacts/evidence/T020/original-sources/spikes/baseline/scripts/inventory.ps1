param([string]$RepositoryRoot = (Resolve-Path "$PSScriptRoot/../../..").Path)
$ErrorActionPreference = 'Stop'
$evidenceRoot = Join-Path $PSScriptRoot '../evidence'
New-Item -ItemType Directory -Path $evidenceRoot -Force | Out-Null
$commandNames = @('node','npm','pnpm','git','flutter','dart','java','adb','sdkmanager','docker','psql','sqlite3','cl','xcodebuild','codesign')
$commands = foreach ($name in $commandNames) {
  $command = Get-Command $name -ErrorAction SilentlyContinue
  [ordered]@{name=$name; available=[bool]$command; path=$command.Source}
}
$environmentNames = @('ANDROID_HOME','ANDROID_SDK_ROOT','JAVA_HOME','FLUTTER_ROOT','BASELINE_POSTGRES_URL','DATABASE_URL','OPENAI_API_KEY','ANTHROPIC_API_KEY','DEEPSEEK_API_KEY','SMTP_HOST','GOOGLE_CLIENT_ID','GITHUB_CLIENT_ID','WECHAT_APP_ID','MACOS_RUNNER_URL')
$configured = foreach ($name in $environmentNames) {
  [ordered]@{name=$name; present=[bool][Environment]::GetEnvironmentVariable($name)}
}
$paths = @('C:\src\flutter','C:\flutter','F:\flutter',"$env:LOCALAPPDATA\Android\Sdk",'C:\Program Files\Android','C:\Program Files\Java','C:\Program Files\PostgreSQL')
$directories = foreach ($path in $paths) { [ordered]@{path=$path; exists=(Test-Path -LiteralPath $path)} }
$os = Get-CimInstance Win32_OperatingSystem
$gitOutput = & git -C $RepositoryRoot status --short --branch 2>&1 | Out-String
$gitExitCode = $LASTEXITCODE
$agentsPaths = @('F:\AGENTS.md','F:\code\AGENTS.md','F:\code\program\AGENTS.md', (Join-Path $RepositoryRoot 'AGENTS.md'))
$agents = foreach ($path in $agentsPaths) { [ordered]@{path=$path; exists=(Test-Path -LiteralPath $path)} }
$inventory = [ordered]@{
  observedAt=(Get-Date).ToUniversalTime().ToString('o'); timezone='Asia/Shanghai';
  repositoryRoot=$RepositoryRoot; os=[ordered]@{caption=$os.Caption;version=$os.Version;build=$os.BuildNumber;architecture=$os.OSArchitecture};
  versions=[ordered]@{node=(& node --version);npm=(& npm --version);pnpm=(& pnpm --version);git=(& git --version);powershell=$PSVersionTable.PSVersion.ToString()};
  git=[ordered]@{exitCode=$gitExitCode;output=$gitOutput.Trim()}; commands=$commands; configured=$configured; directories=$directories; ancestorAgents=$agents;
  postgresListeners=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq 5432 } | Select-Object LocalAddress,LocalPort);
  scope='Only PATH, named environment-variable presence, common SDK directories and local port 5432 checked. Private account/credential stores were not scanned.'
}
$inventory | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $evidenceRoot 'environment.json') -Encoding utf8
Write-Output 'Saved evidence/environment.json (credential values omitted)'
