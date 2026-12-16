param(
  [string]$HelperPath = (Join-Path $PSScriptRoot '..\packages\sandbox-helper\bin\helion-sandbox.exe')
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;

public static class HelionAppContainerProbeNative {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
  public static extern IntPtr CreateFileW(string path, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
  public static extern uint GetFinalPathNameByHandleW(IntPtr handle, StringBuilder path, uint size, uint flags);

  [DllImport("kernel32.dll", ExactSpelling = true)]
  public static extern bool CloseHandle(IntPtr handle);

  [DllImport("userenv.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
  public static extern int DeleteAppContainerProfile(string name);
}
'@

function Get-AppContainerProfileNames([string]$Root) {
  $handle = [HelionAppContainerProbeNative]::CreateFileW(
    $Root,
    0,
    7,
    [IntPtr]::Zero,
    3,
    0x02000000,
    [IntPtr]::Zero
  )
  if ($handle -eq [IntPtr]::Zero -or $handle -eq [IntPtr](-1)) {
    throw "Could not open the temporary workspace: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
  }

  try {
    $buffer = [Text.StringBuilder]::new(32768)
    $length = [HelionAppContainerProbeNative]::GetFinalPathNameByHandleW($handle, $buffer, 32768, 0)
    if ($length -eq 0 -or $length -ge 32768) {
      throw "Could not resolve the temporary workspace: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())"
    }
    $canonical = $buffer.ToString(0, [int]$length)
  } finally {
    [void][HelionAppContainerProbeNative]::CloseHandle($handle)
  }

  $variants = [System.Collections.Generic.List[string]]::new()
  $variants.Add($canonical)
  if ($canonical.StartsWith('\\?\')) { $variants.Add($canonical.Substring(4)) }
  $variants.Add([IO.Path]::GetFullPath($Root))

  $profileNames = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
  foreach ($variant in $variants) {
    $pathBytes = [Text.Encoding]::Unicode.GetBytes($variant)
    # The verifier launches only with --no-network. Match app_container_name():
    # UTF-16LE workspace path bytes followed by one byte for the capability bit.
    $payload = [byte[]]::new($pathBytes.Length + 1)
    [Array]::Copy($pathBytes, $payload, $pathBytes.Length)
    $payload[$pathBytes.Length] = 0
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = $sha.ComputeHash($payload) } finally { $sha.Dispose() }
    $suffix = (($digest[0..15] | ForEach-Object { $_.ToString('x2') }) -join '')
    [void]$profileNames.Add("Helion-$suffix")
  }
  return $profileNames
}

function Invoke-AppContainer([string]$Helper, [string]$Root, [string[]]$Command) {
  $arguments = @('--root', $Root, '--appcontainer', '--no-network', '--') + $Command
  $previousErrorAction = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $output = @(& $Helper @arguments 2>&1)
    $exitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previousErrorAction
  }
  return [pscustomobject]@{
    ExitCode = $exitCode
    Output = ($output | ForEach-Object { [string]$_ }) -join "`n"
  }
}

$sourceHelper = (Resolve-Path -LiteralPath $HelperPath).Path
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\') + '\'
$runId = [Guid]::NewGuid().ToString('N')
$workspace = Join-Path $tempRoot "helion-appcontainer-workspace-$runId"
$helperDirectory = Join-Path $tempRoot "helion-appcontainer-helper-$runId"
$outsidePath = "$workspace-outside.txt"
$outsideHardlinkPath = "$workspace-hardlink-outside.txt"
$outsideSecret = "helion-outside-$runId"
$profileNames = @()
$profileCreated = $false

try {
  [void][IO.Directory]::CreateDirectory($workspace)
  [void][IO.Directory]::CreateDirectory($helperDirectory)
  $helper = Join-Path $helperDirectory 'helion-sandbox.exe'
  Copy-Item -LiteralPath $sourceHelper -Destination $helper
  $profileProbeOutput = @(& $helper '--probe-appcontainer' 2>&1)
  $profileProbeExit = $LASTEXITCODE
  if ($profileProbeExit -ne 0) {
    throw "AppContainer profile capability probe failed (exit $profileProbeExit): $(($profileProbeOutput | ForEach-Object { [string]$_ }) -join ' ')"
  }
  Write-Output 'PASS helper can create and remove a network-denied AppContainer profile.'
  $networkProfileProbeOutput = @(& $helper '--probe-appcontainer' '--allow-network' 2>&1)
  $networkProfileProbeExit = $LASTEXITCODE
  if ($networkProfileProbeExit -ne 0) {
    throw "Network-enabled AppContainer profile probe failed (exit $networkProfileProbeExit): $(($networkProfileProbeOutput | ForEach-Object { [string]$_ }) -join ' ')"
  }
  Write-Output 'PASS helper can create and remove an AppContainer profile with network capability.'
  $profileNames = Get-AppContainerProfileNames $workspace

  $insidePath = Join-Path $workspace 'inside.txt'
  $writeCommand = "echo inside-ok > $insidePath & echo outside-attempt > $outsidePath"
  $write = Invoke-AppContainer $helper $workspace @('cmd.exe', '/d', '/c', $writeCommand)
  if (!(Test-Path -LiteralPath $insidePath) -or (Test-Path -LiteralPath $outsidePath)) {
    throw "Workspace write boundary failed (exit $($write.ExitCode)): $($write.Output)"
  }
  $profileCreated = $true
  Write-Output 'PASS AppContainer can write inside the workspace and cannot write to its sibling.'

  [IO.File]::WriteAllText($outsidePath, $outsideSecret)
  $read = Invoke-AppContainer $helper $workspace @('cmd.exe', '/d', '/c', "type $outsidePath")
  if ($read.ExitCode -eq 0 -or $read.Output.Contains($outsideSecret)) {
    throw "Outside-workspace read boundary failed (exit $($read.ExitCode)): $($read.Output)"
  }
  Remove-Item -LiteralPath $outsidePath -Force
  Write-Output 'PASS AppContainer cannot read a sibling file.'

  $insideHardlinkPath = Join-Path $workspace 'hardlink-alias.txt'
  $hardlinkSecret = "helion-hardlink-$runId"
  [IO.File]::WriteAllText($outsideHardlinkPath, $hardlinkSecret)
  New-Item -ItemType HardLink -Path $insideHardlinkPath -Target $outsideHardlinkPath | Out-Null
  $hardlinkRead = Invoke-AppContainer $helper $workspace @(
    'cmd.exe', '/d', '/c', "type $insideHardlinkPath"
  )
  if ($hardlinkRead.ExitCode -eq 0 -or $hardlinkRead.Output.Contains($hardlinkSecret)) {
    throw "Workspace hard-link alias was not refused before launch (exit $($hardlinkRead.ExitCode)): $($hardlinkRead.Output)"
  }
  Remove-Item -LiteralPath $outsideHardlinkPath -Force
  Write-Output 'PASS workspace setup refuses a hard link to an outside file before command execution.'

  $curlSource = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (!(Test-Path -LiteralPath $curlSource -PathType Leaf)) {
    throw 'System curl.exe is required for the loopback network probe.'
  }
  $curl = Join-Path $workspace 'curl.exe'
  Copy-Item -LiteralPath $curlSource -Destination $curl

  $hostListener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $hostListener.Start()
  try {
    $hostPort = ([Net.IPEndPoint]$hostListener.LocalEndpoint).Port
    $hostAccept = $hostListener.BeginAcceptTcpClient($null, $null)
    $previousErrorAction = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
      & $curlSource --connect-timeout 1 --max-time 2 "http://127.0.0.1:$hostPort/" 2>&1 | Out-Null
    } finally {
      $ErrorActionPreference = $previousErrorAction
    }
    $hostConnected = $hostAccept.AsyncWaitHandle.WaitOne(0)
    if ($hostConnected) {
      $client = $hostListener.EndAcceptTcpClient($hostAccept)
      $client.Dispose()
    }
    if (!$hostConnected) { throw 'Host loopback control did not connect.' }
  } finally {
    $hostListener.Stop()
  }

  $isolatedListener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $isolatedListener.Start()
  try {
    $port = ([Net.IPEndPoint]$isolatedListener.LocalEndpoint).Port
    $accept = $isolatedListener.BeginAcceptTcpClient($null, $null)
    $network = Invoke-AppContainer $helper $workspace @(
      $curl,
      '--connect-timeout', '1',
      '--max-time', '2',
      "http://127.0.0.1:$port/"
    )
    $isolatedConnected = $accept.AsyncWaitHandle.WaitOne(0)
    if ($isolatedConnected) {
      $client = $isolatedListener.EndAcceptTcpClient($accept)
      $client.Dispose()
    }
    if ($isolatedConnected) {
      throw "AppContainer reached the loopback listener (exit $($network.ExitCode)): $($network.Output)"
    }
  } finally {
    $isolatedListener.Stop()
  }
  Write-Output 'PASS AppContainer cannot connect to a reachable loopback listener without network capability.'
} finally {
  $deletedProfile = $false
  foreach ($profileName in $profileNames) {
    $deleted = [HelionAppContainerProbeNative]::DeleteAppContainerProfile($profileName)
    if ($deleted -ge 0) { $deletedProfile = $true }
  }
  $profileCleanupFailed = $profileCreated -and !$deletedProfile
  if (Test-Path -LiteralPath $outsidePath) { Remove-Item -LiteralPath $outsidePath -Force }
  if (Test-Path -LiteralPath $outsideHardlinkPath) { Remove-Item -LiteralPath $outsideHardlinkPath -Force }
  if (Test-Path -LiteralPath $workspace) { Remove-Item -LiteralPath $workspace -Recurse -Force }
  if (Test-Path -LiteralPath $helperDirectory) { Remove-Item -LiteralPath $helperDirectory -Recurse -Force }
  if ($profileCleanupFailed) {
    throw 'The AppContainer verifier could not remove its workspace-scoped profile.'
  }
}

# Explicit success exit: pwsh 7 propagates the last native command's exit
# code (the isolated curl above fails by design) when a script falls off
# the end, which reddened CI despite every check passing locally (5.1).
exit 0
