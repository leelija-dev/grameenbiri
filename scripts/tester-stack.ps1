<#
.SYNOPSIS
  Local tester stack for Grameen Biri (docs/testing.md).

  A SECOND, isolated Next.js instance so testers can use the app on the LAN
  while I keep working on mine:

    mine     -> http://localhost:3003   database grameenbiri        build .next
    testers  -> http://<LAN-IP>:3005    database grameenbiri_test   build .next-test

  Nothing is shared: their sessions, data and build are all separate, so I can
  rebuild/restart/wipe freely without disturbing them (and vice versa).

.EXAMPLE
  .\scripts\tester-stack.ps1 -Setup          # first run: create DB, migrate, seed, build, start
  .\scripts\tester-stack.ps1                 # start (rebuilds only if the build is missing)
  .\scripts\tester-stack.ps1 -Build          # rebuild after code changes, then start
  .\scripts\tester-stack.ps1 -Reset          # DROP their database and re-seed from scratch
  .\scripts\tester-stack.ps1 -Stop           # stop the tester instance only

  If Windows blocks the script:  powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1 -Setup
#>
[CmdletBinding()]
param(
  [switch]$Setup,   # create database + migrate + seed + tester accounts
  [switch]$Reset,   # drop the database first (implies -Setup)
  [switch]$Build,   # run `next build` before starting
  [switch]$Stop,    # stop the tester instance and exit
  [int]$Port = 3005
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$Container = "grameenbiri-dev-db"
$EnvFile = Join-Path $Root ".env.test.local"
$DistDir = ".next-test"

# ---------------------------------------------------------------------------
# Safety: everything below only ever touches a database called *_test.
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

# ---------------------------------------------------------------------------
# Environment: .env.test.local holds the tester stack's own secrets.
# Generated once, then reused - regenerating would sign every tester out.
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
    "DATABASE_URL=mysql://grameenbiri:grameenbiri-dev-pw@127.0.0.1:3307/grameenbiri_test"
    "AUTH_SECRET=$(New-Secret)"
    "CRON_SECRET=$(New-Secret)"
    # The main seed bootstraps ADMIN_EMAIL when the database has no users, so
    # this IS the tester admin account - no stray extra admin is created.
    "ADMIN_EMAIL=tester.admin@grameenbiri.local"
    "ADMIN_PASSWORD=Admin#Test2026"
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
if ($DbName -ne "grameenbiri_test") {
  throw "REFUSING: this script only operates on grameenbiri_test (got '$DbName')."
}
if (-not $env:AUTH_SECRET -or -not $env:CRON_SECRET) {
  throw "AUTH_SECRET / CRON_SECRET missing from $EnvFile"
}

# Two stacks, two build directories - see next.config.ts (distDir).
$env:NEXT_DIST_DIR = $DistDir

function Write-Info([string]$m) { Write-Host $m -ForegroundColor DarkGray }
function Write-Ok([string]$m) { Write-Host "ok  $m" -ForegroundColor Green }

# ---------------------------------------------------------------------------
# Stop the tester instance only (never touches :3003).
# ---------------------------------------------------------------------------
function Stop-Tester {
  $c = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  if ($c) {
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    Write-Ok "stopped tester instance on :$Port (pid $($c.OwningProcess))"
  } else {
    Write-Info "nothing listening on :$Port"
  }
}

if ($Stop) { Stop-Tester; exit 0 }

if ($Reset) { $Setup = $true }

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------
if ($Setup) {
  $dockerOk = docker ps --filter "name=$Container" --format "{{.Names}}" | Out-String
  if ($dockerOk.Trim() -ne $Container) {
    throw "container $Container is not running - run: docker compose up -d"
  }

  if ($Reset) {
    Write-Host "DROPPING $DbName ..." -ForegroundColor Yellow
    # $DbName is asserted to be exactly grameenbiri_test above, so no quoting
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

  Write-Info "tester accounts ..."
  & pnpm exec tsx scripts/seed-test-accounts.ts
  if ($LASTEXITCODE -ne 0) { throw "tester accounts failed" }

  Write-Ok "database prepared"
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
Stop-Tester

Write-Host ""
Write-Host "  tester stack ->  http://localhost:$Port" -ForegroundColor Cyan
Write-Host "  database     ->  $DbName (isolated)" -ForegroundColor Cyan
Write-Host "  build dir    ->  $DistDir (isolated)" -ForegroundColor Cyan
Write-Host ""
Write-Host "  tester.admin@grameenbiri.local  /  Admin#Test2026   (admin)" -ForegroundColor Yellow
Write-Host "  tester.staff@grameenbiri.local  /  Staff#Test2026   (register entry)" -ForegroundColor Yellow
Write-Host ""

& pnpm exec next start -p $Port
