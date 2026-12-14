# ──────────────────────────────────────────────────────────────────────
# update-game.ps1 - XYZW Cocos2d Game Auto Update (PS5 compatible)
# Schedule: Weekly Friday 02:00 AM (Windows Task Scheduler)
# Flow: version check -> APK extract -> build -> deploy
# ──────────────────────────────────────────────────────────────────────
param(
    [switch]$Force,
    [switch]$SkipDeploy,
    [string]$ApkDir = "$env:USERPROFILE\Downloads",
    [string]$StateFile = "",
    [string]$ProjectRoot = ""
)

$ErrorActionPreference = "Stop"

# Force UTF-8 output (PS5 default is GBK on Chinese Windows)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

# ──────────────────────────────────────────────────────────────────────
# Paths
# ──────────────────────────────────────────────────────────────────────
if (-not $ProjectRoot) {
    $ProjectRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
}
if (-not $StateFile) {
    $StateFile = Join-Path $ProjectRoot "scripts\state.json"
}
$GameDir = Join-Path $ProjectRoot "public\game"
$ExtractScript = Join-Path $ProjectRoot "scripts\extract-game.py"
$LogDir = Join-Path $ProjectRoot "scripts\logs"
$NotifyFile = Join-Path $env:USERPROFILE "Desktop\xyzw-update-available.txt"

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# ──────────────────────────────────────────────────────────────────────
# Logging
# ──────────────────────────────────────────────────────────────────────
function Write-Log {
    param([string]$Level, [string]$Msg)
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    $line = "[$ts] [$Level] $Msg"
    Write-Host $line
    $logPath = Join-Path $LogDir ("update-" + (Get-Date -Format 'yyyyMMdd') + ".log")
    $line | Out-File -Append -FilePath $logPath -Encoding utf8
}

# ──────────────────────────────────────────────────────────────────────
# Step 1: Env check
# ──────────────────────────────────────────────────────────────────────
Write-Log "INFO" "===== XYZW Game Auto Update Start ====="
Write-Log "INFO" "Project: $ProjectRoot"
Write-Log "INFO" "Force=$Force, SkipDeploy=$SkipDeploy"

$missing = @()
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { $missing += "python" }
if (-not (Get-Command node -ErrorAction SilentlyContinue))  { $missing += "node" }
if (-not (Get-Command npx -ErrorAction SilentlyContinue))  { $missing += "npx" }
if ($missing.Count -gt 0) {
    Write-Log "ERROR" "Missing deps: $($missing -join ', ')"
    exit 1
}

# ──────────────────────────────────────────────────────────────────────
# Step 2: Load state
# ──────────────────────────────────────────────────────────────────────
$state = @{
    battleVersion = "unknown"
    dataBundleVer = "unknown"
    lastCheckedAt = $null
    lastUpdatedAt = $null
    pendingUpdate = $false
    pendingSince = $null
    deployVersion = ""
}

if (Test-Path $StateFile) {
    try {
        $state = (Get-Content $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json)
        Write-Log "INFO" "Last known: battle=$($state.battleVersion), bundle=$($state.dataBundleVer)"
    } catch {
        Write-Log "WARN" "State file corrupted, re-init: $_"
    }
} else {
    Write-Log "INFO" "First run, initializing state"
}

# ──────────────────────────────────────────────────────────────────────
# Step 3: Query server for latest version
# ──────────────────────────────────────────────────────────────────────
function Get-ServerVersion {
    $url = 'https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=0.32.0'
    try {
        $resp = Invoke-RestMethod -Uri $url -TimeoutSec 10 -ErrorAction Stop
        return @{
            battleVersion = $resp.body.battleVersion
            dataBundleVer = $resp.body.dataBundleVer
            success = $true
        }
    } catch {
        Write-Log "WARN" "manifest failed: $_"
        return @{ success = $false }
    }
}

Write-Log "INFO" "Querying game server version..."
$manifest = Get-ServerVersion

