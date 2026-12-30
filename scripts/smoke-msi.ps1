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
  # Uninstallers can defer deletion of locked fresh binaries, so poll
  # instead of asserting instantly after the uninstaller exits.
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  while (Test-Path -LiteralPath $Path) {
    if ([DateTime]::UtcNow -ge $deadline) { throw $Label }
    Start-Sleep -Milliseconds 100
  }
}

if ([string]::IsNullOrWhiteSpace($env:RUNNER_TEMP)) {
  throw 'RUNNER_TEMP is required so the MSI smoke uses a disposable location.'
}

$bundleDirectory = [System.IO.Path]::GetFullPath(
  (Join-Path $PSScriptRoot '..\apps\desktop\src-tauri\target\release\bundle\msi')
)
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$cliVersion = (Get-Content (Join-Path $repoRoot 'packages\cli\package.json') -Raw | ConvertFrom-Json).version
$desktopVersion = (Get-Content (Join-Path $repoRoot 'apps\desktop\src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
if ([string]::IsNullOrWhiteSpace($cliVersion) -or $cliVersion -ne $desktopVersion) {
  throw "CLI and Desktop versions must match before packaging (CLI: $cliVersion, Desktop: $desktopVersion)."
}

$msi = Get-ChildItem -LiteralPath $bundleDirectory -Filter '*.msi' -File |
  Select-Object -First 1
if ($null -eq $msi) {
  throw "No MSI installer found in $bundleDirectory"
}

$installerLog = [System.IO.Path]::GetFullPath((Join-Path $env:RUNNER_TEMP 'helion-msi-smoke-install.log'))
$runnerTemp = [System.IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
if (-not $installerLog.StartsWith($runnerTemp, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'The MSI smoke installer log path must remain inside RUNNER_TEMP.'
}
$runnerTempDirectory = Get-Item -LiteralPath $runnerTemp.TrimEnd('\') -Force
if (-not $runnerTempDirectory.PSIsContainer -or ($runnerTempDirectory.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw 'RUNNER_TEMP must be an existing directory and must not be a reparse point.'
}

$uninstallRoots = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)
$existingHelion = foreach ($root in $uninstallRoots) {
  if (Test-Path $root) {
    Get-ChildItem $root | ForEach-Object {
      $entry = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
      if ($entry.DisplayName -like 'Helion*') { $entry.DisplayName }
    }
  }
}
if (@($existingHelion).Count -gt 0) {
  throw "Refusing to run the MSI smoke because a Helion installation is already registered: $(@($existingHelion) -join ', ')"
}

$installerCom = $null
$database = $null
$view = $null
$record = $null
try {
  $installerCom = New-Object -ComObject WindowsInstaller.Installer
  $database = $installerCom.OpenDatabase($msi.FullName, 0)
  $view = $database.OpenView("SELECT Value FROM Property WHERE Property = 'ProductCode'")
  $view.Execute()
  $record = $view.Fetch()
  if ($null -eq $record -or [string]::IsNullOrWhiteSpace($record.StringData(1))) {
    throw 'Could not read ProductCode from the MSI Property table.'
  }
  $productCode = $record.StringData(1)
} finally {
  foreach ($comObject in @($record, $view, $database, $installerCom)) {
    if ($null -ne $comObject -and [Runtime.InteropServices.Marshal]::IsComObject($comObject)) {
      [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($comObject)
    }
  }
}

$installDirectory = $null
$desktopExecutable = $null
$sidecarExecutable = $null
$sandboxHelper = $null
$installationMayExist = $false
try {
  $installationMayExist = $true
  # Install at the default location, exactly as a user would: overriding
  # INSTALLDIR proved unreliable for this MSI on CI (exit 0, no files), so
  # the smoke discovers the real location from the registration instead.
  Write-Output 'Installing MSI package at its default location.'
  $install = Invoke-SmokeProcess -FilePath 'msiexec.exe' -Arguments @(
    '/i', $msi.FullName, '/qn', '/norestart', '/l*v', $installerLog
  ) -TimeoutMilliseconds 180000 -Label 'MSI installer'
  if ($install.ExitCode -notin @(0, 3010)) {
    $installLogOutput = if (Test-Path -LiteralPath $installerLog) { Get-Content -LiteralPath $installerLog -Tail 80 | Out-String } else { '' }
    throw "MSI install exited with code $($install.ExitCode): $($install.Output)`n$installLogOutput"
  }
  Write-Output "MSI installer completed (exit $($install.ExitCode))."

  $candidateDirectories = @()
  foreach ($root in $uninstallRoots) {
    $registrationPath = Join-Path $root $productCode
    if (Test-Path -LiteralPath $registrationPath) {
      $registered = Get-ItemProperty -LiteralPath $registrationPath -ErrorAction SilentlyContinue
      if ($registered -and -not [string]::IsNullOrWhiteSpace($registered.InstallLocation)) {
        $candidateDirectories += $registered.InstallLocation.TrimEnd('\')
      }
    }
  }
  $candidateDirectories += @(
    (Join-Path $env:ProgramFiles 'Helion'),
    (Join-Path ${env:ProgramFiles(x86)} 'Helion'),
    (Join-Path $env:LOCALAPPDATA 'Programs\Helion')
  )
  foreach ($candidate in $candidateDirectories) {
    if (Test-Path -LiteralPath (Join-Path $candidate 'helion-desktop.exe') -PathType Leaf) {
      $installDirectory = $candidate
      break
    }
  }
  if ($null -eq $installDirectory) {
    $installLogTail = if (Test-Path -LiteralPath $installerLog) { Get-Content -LiteralPath $installerLog -Tail 60 | Out-String } else { '(no installer log)' }
    $candidateReport = $candidateDirectories | ForEach-Object {
      "$_ exists=$(Test-Path -LiteralPath (Join-Path $_ 'helion-desktop.exe'))"
    }
    throw "Installed MSI package was not found in any candidate location (msiexec exit $($install.ExitCode)).`nCandidate locations:`n$($candidateReport -join "`n")`nInstaller log tail:`n$installLogTail"
  }
  Write-Output "Installed MSI found at $installDirectory."

  $desktopExecutable = Join-Path $installDirectory 'helion-desktop.exe'
  $sidecarExecutable = Join-Path $installDirectory 'helion.exe'
  $sandboxHelper = Join-Path $installDirectory 'helion-sandbox.exe'
  foreach ($file in @($desktopExecutable, $sidecarExecutable, $sandboxHelper)) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
      throw "Installed MSI package is missing $file"
    }
  }

  $sidecarVersion = Invoke-SmokeProcess -FilePath $sidecarExecutable -Arguments @('--version') -TimeoutMilliseconds 30000 -Label 'Installed CLI version smoke'
  if ($sidecarVersion.ExitCode -ne 0 -or $sidecarVersion.Output -ne $cliVersion) {
    throw "Installed MSI sidecar returned an unexpected version: $($sidecarVersion.Output)"
  }

  $sidecarSmoke = Invoke-SmokeProcess -FilePath 'node' -Arguments @((Join-Path $repoRoot 'scripts\smoke-sidecar.mjs'), $sidecarExecutable) -TimeoutMilliseconds 30000 -Label 'Installed CLI sidecar IPC smoke'
  if ($sidecarSmoke.ExitCode -ne 0 -or $sidecarSmoke.Output -notmatch 'first frame: session_start') {
    throw "Installed MSI sidecar IPC smoke failed: $($sidecarSmoke.Output)"
  }

  $helperOutput = Invoke-SmokeProcess -FilePath $sandboxHelper -Arguments @('--root', $installDirectory, '--appcontainer', '--no-network', '--', 'cmd.exe', '/d', '/s', '/c', 'echo helion-sandbox-smoke') -TimeoutMilliseconds 30000 -Label 'Installed Windows sandbox helper smoke'
  if ($helperOutput.ExitCode -ne 0 -or $helperOutput.Output -notmatch 'helion-sandbox-smoke') {
    throw "Installed Windows sandbox helper smoke failed: $($helperOutput.Output)"
  }
  node (Join-Path $repoRoot 'scripts/smoke-installed-desktop.mjs') $installDirectory
  if ($LASTEXITCODE -ne 0) { throw 'Installed MSI desktop check failed.' }
} finally {
  if ($installationMayExist) {
    $uninstall = Invoke-SmokeProcess -FilePath 'msiexec.exe' -Arguments @(
      '/x', $productCode, '/qn', '/norestart', '/l*v', (Join-Path $env:RUNNER_TEMP 'helion-msi-smoke-uninstall.log')
    ) -TimeoutMilliseconds 180000 -Label 'MSI uninstaller'
    if ($uninstall.ExitCode -notin @(0, 1605, 3010)) {
      throw "MSI uninstall exited with code $($uninstall.ExitCode): $($uninstall.Output)"
    }
    Write-Output 'MSI uninstaller completed.'
  }
}

foreach ($file in @($desktopExecutable, $sidecarExecutable, $sandboxHelper)) {
  if ($file) {
    Assert-RemovedSoon -Path $file -Label "MSI uninstall left an installed binary behind: $file"
  }
}
foreach ($root in $uninstallRoots) {
  if (Test-Path $root) {
    $productRegistration = Join-Path $root $productCode
    Assert-RemovedSoon -Path $productRegistration -Label "MSI uninstall left its product registration behind: $productRegistration"
    $remainingHelion = Get-ChildItem $root | ForEach-Object {
      $entry = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
      if ($entry.DisplayName -like 'Helion*') { $entry.DisplayName }
    }
    if (@($remainingHelion).Count -gt 0) {
      throw "MSI uninstall left a Helion uninstall entry behind: $(@($remainingHelion) -join ', ')"
    }
  }
}
if ($installDirectory -and (Test-Path -LiteralPath $installDirectory)) {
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
    throw "MSI uninstall left files in the install directory: $($leftoverFiles.FullName -join ', ')"
  }
  Assert-RemovedSoon -Path $installDirectory -Label "MSI uninstall left the install directory behind: $installDirectory"
}
