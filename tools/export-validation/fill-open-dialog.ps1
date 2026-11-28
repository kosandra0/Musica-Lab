# Fills the Windows "Open" dialog of ONE process (the validation app) with a file path and presses Open.
# Used by tauri-run.mjs because the desktop app opens MIDI files through the native dialog (there is no HTML file input on desktop).
# usage: powershell -NoProfile -ExecutionPolicy Bypass -File fill-open-dialog.ps1 -Path <file> -ProcessId <pid> [-Title Open]
param([string]$Path, [int]$ProcessId, [string]$Title = 'Open')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
if (-not ('W32' -as [type])) { Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class W32 { [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l); [DllImport("user32.dll")] public static extern IntPtr PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }' }
$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]
$cond = New-Object System.Windows.Automation.AndCondition((New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $Title)), (New-Object System.Windows.Automation.PropertyCondition($AE::ProcessIdProperty, $ProcessId)))
$dlg = $null
for ($i = 0; $i -lt 40 -and -not $dlg; $i++) {
  $dlg = $AE::RootElement.FindFirst($TS::Children, $cond)
  if (-not $dlg) { foreach ($w in $AE::RootElement.FindAll($TS::Children, (New-Object System.Windows.Automation.PropertyCondition($AE::ProcessIdProperty, $ProcessId)))) { $d = $w.FindFirst($TS::Children, (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $Title))); if ($d) { $dlg = $d; break } } }
  if (-not $dlg) { Start-Sleep -Milliseconds 250 }
}
if (-not $dlg) { 'dialog not found'; exit 1 }
$all = $dlg.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
$edit = $all | Where-Object { $_.Current.AutomationId -eq '1148' -and $_.Current.ClassName -eq 'Edit' } | Select-Object -First 1
$ok = $all | Where-Object { $_.Current.AutomationId -eq '1' -and $_.Current.ClassName -eq 'Button' } | Select-Object -First 1
if (-not $edit -or -not $ok) { 'dialog controls not found'; exit 1 }
[W32]::SendMessage([IntPtr]$edit.Current.NativeWindowHandle, 0x000C, [IntPtr]::Zero, $Path) | Out-Null   # WM_SETTEXT
Start-Sleep -Milliseconds 300
[W32]::PostMessage([IntPtr]$ok.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null   # BM_CLICK
'filled'
