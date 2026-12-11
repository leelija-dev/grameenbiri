# Deployment — Hostinger Premium

> Plan: [`../planning/PLAN.md`](../planning/PLAN.md) §10 · Status: [`../planning/tracking/STATUS.md`](../planning/tracking/STATUS.md)
>
> Target: **Hostinger Premium shared hosting** — no Python, no PostgreSQL, no
> Redis, no Docker, no background workers, **120 s max request time**.
> Everything below is chosen to fit those limits.

---

## 1. How a release ships

1. Merge to `main` (agent work lands on `dev` first).
2. hPanel → **GitHub integration** builds and deploys automatically.
3. Rollback: hPanel → Websites → *Previous deployments* → pick an earlier build.

No `output: "standalone"` in `next.config.ts` — Hostinger applies its own
build settings and any value we set is replaced (and breaks local
`next start` smoke tests). Config must stay a plain object export, never a
function.

**Process budget:** Premium allows 80 NPROC; one Next.js ≈ 11 threads. There
is room for one app only under this plan — which is why **UAT runs locally**
(see §7) instead of on a second app slot.

---

## 2. Environment variables

Set these in hPanel → Environment Variables. Never commit them (`.env*` is
gitignored); never print them in logs.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | ✅ | `mysql://USER:PASS@HOST:3306/DBNAME` — Prisma + driver adapter. **Use `mysql://`, not `mariadb://`**: the runtime driver accepts both, but `prisma migrate deploy` / `prisma db seed` reject `mariadb://`. URL-encode any special characters in the password (`@` → `%40`, `#` → `%23`) |
| `AUTH_SECRET` | ✅ | Auth.js JWT signing key. Generate: `openssl rand -base64 32`. Rotating it signs everyone out |
| `CRON_SECRET` | ✅ | Shared secret for `/api/cron/*`. Long random string; rotating it just needs the cron URL updated |
| `TRUSTED_PROXY` | recommended | Set to `1` on Hostinger. Only then is `X-Forwarded-For` believed for login rate limiting (their reverse proxy is the only thing that can reach the app). Left unset, rate limiting keys on the account being targeted instead — see `src/lib/client-identity.ts` |
| `ADMIN_EMAIL` | seed only | Bootstrap admin address (first run) |
| `ADMIN_PASSWORD` | seed only | Bootstrap admin password — **change it immediately after first login** |
| `BASE_URL` | scripts only | Used by local E2E scripts, not by the app |

`NODE_ENV=production` is set by the host. `AUTH_URL` is not needed
(`trustHost: true`).

> hPanel applies environment variables to the **next** build/run. After adding
> or changing any of them, redeploy (hPanel → Deployments → redeploy) — editing
> them alone does not restart the running app.

### First run

Environment variables are read by the **app runtime**, not by an SSH shell, so
export the same value before running the CLI (or put it in a `.env` next to
`prisma7.config.ts`, which loads `dotenv/config`):

```bash
cd /path/to/app                 # the directory hPanel → Files shows
export DATABASE_URL='mysql://USER:PASS@127.0.0.1:3306/DBNAME'
npx prisma migrate deploy       # applies prisma/migrations
npx prisma db seed              # 25 permissions, 5 roles, 5 UoMs, admin
```

The seed is idempotent and only creates the admin when **no user exists yet**.
`DATABASE_URL` must be reachable as `127.0.0.1:3306` (or `localhost`) from the
app — if `/health?deep=1` answers `503` after this, the credentials or the
database name in `DATABASE_URL` are wrong.

---

## 3. Cron jobs

hPanel → **Cron Jobs**. The app has no workers of its own (shared hosting),
so all background work is HTTP-triggered.

| Schedule | Command | What it does |
|---|---|---|
| `*/5 * * * *` | `curl -s "https://YOUR-DOMAIN/api/cron/reports?token=$CRON_SECRET"` | Drains the report job queue (the in-app drain may have hit the 120 s cap) **and** purges expired payloads |
| `30 2 * * *` | `$HOME/backup-db.sh backup` | Daily DB dump (see §5) |

