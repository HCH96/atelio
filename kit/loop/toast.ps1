param([string]$Kind, [string]$Title, [string]$Body, [string]$Folder)
# 작업 표시줄 옆에 윈도우 알림을 하나 띄우고 끝낸다.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = if ($Kind -eq 'stopped') { [System.Drawing.SystemIcons]::Warning } else { [System.Drawing.SystemIcons]::Information }
$icon.Text = 'atelio-kit'
$icon.Visible = $true
if (-not $Body) { $Body = ' ' }
$icon.ShowBalloonTip(8000, $Title, $Body, [System.Windows.Forms.ToolTipIcon]::None)
Start-Sleep -Seconds 9
$icon.Dispose()
