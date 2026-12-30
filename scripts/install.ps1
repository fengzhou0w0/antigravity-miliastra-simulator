# SPDX-License-Identifier: GPL-3.0-or-later
# Windows one-click installer for antigravity-miliastra-simulator -> ~/.gemini/config/plugins/miliastra-simulator
param(
    [switch]$SkipNpmInstall,
    [switch]$SkipUpstreamSync,
    [switch]$SkipToolbox,
    [string]$TargetDir = (Join-Path $HOME ".gemini\config\plugins\miliastra-simulator"),
    [string]$OfflineMirrorDir = $env:QXQY_OFFLINE_MIRROR_DIR
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

Write-Host "==> [1/6] Checking Node.js >= 22..." -ForegroundColor Cyan
$nodeVer = (node -v).TrimStart('v')
if ([int]($nodeVer.Split('.')[0]) -lt 22) {
    throw "Node.js v$nodeVer detected; Node.js v22+ is required."
}
Write-Host "    Node.js v$nodeVer OK." -ForegroundColor Green

if (-not $SkipNpmInstall) {
    $offlineTgz = @()
    if ($OfflineMirrorDir) {
        $packsDir = Join-Path $OfflineMirrorDir "upstream\npm-packs"
        if (Test-Path $packsDir) {
            $offlineTgz = Get-ChildItem -Path $packsDir -Filter "*.tgz" -File | Select-Object -ExpandProperty FullName
        }
    }
    if ($offlineTgz.Count -gt 0) {
        Write-Host "==> [2/6] Installing pinned runtime packages from local archive..." -ForegroundColor Cyan
        npm install -g --offline @offlineTgz
        if ($LASTEXITCODE -ne 0) { throw "Failed to install runtime packages from local archive." }
    } else {
        $runtimeSpecs = (node (Join-Path $RepoRoot "lib\runtime-lock.mjs") --specs).Trim()
        if (-not $runtimeSpecs) {
            throw "Failed to read pinned runtime versions from RUNTIME_LOCK.json."
        }
        Write-Host "==> [2/6] Installing pinned global runtime packages ($runtimeSpecs)..." -ForegroundColor Cyan
        npm install -g $runtimeSpecs.Split(' ')
        if ($LASTEXITCODE -ne 0) { throw "Failed to install pinned global runtime packages ($runtimeSpecs)." }
    }
} else {
    Write-Host "==> [2/6] Skipping global npm install (-SkipNpmInstall)." -ForegroundColor Yellow
}
Write-Host "    Checking runtime compatibility against RUNTIME_LOCK.json..." -ForegroundColor Cyan
node (Join-Path $RepoRoot "lib\runtime-lock.mjs") --check
if ($LASTEXITCODE -ne 0) { throw "Runtime compatibility check failed." }

if (-not $SkipUpstreamSync) {
    Write-Host "==> [3/6] Syncing upstream GPL-3.0 skills from duduk233..." -ForegroundColor Cyan
    if ($OfflineMirrorDir) {
        node (Join-Path $RepoRoot "scripts\sync-upstream-skills.mjs") --local-mirror "$OfflineMirrorDir"
    } else {
        node (Join-Path $RepoRoot "scripts\sync-upstream-skills.mjs")
    }
    if ($LASTEXITCODE -ne 0) { throw "Upstream skill sync failed." }
} else {
    Write-Host "==> [3/6] Skipping upstream skill sync (-SkipUpstreamSync)." -ForegroundColor Yellow
}

Write-Host "==> [4/6] Deploying plugin bundle to $TargetDir..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$TopFiles = @(
    "package.json",
    "plugin.json",
    "mcp_config.json",
    "hooks.json",
    "RUNTIME_LOCK.json",
    "README.md",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "CHANGELOG.md"
)
foreach ($f in $TopFiles) {
    $src = Join-Path $RepoRoot $f
    if (Test-Path $src) {
        Copy-Item -Path $src -Destination (Join-Path $TargetDir $f) -Force
    }
}