Notes:

- `CRON_SECRET` is compared with `timingSafeEqual`, and a missing/short token
  is rejected before the comparison. Keep it ≥ 32 random characters.
- There is deliberately **no** separate retention cron: `cleanupExpiredJobs()`
  runs inside the reports cron (every 5 min), which is more than frequent
  enough for a 7-day expiry.
- Verify a cron entry by hand first:
  ```bash
  curl -i "https://YOUR-DOMAIN/api/cron/reports?token=WRONG"   # expect 401
  curl -i "https://YOUR-DOMAIN/api/cron/reports?token=$CRON_SECRET"  # expect 200 {"ok":true,...}
  ```

---

## 4. Monitoring — UptimeRobot

Two monitors, both on a 5-minute interval (the free tier minimum). The ping
doubles as a warm-up, which matters because an idle shared app can spin down.

| Monitor | URL | Expect |
|---|---|---|
| Liveness | `https://YOUR-DOMAIN/health` | `200` — always answers, even if the DB is down |
| Database | `https://YOUR-DOMAIN/health?deep=1` | `200` `{"db":"up"}`; `503` when the DB is unreachable |

Why two: `/health` is dependency-free on purpose, so when it fails the **app**
is dead, and when only `?deep=1` fails the **database** is down. The deep
check returns no error detail (only `ok`/`degraded`) and is throttled to one
DB query per 10 s so an unauthenticated flood cannot exhaust the connection
pool.

Alert email → whoever is on call. Confirm you receive the "down" test alert
by temporarily pointing a monitor at a bad URL during setup.

---

## 5. Backups

**Two layers, no cloud copy** (client decision — nothing leaves the account).

1. **Hostinger weekly auto-backup** — the primary. Enabled by default on
   Premium; confirm it under hPanel → Backups.
2. **Daily on-hosting dump** — closes the up-to-6-day gap the weekly leaves.

### Install the daily dump

```bash
# hPanel → Advanced → SSH Access
mkdir -p ~/grameenbiri-backups
cp scripts/backup-db.sh ~/ && chmod +x ~/backup-db.sh

cat > ~/grameenbiri-backups/db.env <<'EOF'
DB_HOST=127.0.0.1
DB_PORT=3306
DB_NAME=your_db
DB_USER=your_user
DB_PASSWORD=your_password
EOF
chmod 600 ~/grameenbiri-backups/db.env

crontab -e
# add:
30 2 * * *  ~/backup-db.sh backup >> ~/grameenbiri-backups/backup.log 2>&1

~/backup-db.sh backup    # run once by hand, then:
~/backup-db.sh list      # confirm the .sql.gz appears
```

The script uses `--single-transaction` (consistent snapshot, no InnoDB
locking) and `--no-tablespaces` (shared-hosting users usually lack `PROCESS`).
It refuses to keep a dump that fails `gzip -t` or is under 100 bytes — a
corrupt backup is worse than none. Rotation keeps `KEEP_DAYS=7`, which
guarantees at least one dump taken after the most recent weekly backup.

### Restore drill (do this BEFORE launch, not during an incident)

```bash
~/backup-db.sh list
CONFIRM_RESTORE=yes ~/backup-db.sh restore ~/grameenbiri-backups/grameenbiri-YYYYMMDD-HHMMSS.sql.gz
```

`restore` refuses to run without `CONFIRM_RESTORE=yes` because it overwrites
the live database. After restoring: spot-check row counts, log in, and
confirm a known register week reads correctly. Record the date you did this
in [`tracking/STATUS.md`](../planning/tracking/STATUS.md).

---

## 6. Pre-launch security checklist

- [x] Security headers in one place (`src/lib/security-headers.ts`): CSP,
      HSTS (incl. `preload`), `X-Frame-Options: DENY`, `nosniff`,
      `Referrer-Policy`, `Permissions-Policy`, `frame-ancestors 'none'`