if (-not $manifest.success) {
    Write-Log "WARN" "manifest down, trying data/version.json fallback"
    try {
        $dv = Invoke-RestMethod -Uri 'https://xxz-xyzw-res.hortorgames.com/data/version.json' -TimeoutSec 8 -ErrorAction Stop
        $manifest = @{
            battleVersion = $state.battleVersion
            dataBundleVer = $dv.version
            success = $true
            fallback = $true
        }
        Write-Log "INFO" "Fallback data/version.json: $($dv.version)"
    } catch {
        Write-Log "ERROR" "All version APIs down, exiting"
        exit 2
    }
}

$state.lastCheckedAt = (Get-Date).ToString("o")
Write-Log "INFO" "Server: battle=$($manifest.battleVersion), bundle=$($manifest.dataBundleVer)"

# ──────────────────────────────────────────────────────────────────────
# Step 4: Compare versions
# ──────────────────────────────────────────────────────────────────────
$hasNewVersion = $false
if ($Force) {
    Write-Log "INFO" "Force mode, skip compare"
    $hasNewVersion = $true
} elseif ($state.battleVersion -eq "unknown") {
    Write-Log "INFO" "First check, treating as new version"
    $hasNewVersion = $true
} elseif ($state.battleVersion -ne $manifest.battleVersion) {
    Write-Log "INFO" "NEW VERSION! $($state.battleVersion) -> $($manifest.battleVersion)"
    $hasNewVersion = $true
}

if (-not $hasNewVersion -and -not $state.pendingUpdate) {
    Write-Log "INFO" "No change ($($manifest.battleVersion)), skip"
    $state | ConvertTo-Json -Depth 5 | Set-Content $StateFile -Encoding utf8
    Write-Log "INFO" "Done"
    exit 0
}

# ──────────────────────────────────────────────────────────────────────
# Step 5: Find APK
# ──────────────────────────────────────────────────────────────────────
Write-Log "INFO" "Scanning for APK in: $ApkDir"

$apk = $null
if (Test-Path $ApkDir) {
    $apk = Get-ChildItem -Path $ApkDir -Filter "*.apk" -File |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
}

if (-not $apk) {
    $desktopApk = Join-Path $env:USERPROFILE "Desktop\xyzw-latest.apk"
    if (Test-Path $desktopApk) {
        $apk = Get-Item $desktopApk
    }
}

# ── No APK -> wait mode ──
if (-not $apk) {
    Write-Log "WARN" "No APK found, entering wait mode"

    $state.pendingUpdate = $true
    if (-not $state.pendingSince) {
        $state.pendingSince = (Get-Date).ToString("o")
    }
    $state.battleVersion = $manifest.battleVersion
    $state.dataBundleVer = $manifest.dataBundleVer
    $state | ConvertTo-Json -Depth 5 | Set-Content $StateFile -Encoding utf8

    # Desktop notification
    $notifyContent = @"
XYZW Game Update Available!

Latest battleVersion: $($manifest.battleVersion)
Last deployed version: $($state.deployVersion)

Please download the latest APK and put it in:
$ApkDir

Next script run will auto-detect and extract.
State: $StateFile
"@
    $notifyContent | Set-Content $NotifyFile -Encoding utf8

    # Popup (may fail in non-interactive scheduled task, ignore)
    try {
        Add-Type -AssemblyName PresentationFramework
        Add-Type -AssemblyName PresentationCore
        [System.Windows.MessageBox]::Show(
            "XYZW has new version! battelVersion=$($manifest.battleVersion)`nPlease put latest APK in: $ApkDir",
            "XYZW Game Update",
            [System.Windows.MessageBoxButton]::OK,
            [System.Windows.MessageBoxImage]::Information
        ) | Out-Null
    } catch {}

    Write-Log "INFO" "Notification written: $NotifyFile"
    Write-Log "INFO" "Exit - waiting for APK to appear"
    exit 0
}

$apkSize = [math]::Round($apk.Length / 1MB, 1)
Write-Log "INFO" "Found APK: $($apk.FullName) ($apkSize MB)"

