# Stores this repository's Servexa credentials for the Codex plugin in .codex/servexa.local.json and makes sure git ignores that file.
# The token is read from the clipboard and never printed. Run it from the root of the repository you will open in Codex:
#   powershell -ExecutionPolicy Bypass -File <path to plugin>\scripts\set-servexa-token.ps1 -BaseUrl "https://<your servexa>/api/v1"
# A docs token belongs to ONE Servexa application, so each repository has its own file.
param(
  [Parameter(Mandatory = $true)][string]$BaseUrl
)

$ErrorActionPreference = 'Stop'

$token = (Get-Clipboard -Raw)
if ($null -eq $token) { $token = '' }
$token = $token.Trim()
if (-not $token.StartsWith('sgt_')) {
  throw 'The clipboard does not hold a Servexa docs token (it must start with sgt_). Copy the token in Servexa first.'
}
if ($BaseUrl -notmatch '^https://|^http://(localhost|127\.0\.0\.1)([:/]|$)') {
  throw 'BaseUrl must start with https:// (plain http is only allowed for localhost).'
}

$dir = Join-Path (Get-Location) '.codex'
$file = Join-Path $dir 'servexa.local.json'
New-Item -ItemType Directory -Force $dir | Out-Null

$settings = [ordered]@{}
if (Test-Path $file) {
  (Get-Content $file -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $settings[$_.Name] = $_.Value }
}
$settings['SERVEXA_BASE_URL'] = $BaseUrl
$settings['SERVEXA_GUIDE_TOKEN'] = $token
$json = [pscustomobject]$settings | ConvertTo-Json -Depth 5
# UTF-8 without a byte-order mark, so every JSON reader accepts it.
[System.IO.File]::WriteAllText($file, $json + "`n", (New-Object System.Text.UTF8Encoding($false)))

$entry = '.codex/servexa.local.json'
$gitignore = Join-Path (Get-Location) '.gitignore'
$ignored = (Test-Path $gitignore) -and ((Get-Content $gitignore) -contains $entry)
if (-not $ignored) {
  $prefix = ''
  if ((Test-Path $gitignore) -and ((Get-Item $gitignore).Length -gt 0) -and -not (Get-Content $gitignore -Raw).EndsWith("`n")) { $prefix = "`n" }
  [System.IO.File]::AppendAllText($gitignore, "$prefix$entry`n", (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "Added $entry to .gitignore"
}

Write-Host "Saved SERVEXA_BASE_URL and SERVEXA_GUIDE_TOKEN to $file"
Write-Host 'Start a new Codex session in this repository, then run $servexa-status. Never commit that file.'
