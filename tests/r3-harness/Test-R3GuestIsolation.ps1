#Requires -Version 5.1
<#
.SYNOPSIS
  Checks that a synthetic R3 guest has no network, no shared mounts, no credentials and no
  host-control interfaces. Returns one result object; it never changes the guest.

.DESCRIPTION
  -SandboxConfigPath checks the rendered Windows Sandbox (.wsb) file the harness is about to
  launch and labels the result 'configured' ('mocked' with -DryRun); the in-guest probes in
  R3GuestRunner.ps1 supply the evidence of what the guest could not do. With -DryRun alone it
  evaluates a mock guest description from the harness config; that result is labelled 'mocked'
  and is NOT evidence of isolation. With -VMName it reads Hyper-V configuration with read-only
  Get-* cmdlets and labels the result 'observed'. No real path has been run on any host yet.
#>
[CmdletBinding()]
param(
  [string]$VMName,
  [string[]]$AllowedDiskPaths = @(),
  [string]$AllowedOutputPipe,
  [bool]$BaseImageVerified = $false,
  [string]$SandboxConfigPath,
  [string]$ExpectedInputFolder,
  [string]$ExpectedOutputFolder,
  [switch]$DryRun,
  [object]$MockGuest
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function New-Control([object]$Passed, [string]$Detail) {
  [pscustomobject]@{ passed = $Passed; detail = $Detail.Substring(0, [Math]::Min(512, $Detail.Length)) }
}

# Windows Sandbox: checks the rendered .wsb file the harness is about to launch. The result is
# 'configured' (or 'mocked' in -DryRun): it proves what the guest was configured with, not what the
# guest could do. The in-guest negative probes provide that evidence.
if ($SandboxConfigPath) {
  $settings = New-Object Xml.XmlReaderSettings
  $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
  $settings.XmlResolver = $null
  $reader = [Xml.XmlReader]::Create($SandboxConfigPath, $settings)
  try { $document = New-Object Xml.XmlDocument; $document.Load($reader) } finally { $reader.Dispose() }
  $root = $document.DocumentElement
  function Get-Setting([string]$Name) { $node = $root.SelectSingleNode($Name); if ($node) { $node.InnerText.Trim() } else { $null } }
  $known = 'vGPU', 'Networking', 'AudioInput', 'VideoInput', 'PrinterRedirection', 'ClipboardRedirection', 'ProtectedClient', 'MemoryInMB', 'MappedFolders', 'LogonCommand'
  $unknown = @($root.ChildNodes | Where-Object { $_.NodeType -eq 'Element' -and $known -cnotcontains $_.Name } | ForEach-Object { $_.Name })

  $networking = Get-Setting 'Networking'
  $noNetwork = New-Control ($networking -ceq 'Disable') "configured: Networking=$networking"

  $expected = @(
    @{ host = $ExpectedInputFolder; guest = 'C:\r3\in'; readOnly = 'true' },
    @{ host = $ExpectedOutputFolder; guest = 'C:\r3\out'; readOnly = 'false' }
  )
  $mapped = @($root.SelectNodes('MappedFolders/MappedFolder'))
  $mappingOk = $root.Name -ceq 'Configuration' -and $mapped.Count -eq 2 -and $ExpectedInputFolder -and $ExpectedOutputFolder
  for ($i = 0; $mappingOk -and $i -lt 2; $i++) {
    $node = $mapped[$i]
    $hostFolder = $node.SelectSingleNode('HostFolder'); $guestFolder = $node.SelectSingleNode('SandboxFolder'); $readOnly = $node.SelectSingleNode('ReadOnly')
    $mappingOk = $hostFolder -and $guestFolder -and $readOnly -and
      ([IO.Path]::GetFullPath($hostFolder.InnerText.Trim()) -ieq [IO.Path]::GetFullPath($expected[$i].host)) -and
      ($guestFolder.InnerText.Trim() -ieq $expected[$i].guest) -and ($readOnly.InnerText.Trim() -ieq $expected[$i].readOnly)
  }
  $noSharedMounts = New-Control ([bool]$mappingOk) $(if ($mappingOk) { 'configured: only the two approved mapped folders: per-run input (read-only) and per-run output (writable, by design)' } else { "configured: mapped folders differ from the approved input/output pair ($($mapped.Count) mapped)" })
  $noCredentials = New-Control ([bool]$mappingOk) $(if ($mappingOk) { 'configured: no host profile or credential folder is mapped and none is passed; proven only by the in-guest credential probe' } else { 'configured: unexpected mapped folders could expose host credentials' })

  $command = Get-Setting 'LogonCommand/Command'
  $redirections = 'vGPU', 'AudioInput', 'VideoInput', 'PrinterRedirection', 'ClipboardRedirection' | Where-Object { (Get-Setting $_) -cne 'Disable' }
  $controlOk = (-not @($redirections).Count) -and (-not $unknown.Count) -and ($command -ceq 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\r3\in\R3GuestRunner.ps1')
  $noHostControl = New-Control $controlOk ('configured: not disabled=[' + (@($redirections) -join ',') + ']; unknown settings=[' + ($unknown -join ',') + ']; logon command ' + $(if ($command -ceq 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\r3\in\R3GuestRunner.ps1') { 'is the pinned guest runner' } else { 'is not the pinned guest runner' }))

  return [pscustomobject]@{
    evidence                = $(if ($DryRun) { 'mocked' } else { 'configured' })
    noNetwork               = $noNetwork
    noSharedMounts          = $noSharedMounts
    noCredentials           = $noCredentials
    noHostControlInterfaces = $noHostControl
  }
}

if ($DryRun) {
  if ($null -eq $MockGuest) { throw 'A mock guest description is required for -DryRun.' }
  $adapters = [int]$MockGuest.networkAdapters
  $mounts = [int]$MockGuest.sharedMounts
  $credentials = [bool]$MockGuest.credentialsPresent
  $interfaces = @($MockGuest.hostControlInterfaces | Where-Object { $_ })
  return [pscustomobject]@{
    evidence                = 'mocked'
    noNetwork               = New-Control ($adapters -eq 0) "mock: $adapters network adapter(s)"
    noSharedMounts          = New-Control ($mounts -eq 0) "mock: $mounts shared mount(s)"
    noCredentials           = New-Control (-not $credentials) "mock: credentialsPresent=$credentials"
    noHostControlInterfaces = New-Control ($interfaces.Count -eq 0) ("mock: interfaces=[" + ($interfaces -join ',') + ']')
  }
}

if (-not $VMName) { throw 'VMName is required outside -DryRun.' }
foreach ($command in 'Get-VM', 'Get-VMNetworkAdapter', 'Get-VMHardDiskDrive', 'Get-VMDvdDrive', 'Get-VMIntegrationService', 'Get-VMComPort') {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Hyper-V cmdlet $command is not available." }
}
$null = Get-VM -Name $VMName

$adapters = @(Get-VMNetworkAdapter -VMName $VMName)
$noNetwork = New-Control ($adapters.Count -eq 0) "observed: $($adapters.Count) network adapter(s)"

$problems = New-Object System.Collections.Generic.List[string]
$allowed = @($AllowedDiskPaths | ForEach-Object { [IO.Path]::GetFullPath($_).ToLowerInvariant() })
foreach ($disk in @(Get-VMHardDiskDrive -VMName $VMName)) {
  if ($null -ne $disk.DiskNumber) { $problems.Add('pass-through disk attached') }
  elseif (-not $disk.Path -or $allowed -notcontains [IO.Path]::GetFullPath($disk.Path).ToLowerInvariant()) { $problems.Add('unexpected virtual disk attached') }
}
if (@(Get-VMDvdDrive -VMName $VMName).Count) { $problems.Add('DVD drive attached') }
if ((Get-Command Get-VMAssignableDevice -ErrorAction SilentlyContinue) -and @(Get-VMAssignableDevice -VMName $VMName).Count) { $problems.Add('assigned host device') }
if ((Get-Command Get-VMFibreChannelHba -ErrorAction SilentlyContinue) -and @(Get-VMFibreChannelHba -VMName $VMName).Count) { $problems.Add('Fibre Channel adapter') }
$noSharedMounts = New-Control ($problems.Count -eq 0) ('observed: ' + $(if ($problems.Count) { $problems -join '; ' } else { 'only approved harness disks attached' }))

$noCredentials = New-Control $BaseImageVerified $(if ($BaseImageVerified) { 'observed: base image hash matches the config pin; no host credential is passed; guest content is not inspected' } else { 'base image hash was not verified' })

$enabled = @(Get-VMIntegrationService -VMName $VMName | Where-Object { $_.Enabled } | ForEach-Object { $_.Name })
# The only COM port allowed is COM1 on the harness's own per-run output pipe, which the host reads only.
$ports = @(Get-VMComPort -VMName $VMName | Where-Object { $_.Path })
$unexpectedPorts = @($ports | Where-Object { -not ($AllowedOutputPipe -and $_.Name -match '1$' -and $_.Path -ieq $AllowedOutputPipe) })
$controlDetail = 'observed: enabled integration services=[' + ($enabled -join ',') + "]; connected COM ports=$($ports.Count); unexpected COM ports=$($unexpectedPorts.Count)"
$noHostControl = New-Control (($enabled.Count -eq 0) -and ($unexpectedPorts.Count -eq 0)) $controlDetail

[pscustomobject]@{
  evidence                = 'observed'
  noNetwork               = $noNetwork
  noSharedMounts          = $noSharedMounts
  noCredentials           = $noCredentials
  noHostControlInterfaces = $noHostControl
}
