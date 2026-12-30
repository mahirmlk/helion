$ErrorActionPreference = 'Stop'

function Invoke-SmokeProcess {
  param(
    [Parameter(Mandatory)][string]$FilePath,
    [Parameter(Mandatory)][string[]]$Arguments,
    [Parameter(Mandatory)][int]$TimeoutMilliseconds,
    [Parameter(Mandatory)][string]$Label
  )

  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $FilePath
  $startInfo.UseShellExecute = $false
  $startInfo.CreateNoWindow = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $startInfo.EnvironmentVariables['TEMP'] = $env:RUNNER_TEMP
  $startInfo.EnvironmentVariables['TMP'] = $env:RUNNER_TEMP
  foreach ($argument in $Arguments) {
    [void]$startInfo.ArgumentList.Add($argument)
  }

  $process = [System.Diagnostics.Process]::new()
  $process.StartInfo = $startInfo
  try {
    if (-not $process.Start()) {
      throw "Could not start $Label."
    }
    $stdoutTask = $process.StandardOutput.ReadToEndAsync()
    $stderrTask = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit($TimeoutMilliseconds)) {
      try { $process.Kill($true) } catch { }
      if (-not $process.WaitForExit(5000)) {
        throw "$Label timed out after $TimeoutMilliseconds ms and process $($process.Id) did not stop."
      }
      throw "$Label timed out after $TimeoutMilliseconds ms."
    }
    $process.WaitForExit()
    $output = @($stdoutTask.GetAwaiter().GetResult(), $stderrTask.GetAwaiter().GetResult()) |
      Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    return [pscustomobject]@{
      ExitCode = $process.ExitCode
      Output = ($output -join [Environment]::NewLine).Trim()
    }
  } finally {
    $process.Dispose()
  }
}

function Assert-RemovedSoon {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][string]$Label,
    [int]$TimeoutSeconds = 15
  )
  # Uninstallers delete the main executable asynchronously (and AV scanners
  # can hold fresh binaries briefly), so poll instead of asserting instantly.
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  while (Test-Path -LiteralPath $Path) {
    if ([DateTime]::UtcNow -ge $deadline) { throw $Label }
    Start-Sleep -Milliseconds 100
  }
}

if ([string]::IsNullOrWhiteSpace($env:RUNNER_TEMP)) {
  throw 'RUNNER_TEMP is required so the installer uses a disposable location.'
}

