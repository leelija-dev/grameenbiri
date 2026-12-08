<#
.SYNOPSIS
  Local E2E stack for Grameen Biri (PLAN §9: 10 Playwright journeys).

  A THIRD, isolated Next.js instance so the Playwright journeys can write
  irreversible data (final-save, week close, batches, dispatches,
  settlements - all append-only) without touching anything else:

    mine     -> http://localhost:3003   database grameenbiri        build .next
    testers  -> http://<LAN-IP>:3005    database grameenbiri_test   build .next-test
    e2e      -> http://localhost:3004   database grameenbiri_e2e    build .next-e2e

  Nothing is shared: sessions, data and build are all separate. Journeys run
  against a PRISTINE database (-Fresh drops and re-seeds it), because a
  re-run would otherwise hit "record exists" on append-only rows.

.EXAMPLE
  .\scripts\e2e-stack.ps1 -Fresh      # stop, drop+re-seed DB, then exit
  .\scripts\e2e-stack.ps1 -Fresh -Keep # same, but keep serving (Playwright's webServer)
  .\scripts\e2e-stack.ps1 -Setup      # first run: create DB, migrate, seed, fixtures
  .\scripts\e2e-stack.ps1             # start (builds only if the build is missing)
  .\scripts\e2e-stack.ps1 -Build      # rebuild after code changes, then start
  .\scripts\e2e-stack.ps1 -Stop       # stop the E2E instance only

  If Windows blocks the script:  powershell -ExecutionPolicy Bypass -File scripts\e2e-stack.ps1 -Setup