# ── APK 大小完整性校验(QQ 文件传输会静默截断大文件) ──
$MIN_EXPECTED_MB = 400  # XYZW APK 正常 ~477MB
if ($apkSize -lt $MIN_EXPECTED_MB) {
    Write-Log "ERROR" "APK 大小异常: $apkSize MB < 预期 ${MIN_EXPECTED_MB}MB,文件可能下载不完整!"
    Write-Log "ERROR" "QQ 文件传输对大文件有静默截断问题,请换渠道下载(TapTap 桌面版/浏览器直下)"
    Write-Log "WARN" "记录 pending,等完整 APK 出现"
    $state.pendingUpdate = $true
    $state.pendingSince = (Get-Date).ToString("o")
    $state.battleVersion = $manifest.battleVersion
    $state.dataBundleVer = $manifest.dataBundleVer
    $state | ConvertTo-Json -Depth 5 | Set-Content $StateFile -Encoding utf8
    exit 6
}

# ──────────────────────────────────────────────────────────────────────
# Step 6: Extract cocos2d Web resources
# ──────────────────────────────────────────────────────────────────────
Write-Log "INFO" "Running extract script..."

$extractLog = python $ExtractScript $apk.FullName $GameDir $manifest.battleVersion 2>&1
$extractLog | Out-File -FilePath (Join-Path $LogDir ("extract-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".log")) -Encoding utf8

if ($LASTEXITCODE -ne 0) {
    Write-Log "ERROR" "Python extract failed (exit=$LASTEXITCODE)"
    Write-Log "ERROR" "$extractLog"
    exit 3
}
Write-Log "INFO" "Extract done"

# ──────────────────────────────────────────────────────────────────────
# Step 7+8: Build + Deploy
# ──────────────────────────────────────────────────────────────────────
if (-not $SkipDeploy) {
    Write-Log "INFO" "Building (vite build)..."
    Push-Location $ProjectRoot
    try {
        $buildOut = npx.cmd vite build 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Log "ERROR" "Build failed"
            Write-Log "ERROR" "$buildOut"
            Pop-Location
            exit 4
        }
        Write-Log "INFO" "Build OK"
    } finally {
        Pop-Location
    }

    Write-Log "INFO" "Deploying to Cloudflare Pages..."
    Push-Location $ProjectRoot
    try {
        $deployOut = npx.cmd wrangler pages deploy dist --project-name=xyzw-web-helper --branch main 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Log "ERROR" "Deploy failed"
            Write-Log "ERROR" "$deployOut"
            Pop-Location
            exit 5
        }
        Write-Log "INFO" "Deploy OK!"
        foreach ($line in $deployOut) {
            if ($line -match 'https://[a-z0-9-]+\.xyzw-web-helper-6ih\.pages\.dev') {
                Write-Log "INFO" "Deploy URL: $($Matches[0])"
            }
        }
    } finally {
        Pop-Location
    }
}

# ──────────────────────────────────────────────────────────────────────
# Step 9: Update state + cleanup
# ──────────────────────────────────────────────────────────────────────
$state.battleVersion = $manifest.battleVersion
$state.dataBundleVer = $manifest.dataBundleVer
$state.lastUpdatedAt = (Get-Date).ToString("o")
$state.pendingUpdate = $false
$state.pendingSince = $null

try {
    $gdFile = Get-ChildItem "$GameDir\game-defines.*.js" | Select-Object -First 1
    if ($gdFile) {
        $gd = Get-Content $gdFile.FullName -Raw -Encoding UTF8
        # Extract CODE_VERSION value
        $idx = $gd.IndexOf('CODE_VERSION')
        if ($idx -ge 0) {
            $rest = $gd.Substring($idx + 'CODE_VERSION'.Length)
            $eqIdx = $rest.IndexOf('=')
            if ($eqIdx -ge 0) {
                $afterEq = $rest.Substring($eqIdx + 1).Trim()
                $quote = $afterEq.Substring(0, 1)
                $endQuote = $afterEq.IndexOf($quote, 1)
                if ($endQuote -gt 1) {
                    $state.deployVersion = $afterEq.Substring(1, $endQuote - 1)
                }
            }
        }
    }
} catch {}

$state | ConvertTo-Json -Depth 5 | Set-Content $StateFile -Encoding utf8

if (Test-Path $NotifyFile) {
    Remove-Item $NotifyFile -Force
}

Write-Log "INFO" "DONE! battleVersion=$($manifest.battleVersion)"
Write-Log "INFO" "===== End ====="
