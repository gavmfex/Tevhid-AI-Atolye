param([Parameter(Mandatory)][string] $Setup)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'First-launch check requires a fresh GitHub-hosted Windows runner.'
}
$install = Join-Path $env:RUNNER_TEMP 'studio-installed'
$documents = [Environment]::GetFolderPath('MyDocuments')
$workspace = Join-Path $documents 'Tevhid Oyun Atölyesi'
$state = Join-Path $workspace '.atolye-durum/runtime.json'
if (Test-Path -LiteralPath $workspace) { throw 'Windows runner already has a Studio workspace' }

$setupProcess = Start-Process -FilePath $Setup -ArgumentList '/S', '/NS', "/D=$install" -WindowStyle Hidden -Wait -PassThru
if ($setupProcess.ExitCode -ne 0) { throw 'Windows installer failed' }
$binary = Join-Path $install 'tevhid-atolyesi.exe'
if ((Get-Item -LiteralPath $binary).VersionInfo.ProductName -cne 'Tevhid AI Stüdyo') { throw 'Installed product name mismatch' }

$studio = Start-Process -FilePath $binary -WorkingDirectory $env:RUNNER_TEMP -WindowStyle Hidden -PassThru
try {
  $ready = $false
  $deadline = (Get-Date).AddSeconds(70)
  do {
    Start-Sleep -Seconds 2
    if ($studio.HasExited) { throw 'Studio exited before first launch completed' }
    if (Test-Path -LiteralPath $state) {
      try {
        $runtime = Get-Content -LiteralPath $state -Raw | ConvertFrom-Json
        $health = Invoke-RestMethod "$($runtime.origin)/health" -TimeoutSec 3
        $ready = $health.service -eq 'atolye'
      } catch {}
    }
  } while (!$ready -and (Get-Date) -lt $deadline)
  if (!$ready) { throw 'Installed Studio did not start its local service' }
  Write-Output 'Windows installer and application first launch passed in the fresh runner profile.'
} finally {
  if (!$studio.HasExited) {
    Start-Process -FilePath $binary -ArgumentList '--quit' -WindowStyle Hidden
    [void]$studio.WaitForExit(10000)
  }
}
