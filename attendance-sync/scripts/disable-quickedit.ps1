# Turns off QuickEdit mode for the console window this runs in (run-agent.bat
# calls it before starting the agent).
#
# Why: with QuickEdit on, a single click inside the console starts a text
# selection, and Windows then BLOCKS every program writing to that console
# until Enter/Esc is pressed. The agent's logging stalls, its timers never
# fire, and scheduled syncs silently stop (seen 2026-12-07 13:17-14:00).
# The console mode belongs to the window, so the change outlives this script.
$sig = @'
using System;
using System.Runtime.InteropServices;
public static class ConsoleQuickEdit {
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr GetStdHandle(int nStdHandle);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetConsoleMode(IntPtr h, out uint mode);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetConsoleMode(IntPtr h, uint mode);
  const uint ENABLE_QUICK_EDIT_MODE = 0x0040;
  const uint ENABLE_EXTENDED_FLAGS = 0x0080;
  public static bool Disable() {
    IntPtr h = GetStdHandle(-10); // STD_INPUT_HANDLE
    uint mode;
    if (!GetConsoleMode(h, out mode)) return false;
    mode &= ~ENABLE_QUICK_EDIT_MODE;
    mode |= ENABLE_EXTENDED_FLAGS;
    return SetConsoleMode(h, mode);
  }
}
'@
try {
  Add-Type -TypeDefinition $sig -ErrorAction Stop
  if ([ConsoleQuickEdit]::Disable()) { Write-Host 'QuickEdit disabled (clicking this window will not pause the agent).' }
  else { Write-Host 'Could not change console mode (no console?). Avoid clicking inside this window.' }
} catch {
  Write-Host "QuickEdit not changed: $($_.Exception.Message)"
}