$Dirs = @("assets", "bin", "lib", "mods", "sidecars", "rules", "skills")
foreach ($d in $Dirs) {
    $srcDir = Join-Path $RepoRoot $d
    $dstDir = Join-Path $TargetDir $d
    if (Test-Path $srcDir) {
        if ($d -in @("skills", "rules", "assets", "lib", "mods", "bin", "sidecars") -and (Test-Path $dstDir)) {
            try {
                Remove-Item -Path $dstDir -Recurse -Force -ErrorAction Stop
            } catch {
                Write-Host "    Note: $d is in use by a running process; overwriting files in place..." -ForegroundColor Yellow
            }
        }
        New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
        Copy-Item -Path (Join-Path $srcDir "*") -Destination $dstDir -Recurse -Force
    }
}

$ScriptsDst = Join-Path $TargetDir "scripts"
New-Item -ItemType Directory -Force -Path $ScriptsDst | Out-Null
Copy-Item -Path (Join-Path $RepoRoot "scripts\qxqy-hook-engine.mjs") -Destination (Join-Path $ScriptsDst "qxqy-hook-engine.mjs") -Force
Copy-Item -Path (Join-Path $RepoRoot "scripts\sync-upstream-skills.mjs") -Destination (Join-Path $ScriptsDst "sync-upstream-skills.mjs") -Force

Write-Host "==> [5/6] Refreshing Antigravity Language Server MCP registry (if active)..." -ForegroundColor Cyan
$lsAddr = if ($env:ANTIGRAVITY_LS_ADDRESS) { $env:ANTIGRAVITY_LS_ADDRESS } else { "localhost:5387" }
if ($env:ANTIGRAVITY_CSRF_TOKEN) {
    try {
        $headers = @{
            "Content-Type" = "application/json"
            "x-codeium-csrf-token" = $env:ANTIGRAVITY_CSRF_TOKEN
        }
        Invoke-RestMethod -Uri "http://$lsAddr/exa.language_server_pb.LanguageServerService/RefreshMcpServers" `
            -Method Post -Headers $headers -Body '{"serverName":"miliastra-simulator_miliastra-simulator"}' -TimeoutSec 5 | Out-Null
        Write-Host "    MCP hot-reload signal sent to $lsAddr." -ForegroundColor Green
    } catch {
        Write-Host "    Note: Language Server refresh skipped ($($_.Exception.Message))." -ForegroundColor Yellow
    }
}

if (-not $SkipToolbox) {
    Write-Host "==> [6/6] Installing companion plugin antigravity-miliastra-toolbox..." -ForegroundColor Cyan
    $SiblingToolbox = Join-Path (Split-Path $RepoRoot -Parent) "antigravity-miliastra-toolbox"
    $SiblingInstaller = Join-Path $SiblingToolbox "scripts\install.ps1"
    if (Test-Path $SiblingInstaller) {
        try {
            & $SiblingInstaller
        } catch {
            Write-Host "    Warning: Failed to install companion toolbox from sibling dir ($($_.Exception.Message))." -ForegroundColor Yellow
        }
    } else {
        $TmpToolbox = Join-Path $env:TEMP ("antigravity-miliastra-toolbox-" + [guid]::NewGuid().ToString("N"))
        try {
            git clone --depth 1 https://github.com/fengzhou0w0/antigravity-miliastra-toolbox.git $TmpToolbox
            if ($LASTEXITCODE -ne 0) { throw "git clone failed with exit code $LASTEXITCODE" }
            & (Join-Path $TmpToolbox "scripts\install.ps1")
        } catch {
            Write-Host "    Warning: Could not auto-install antigravity-miliastra-toolbox ($($_.Exception.Message))." -ForegroundColor Yellow
            Write-Host "    You can install it later from: https://github.com/fengzhou0w0/antigravity-miliastra-toolbox" -ForegroundColor Yellow
        } finally {
            if (Test-Path $TmpToolbox) {
                Remove-Item -Path $TmpToolbox -Recurse -Force -ErrorAction SilentlyContinue
            }
        }
    }
} else {
    Write-Host "==> [6/6] Skipping companion toolbox install (-SkipToolbox)." -ForegroundColor Yellow
}

Write-Host "`nDone! Plugin installed at: $TargetDir" -ForegroundColor Green
Write-Host "Manage in Antigravity Customizations: customization://miliastra-simulator" -ForegroundColor Cyan
