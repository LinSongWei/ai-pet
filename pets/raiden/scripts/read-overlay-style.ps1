param(
  [Parameter(Mandatory = $true)][long]$WindowHandle,
  [Parameter(Mandatory = $true)][uint32]$ExpectedProcessId
)
$ErrorActionPreference = 'Stop'

# Only query the exact test HWND owned by the calling Electron process.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class RaidenOverlayStyle {
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowLongW(IntPtr hwnd, int index);
}
'@
$owner = [uint32]0
$handle = [IntPtr]::new($WindowHandle)
$thread = [RaidenOverlayStyle]::GetWindowThreadProcessId($handle, [ref]$owner)
if (-not $thread -or $owner -ne $ExpectedProcessId) { throw 'Not the isolated test window.' }
$style = [RaidenOverlayStyle]::GetWindowLongW($handle, -20)
[pscustomobject]@{
  topmost = [bool]($style -band 0x00000008)
  transparent = [bool]($style -band 0x00000020)
  noActivate = [bool]($style -band 0x08000000)
} | ConvertTo-Json -Compress
