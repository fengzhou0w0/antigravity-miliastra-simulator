# SPDX-License-Identifier: GPL-3.0-or-later
# Windows one-click installer for antigravity-miliastra-simulator -> ~/.gemini/config/plugins/miliastra-simulator
param(
    [switch]$SkipNpmInstall,
    [switch]$SkipUpstreamSync,
    [string]$TargetDir = (Join-Path $HOME ".gemini\config\plugins\miliastra-simulator")
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

Write-Host "==> [1/5] Checking Node.js >= 22..." -ForegroundColor Cyan
$nodeVer = (node -v).TrimStart('v')
if ([int]($nodeVer.Split('.')[0]) -lt 22) {
    throw "Node.js v$nodeVer detected; Node.js v22+ is required."
}
Write-Host "    Node.js v$nodeVer OK." -ForegroundColor Green

if (-not $SkipNpmInstall) {
    $runtimeSpecs = (node (Join-Path $RepoRoot "lib\runtime-lock.mjs") --specs).Trim()
    if (-not $runtimeSpecs) {
        throw "Failed to read pinned runtime versions from RUNTIME_LOCK.json."
    }
    Write-Host "==> [2/5] Installing pinned global runtime packages ($runtimeSpecs)..." -ForegroundColor Cyan
    npm install -g $runtimeSpecs.Split(' ')
    if ($LASTEXITCODE -ne 0) { throw "Failed to install pinned global runtime packages ($runtimeSpecs)." }
} else {
    Write-Host "==> [2/5] Skipping global npm install (-SkipNpmInstall)." -ForegroundColor Yellow
}
Write-Host "    Checking runtime compatibility against RUNTIME_LOCK.json..." -ForegroundColor Cyan
node (Join-Path $RepoRoot "lib\runtime-lock.mjs") --check
if ($LASTEXITCODE -ne 0) { throw "Runtime compatibility check failed." }

if (-not $SkipUpstreamSync) {
    Write-Host "==> [3/5] Syncing upstream GPL-3.0 skills from duduk233..." -ForegroundColor Cyan
    node (Join-Path $RepoRoot "scripts\sync-upstream-skills.mjs")
    if ($LASTEXITCODE -ne 0) { throw "Upstream skill sync failed." }
} else {
    Write-Host "==> [3/5] Skipping upstream skill sync (-SkipUpstreamSync)." -ForegroundColor Yellow
}

Write-Host "==> [4/5] Deploying plugin bundle to $TargetDir..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$TopFiles = @(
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

Write-Host "==> [5/5] Refreshing Antigravity Language Server MCP registry (if active)..." -ForegroundColor Cyan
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

Write-Host "`nDone! Plugin installed at: $TargetDir" -ForegroundColor Green
Write-Host "Manage in Antigravity Customizations: customization://miliastra-simulator" -ForegroundColor Cyan