#>
[CmdletBinding()]
param(
  [switch]$Setup,   # create database + migrate + seed + E2E fixtures
  [switch]$Reset,   # drop the database first (implies -Setup)
  [switch]$Fresh,   # stop + drop + re-seed, then EXIT (unless -Keep)
  [switch]$Keep,    # with -Fresh: don't exit - fall through and serve (Playwright's webServer)
  [switch]$Build,   # run `next build` before starting
  [switch]$Stop,    # stop the E2E instance and exit
  [int]$Port = 3004
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$Container = "grameenbiri-dev-db"
$EnvFile = Join-Path $Root ".env.e2e.local"
$DistDir = ".next-e2e"
$DbExpected = "grameenbiri_e2e"

# ---------------------------------------------------------------------------
# Safety: everything below only ever touches grameenbiri_e2e.
# ---------------------------------------------------------------------------
function Get-DbName([string]$url) {
  if ($url -match '^[^:]+://[^/]+/([^?]+)') { return $Matches[1] }
  return ""
}

function Invoke-Db([string]$sql) {
  $out = docker exec -e MYSQL_PWD=grameenbiri-root-dev $Container `
    mariadb -uroot --batch --skip-column-names -e $sql 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw "mariadb failed: $out" }
  return $out.Trim()
}

function Write-Info([string]$m) { Write-Host $m -ForegroundColor DarkGray }
function Write-Ok([string]$m) { Write-Host "ok  $m" -ForegroundColor Green }

# ---------------------------------------------------------------------------
# Environment: .env.e2e.local holds the E2E stack's own secrets, generated
# once. Fixed admin credentials (the journeys log in with them), so these are
# deliberately NOT rotated on re-run.
# ---------------------------------------------------------------------------
function New-Secret {
  $b = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return [Convert]::ToBase64String($b)
}

if (-not (Test-Path $EnvFile)) {
  Write-Host "creating $EnvFile" -ForegroundColor Cyan
  # Written via .NET (no BOM): PS 5.1's `Set-Content -Encoding utf8` adds one,
  # which would corrupt the first key for any non-BOM-aware reader.
  $lines = @(
    # mysql:// not mariadb:// - Prisma's CLI (migrate/seed) rejects the
    # mariadb scheme; this mirrors the working .env exactly.
    "DATABASE_URL=mysql://grameenbiri:grameenbiri-dev-pw@127.0.0.1:3307/$DbExpected"
    "AUTH_SECRET=$(New-Secret)"
    "CRON_SECRET=$(New-Secret)"
    # The main seed bootstraps ADMIN_EMAIL when the database has no users, so
    # this IS the E2E admin account - no stray extra admin is created.
    "ADMIN_EMAIL=e2e.admin@grameenbiri.local"
    "ADMIN_PASSWORD=E2e#Admin2026"
  )
  [System.IO.File]::WriteAllLines($EnvFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
}

Get-Content $EnvFile | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_0-9]+)\s*=\s*(.*)$') {
    [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim(), "Process")
  }
}

$DbUrl = $env:DATABASE_URL
if (-not $DbUrl) { throw "DATABASE_URL missing from $EnvFile" }

$DbName = Get-DbName $DbUrl
if ($DbName -ne $DbExpected) {
  throw "REFUSING: this script only operates on $DbExpected (got '$DbName')."
}
if (-not $env:AUTH_SECRET -or -not $env:CRON_SECRET) {
  throw "AUTH_SECRET / CRON_SECRET missing from $EnvFile"
}

# Three stacks, three build directories - see next.config.ts (distDir).
$env:NEXT_DIST_DIR = $DistDir

# ---------------------------------------------------------------------------
# Stop the E2E instance only (never touches :3003 or :3005).
# ---------------------------------------------------------------------------
function Stop-E2e {
  $c = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  if ($c) {
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    Write-Ok "stopped E2E instance on :$Port (pid $($c.OwningProcess))"
  } else {
    Write-Info "nothing listening on :$Port"
  }
}

if ($Stop) { Stop-E2e; exit 0 }

if ($Reset) { $Setup = $true }

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
function Install-Database {
  $dockerOk = docker ps --filter "name=$Container" --format "{{.Names}}" | Out-String
  if ($dockerOk.Trim() -ne $Container) {
    throw "container $Container is not running - run: docker compose up -d"
  }

  if ($Reset) {
    Write-Host "DROPPING $DbName ..." -ForegroundColor Yellow
    # $DbName is asserted to be exactly grameenbiri_e2e above, so no quoting
    # (and no backtick-escaping pitfalls) is needed.
    Invoke-Db "DROP DATABASE IF EXISTS $DbName;"
    Write-Ok "dropped $DbName"
  }

  Invoke-Db "CREATE DATABASE IF NOT EXISTS $DbName CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;"
  Write-Ok "database $DbName ready"

  Write-Info "prisma migrate deploy ..."
  & pnpm exec prisma migrate deploy
  if ($LASTEXITCODE -ne 0) { throw "migrate deploy failed" }

  Write-Info "prisma db seed ..."
  & pnpm exec prisma db seed
  if ($LASTEXITCODE -ne 0) { throw "seed failed" }

  Write-Info "E2E fixtures (accounts, catalog, agents, closed week) ..."
  & pnpm exec tsx scripts/seed-e2e-fixtures.ts
  if ($LASTEXITCODE -ne 0) { throw "E2E fixtures failed" }

  Write-Ok "database prepared"
}

if ($Setup) { Install-Database }

# -Fresh: reset the data and hand over to Playwright, which starts the server
# through playwright.config.ts's webServer. Dropping the database under a
# running server would break its connection pool, so the instance stops first.
# The build happens HERE rather than under Playwright's webServer timeout, and
# unconditionally: a stale .next-e2e would silently test old code.
if ($Fresh) {
  Stop-E2e
  $Reset = $true
  Install-Database

  Write-Host "building into $DistDir ..." -ForegroundColor Cyan
  & pnpm exec next build
  if ($LASTEXITCODE -ne 0) { throw "build failed" }
  Write-Ok "build ready"

  if (-not $Keep) {
    Write-Ok "fresh database + build ready - start the server yourself (or pass -Keep)"
    exit 0
  }
  # -Keep: Playwright's webServer runs this script as ONE long-lived process,
  # so fall through and serve instead of exiting.
}

# ---------------------------------------------------------------------------
# Build (only when asked, or when there is no usable build yet)
# ---------------------------------------------------------------------------
$buildId = Join-Path $Root "$DistDir\BUILD_ID"
if ($Build -or -not (Test-Path $buildId)) {
  Write-Host "building into $DistDir (mine stays in .next) ..." -ForegroundColor Cyan
  & pnpm exec next build
  if ($LASTEXITCODE -ne 0) { throw "build failed" }
  Write-Ok "build ready"
}

# ---------------------------------------------------------------------------
# Start
# ---------------------------------------------------------------------------
Stop-E2e

Write-Host ""
Write-Host "  e2e stack ->  http://localhost:$Port" -ForegroundColor Cyan
Write-Host "  database  ->  $DbName (isolated, append-only writes expected)" -ForegroundColor Cyan
Write-Host "  build dir ->  $DistDir (isolated)" -ForegroundColor Cyan
Write-Host ""
Write-Host "  e2e.admin@grameenbiri.local  /  E2e#Admin2026   (admin)" -ForegroundColor Yellow
Write-Host "  e2e.viewer@grameenbiri.local /  E2e#Viewer2026  (read-only)" -ForegroundColor Yellow
Write-Host ""

& pnpm exec next start -p $Port