$bundleDirectory = [System.IO.Path]::GetFullPath(
  (Join-Path $PSScriptRoot '..\apps\desktop\src-tauri\target\release\bundle\nsis')
)
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$cliVersion = (Get-Content (Join-Path $repoRoot 'packages\cli\package.json') -Raw | ConvertFrom-Json).version
$desktopVersion = (Get-Content (Join-Path $repoRoot 'apps\desktop\src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
if ([string]::IsNullOrWhiteSpace($cliVersion) -or $cliVersion -ne $desktopVersion) {
  throw "CLI and Desktop versions must match before packaging (CLI: $cliVersion, Desktop: $desktopVersion)."
}

$installer = Get-ChildItem -LiteralPath $bundleDirectory -Filter '*-setup.exe' -File |
  Select-Object -First 1
if ($null -eq $installer) {
  throw "No NSIS installer found in $bundleDirectory"
}

$installDirectory = [System.IO.Path]::GetFullPath((Join-Path $env:RUNNER_TEMP 'helion-nsis-smoke'))
$runnerTemp = [System.IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
if (-not $installDirectory.StartsWith($runnerTemp, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'The NSIS smoke install path must remain inside RUNNER_TEMP.'
}
$runnerTempDirectory = Get-Item -LiteralPath $runnerTemp.TrimEnd('\') -Force
if (-not $runnerTempDirectory.PSIsContainer -or ($runnerTempDirectory.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw 'RUNNER_TEMP must be an existing directory and must not be a reparse point.'
}
if (Test-Path -LiteralPath $installDirectory) {
  throw "Refusing to overwrite existing smoke directory: $installDirectory"
}

$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Helion'
if (Test-Path $uninstallKey) {
  throw 'Refusing to run the installer because a Helion installation is already registered.'
}

$desktopShortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Helion.lnk'
$startMenuShortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Helion.lnk'
$startMenuFolderShortcut = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Helion\Helion.lnk'
foreach ($shortcut in @($desktopShortcut, $startMenuShortcut, $startMenuFolderShortcut)) {
  if (Test-Path -LiteralPath $shortcut) {
    throw "Refusing to overwrite existing shortcut: $shortcut"
  }
}

$installationMayExist = $false
try {
  $installationMayExist = $true
  Write-Output "Installing NSIS package into the disposable smoke directory."
  $install = Invoke-SmokeProcess -FilePath $installer.FullName -Arguments @('/S', "/D=$installDirectory") -TimeoutMilliseconds 120000 -Label 'NSIS installer'
  if ($install.ExitCode -ne 0) {
    throw "NSIS installer exited with code $($install.ExitCode): $($install.Output)"
  }
  Write-Output 'NSIS installer completed.'

  $desktopExecutable = Join-Path $installDirectory 'helion-desktop.exe'
  $sidecarExecutable = Join-Path $installDirectory 'helion.exe'
  $sandboxHelper = Join-Path $installDirectory 'helion-sandbox.exe'
  $uninstaller = Join-Path $installDirectory 'uninstall.exe'
  foreach ($file in @($desktopExecutable, $sidecarExecutable, $sandboxHelper, $uninstaller)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
      throw "Installed package is missing $file"
    }
  }

  $sidecarVersion = Invoke-SmokeProcess -FilePath $sidecarExecutable -Arguments @('--version') -TimeoutMilliseconds 30000 -Label 'Installed CLI version smoke'
  if ($sidecarVersion.ExitCode -ne 0 -or $sidecarVersion.Output -ne $cliVersion) {
    throw "Installed CLI sidecar returned an unexpected version: $($sidecarVersion.Output)"
  }

  $sidecarSmoke = Invoke-SmokeProcess -FilePath 'node' -Arguments @((Join-Path $repoRoot 'scripts\smoke-sidecar.mjs'), $sidecarExecutable) -TimeoutMilliseconds 30000 -Label 'Installed CLI sidecar IPC smoke'
  if ($sidecarSmoke.ExitCode -ne 0 -or $sidecarSmoke.Output -notmatch 'first frame: session_start') {
    throw "Installed CLI sidecar IPC smoke failed: $($sidecarSmoke.Output)"
  }

  $helperOutput = Invoke-SmokeProcess -FilePath $sandboxHelper -Arguments @('--root', $installDirectory, '--appcontainer', '--no-network', '--', 'cmd.exe', '/d', '/s', '/c', 'echo helion-sandbox-smoke') -TimeoutMilliseconds 30000 -Label 'Installed Windows sandbox helper smoke'
  if ($helperOutput.ExitCode -ne 0 -or $helperOutput.Output -notmatch 'helion-sandbox-smoke') {
    throw "Installed Windows sandbox helper smoke failed: $($helperOutput.Output)"
  }

  node (Join-Path $repoRoot 'scripts/smoke-installed-desktop.mjs') $installDirectory
  if ($LASTEXITCODE -ne 0) { throw 'Installed NSIS desktop check failed.' }
  $uninstall = Invoke-SmokeProcess -FilePath $uninstaller -Arguments @('/S') -TimeoutMilliseconds 120000 -Label 'NSIS uninstaller'
  if ($uninstall.ExitCode -ne 0) {
    throw "NSIS uninstaller exited with code $($uninstall.ExitCode): $($uninstall.Output)"
  }
  Write-Output 'NSIS uninstaller completed.'
  $installationMayExist = $false

  Assert-RemovedSoon -Path $desktopExecutable -Label 'Uninstall left the Desktop executable behind.'
  Assert-RemovedSoon -Path $sidecarExecutable -Label 'Uninstall left the CLI sidecar behind.'
  Assert-RemovedSoon -Path $sandboxHelper -Label 'Uninstall left the Windows sandbox helper behind.'
  if (Test-Path -LiteralPath $installDirectory) {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    $leftoverFiles = @()
    while ([DateTime]::UtcNow -lt $deadline) {
      $leftoverFiles = @(
        Get-ChildItem -LiteralPath $installDirectory -File -Force -Recurse -ErrorAction Stop
      )
      if ($leftoverFiles.Count -eq 0) { break }
      Start-Sleep -Milliseconds 100
    }
    if ($leftoverFiles.Count -gt 0) {
      throw "Uninstall left files in the install directory: $($leftoverFiles.FullName -join ', ')"
    }
  }
  Assert-RemovedSoon -Path $uninstallKey -Label 'Uninstall left the Add/Remove Programs entry behind.'
  foreach ($shortcut in @($desktopShortcut, $startMenuShortcut, $startMenuFolderShortcut)) {
    Assert-RemovedSoon -Path $shortcut -Label "Uninstall left a shortcut behind: $shortcut"
  }
} finally {
  if ($installationMayExist) {
    $uninstaller = Join-Path $installDirectory 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller -PathType Leaf) {
      try {
        $cleanup = Invoke-SmokeProcess -FilePath $uninstaller -Arguments @('/S') -TimeoutMilliseconds 120000 -Label 'NSIS cleanup uninstaller'
        if ($cleanup.ExitCode -ne 0) {
          Write-Warning "NSIS cleanup uninstaller exited with code $($cleanup.ExitCode): $($cleanup.Output)"
        }
      } catch {
        Write-Warning $_
      }
    }
  }
}
