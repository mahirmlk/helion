param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('cli', 'external-binaries', 'verify')]
  [string]$Phase
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$thumbprint = ($env:WINDOWS_CERTIFICATE_THUMBPRINT -replace '\s', '').ToUpperInvariant()
$timestampUrl = 'http://timestamp.digicert.com'

if ($thumbprint -notmatch '^[A-F0-9]{40}$') {
  throw 'WINDOWS_CERTIFICATE_THUMBPRINT must contain a 40-character SHA-1 thumbprint.'
}

$signTool = Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
if ([string]::IsNullOrWhiteSpace($signTool)) {
  $kitsDirectory = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
  if (Test-Path -LiteralPath $kitsDirectory) {
    $signTool = Get-ChildItem -LiteralPath $kitsDirectory -Directory |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
      Where-Object { Test-Path -LiteralPath $_ } |
      Select-Object -First 1
  }
}
if ([string]::IsNullOrWhiteSpace($signTool) -or -not (Test-Path -LiteralPath $signTool)) {
  throw 'Windows SDK signtool.exe was not found.'
}

$externalBinaryPaths = @(
  (Join-Path $repoRoot 'apps\desktop\src-tauri\bin\helion-x86_64-pc-windows-msvc.exe'),
  (Join-Path $repoRoot 'apps\desktop\src-tauri\bin\helion-sandbox-x86_64-pc-windows-msvc.exe'),
  (Join-Path $repoRoot 'packages\sandbox-helper\bin\helion-sandbox.exe')
)
$cliBinaryPath = Join-Path $repoRoot 'dist\helion.exe'
$cliHelperPath = Join-Path $repoRoot 'dist\helion-sandbox.exe'
$applicationPath = Join-Path $repoRoot 'apps\desktop\src-tauri\target\release\helion-desktop.exe'
$bundleRoot = Join-Path $repoRoot 'apps\desktop\src-tauri\target\release\bundle'
$installerPaths = @(
  Get-ChildItem -LiteralPath (Join-Path $bundleRoot 'nsis') -Filter '*-setup.exe' -File |
    ForEach-Object FullName
  Get-ChildItem -LiteralPath (Join-Path $bundleRoot 'msi') -Filter '*.msi' -File |
    ForEach-Object FullName
)

switch ($Phase) {
  'cli' {
    foreach ($file in @($cliBinaryPath, $cliHelperPath)) {
      if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Required CLI executable is missing: $file"
      }
      & $signTool sign /sha1 $thumbprint /fd SHA256 /tr $timestampUrl /td SHA256 /v $file
      if ($LASTEXITCODE -ne 0) {
        throw "signtool failed to sign the CLI package executable: $file (exit $LASTEXITCODE)."
      }
    }
  }
  'external-binaries' {
    foreach ($file in $externalBinaryPaths) {
      if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Required Windows executable is missing: $file"
      }
      & $signTool sign /sha1 $thumbprint /fd SHA256 /tr $timestampUrl /td SHA256 /v $file
      if ($LASTEXITCODE -ne 0) {
        throw "signtool failed to sign $file (exit $LASTEXITCODE)."
      }
    }
  }
  'verify' {
    if ($installerPaths.Count -ne 2) {
      throw "Expected one NSIS installer and one MSI; found $($installerPaths.Count)."
    }
    foreach ($file in @($applicationPath, $cliBinaryPath, $cliHelperPath) + @($externalBinaryPaths) + @($installerPaths)) {
      if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Required signed artifact is missing: $file"
      }
      $signature = Get-AuthenticodeSignature -LiteralPath $file
      $actualThumbprint = $signature.SignerCertificate.Thumbprint
      if ($signature.Status -ne 'Valid' -or $actualThumbprint -ne $thumbprint) {
        throw "Artifact signature is not valid or uses an unexpected certificate: $file ($($signature.Status), $actualThumbprint)"
      }
    }
  }
}
