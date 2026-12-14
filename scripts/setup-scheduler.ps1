# ──────────────────────────────────────────────────────────────────────
# setup-scheduler.ps1 - Register Windows Scheduled Task
# Weekly Friday 02:00 AM: run update-game.ps1
# ──────────────────────────────────────────────────────────────────────
param(
    [string]$RunTime = "02:00",
    [ValidateSet("Friday","Saturday","Sunday","Monday","Tuesday","Wednesday","Thursday","EveryDay")]
    [string]$DayOfWeek = "Friday"
)

$ErrorActionPreference = "Stop"

# Force UTF-8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptPath = Join-Path $PSScriptRoot "update-game.ps1"
$taskName = "XYZW-Game-AutoUpdate"
$taskDesc = "XYZW cocos2d game auto update: weekly $DayOfWeek $RunTime version check, APK extract, build, deploy"

Write-Host "===== Register XYZW Game Auto Update Scheduled Task ====="
Write-Host ""
Write-Host "TaskName: $taskName"
Write-Host "Script:   $scriptPath"
Write-Host "Trigger:  Weekly $DayOfWeek $RunTime"
Write-Host ""

# Check script exists
if (-not (Test-Path $scriptPath)) {
    Write-Error "Script not found: $scriptPath"
    exit 1
}

# Unregister old (if exists) - tolerates permission errors
$old = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($old) {
    Write-Host "Removing old task: $taskName"
    try {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    } catch {
        Write-Host "  (Unregister failed, will try -Force register)"
    }
}

# ── Create trigger ──
if ($DayOfWeek -eq "EveryDay") {
    $trigger = New-ScheduledTaskTrigger -Daily -At $RunTime
} else {
    [System.DayOfWeek]$dow = [System.DayOfWeek]::$DayOfWeek
    $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $dow -At $RunTime
}

# ── Action ──
$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$scriptPath`""

# ── Settings ──
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RestartCount 2 `
    -RestartInterval (New-TimeSpan -Minutes 10) `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 15) `
    -MultipleInstances IgnoreNew

# ── Principal ──
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest

# ── Register ──
Register-ScheduledTask `
    -TaskName $taskName `
    -Trigger $trigger `
    -Action $action `
    -Settings $settings `
    -Principal $principal `
    -Description $taskDesc `
    -Force

Write-Host ""
Write-Host "OK! Task registered."
Write-Host ""
Write-Host "Quick test (manually run once):"
Write-Host '  Start-ScheduledTask -TaskName "XYZW-Game-AutoUpdate"'
Write-Host ""
Write-Host "Check status:"
Write-Host '  Get-ScheduledTask -TaskName "XYZW-Game-AutoUpdate" | Format-List'
Write-Host ""
Write-Host "Unregister:"
Write-Host '  Unregister-ScheduledTask -TaskName "XYZW-Game-AutoUpdate" -Confirm:$false'
Write-Host ""
Write-Host "===== Done ====="