- [x] Login rate limit (per-IP, DB-backed) + account lockout after N failures
- [x] Session registry — admin can kill a session; logout-all; idle timeout
- [x] Three-layer authz: UI → layout → service guard, **including page-level
      READ guards** (a revoked `agent.read` now bounces `/agents`, it no
      longer merely hides the nav link)
- [x] Append-only ledgers + audit (UPDATE/DELETE rejected by DB triggers)
- [x] Cron endpoints secret-gated with `timingSafeEqual`
- [x] `pnpm audit --prod --audit-level high` runs in CI
- [x] RBAC permission-matrix tests pin PLAN §6 and scan every guard for typos
- [ ] Change the seeded admin password
- [ ] Confirm `.env*` is absent from the repo (`git ls-files | grep env`)
- [ ] Restore drill completed (§5)

### Accepted risk

`pnpm audit` reports **1 moderate** that we deliberately do not override:

- `glob <=14.0.5` (GHSA-c6wh-w8c3-cv3g / CVE-2026-144291, **Moderate**)
  via `exceljs → archiver → archiver-utils`. Verified not exploitable here:

  1. **The vulnerable code is not in our version.** The bug lives in the v9+
     `src/ignore.ts` (`escape(root, { windowsPathsNoEscape })`, the `Ignore`
     class, `slashRoot`). None of those markers exist in `glob@7.2.3` — the
     advisory's `<=14.0.5` range over-includes v7.
  2. **It is unreachable.** Zero `glob` references in `src/`, `scripts/` or
     `prisma/`; `archiver-utils` only exposes it through `.glob()` /
     `.directory()`, which we never call — exceljs uses `writeBuffer()`.
  3. **CI is unaffected.** `pnpm audit --prod --audit-level high` exits 0;
     this is the single `moderate` the full audit reports.
  4. **The suggested fix is wrong.** `archiver-utils` declares `^7.1.4` and
     `^7.2.3`, so forcing 14 crosses a major and breaks `archiver`/`rimraf`
     — Excel and PDF report generation — to fix a non-issue. And `14.0.6` is
     itself already superseded by **GHSA-hp5p-9wvv-f553** (incomplete fix,
     patched in `14.0.8`), so "upgrade to 14.0.6" would land on a version
     that is still flagged.

`effect` (high), `uuid` (moderate), `unzipper` (high), `mysql2` (critical)
and `undici` (high) **are** overridden in `pnpm-workspace.yaml` — the last
two parent-scoped, since each major needs its own patch release. Excel
generation and `prisma validate`/`db seed` are verified after every bump.

---

## 7. UAT environment — decision

**Decision (P9): UAT runs locally, no second hosting slot.**

Rationale: Premium allows 3 sites / 80 NPROC, one Next.js ≈ 11 threads, and a
second app would double deploys to keep in sync. The client tests against a
local build with a seeded synthetic week, then the parallel-run week is
compared against the spreadsheet **before** anything is deployed to prod.

```bash
pnpm install
docker compose up -d          # MariaDB:11 on host port 3306/3307
pnpm exec prisma migrate deploy
pnpm exec prisma db seed
pnpm build && pnpm start      # http://localhost:3003
```

Synthetic fixtures only — no real ledger values (privacy rule, PLAN §9).

---

## 8. Go-live checklist

- [ ] `main` pushed, hPanel build green
- [ ] `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET` set in hPanel
- [ ] `prisma migrate deploy` + `prisma db seed` run on prod
- [ ] Seeded admin password changed; second admin account created
- [ ] Cron: reports (`*/5`) and backup (`30 2 * * *`) added, both verified by hand
- [ ] `/api/cron/reports` returns 401 with a bad token, 200 with the real one
- [ ] UptimeRobot: liveness + deep monitors live, test alert received
- [ ] Hostinger weekly backup confirmed; daily dump installed; **restore drill done**
- [ ] HTTPS working (auto-SSL) and HSTS present (`curl -I`)
- [ ] `pnpm audit --prod --audit-level high` clean
- [ ] Client sign-off from the parallel-run week (gram & taka match)
- [ ] Domain pointed at the app; temporary domain removed
