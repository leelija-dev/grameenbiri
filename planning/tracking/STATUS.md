# Grameen Biri — Development Status Tracker

> Update this file at every phase gate. Live source of truth for build progress.
> Plan: [`../PLAN.md`](../PLAN.md)

**Current phase: P0 — Foundation** ⬅️

## Phase checklist

| Phase | Status | Started | Done | Notes |
|---|---|---|---|---|
| P0 Foundation (scaffold, Prisma schema, Auth.js, ui port, i18n, CI) | 🟡 in progress | 2026-12-03 | | scaffold ✅ ui port ✅ i18n ✅ health ✅ build/lint/tsc green — Prisma ✅ Auth.js ✅ login/E2E ✅ — remaining: docs skeleton |
| P1 Identity (login, RBAC seeds, guards, audit, user admin) | 🟡 in progress | 2026-12-03 | | login ✅ RBAC seeds ✅ guards ✅ audit ✅ user admin UI ✅ audit viewer ✅ settings ✅ — corrections surface remains |
| P2 Stock core (UoM, items, warehouses, movements, balances) | ✅ done | 2026-12-04 | 2026-12-04 | all E2E verified |
| P3 Recipes & production batches | ✅ done | 2026-12-04 | 2026-12-04 | recipe CRUD, ratio validation, atomic batch mixing, E2E verified |
| P4 Registers (weekly records, footer formulas, close/carry) | ✅ done | 2026-12-04 | 2026-12-04 | books/agents/records, daily rows, movements, payments, live footer (formulas exact vs spreadsheet), final-save lock, close snapshot, carry-forward + DUE carry — all E2E verified |
| P5 Agents (dispatch, settlement, DUE) | ✅ done | 2026-12-04 | 2026-12-04 | statement (limiting-material estimate, shortfall carry, excess), settle snapshot, dispatch atomic + partial returns, E2E verified |
| P6 Packaging + Payments | ✅ done | 2026-12-04 | 2026-12-04 | packaging grid (Total Pic sum, running-balance, admin correction + cascade + audit), payment ledger (party filter, totals by kind), E2E verified |
| P7 Reports (queue, cron, PDF/Excel) | ✅ done | 2026-12-04 | 2026-12-04 | 9 report fetchers → neutral sheet → ExcelJS + pdfkit (Noto Bengali bundled), JobQueue with inline drain + cron retry + 7-day expiry, download center (report.export gated), E2E verified |
| P3 Recipes & production batches | ⬜ not started | | | |
| P4 Registers (weekly records, footer formulas, close/carry) | ⬜ not started | | | core module |
| P5 Agents (dispatch, settlement, DUE) | ⬜ not started | | | |
| P6 Packaging + Payments | ⬜ not started | | | |
| P7 Reports (queue, cron, PDF/Excel) | ⬜ not started | | | |
| P8 UX polish (PWA, dark mode, locale digits, mobile) | ⬜ not started | | | parallel |
| P9 Hardening (headers, rate limits, cron, backups, UptimeRobot, UAT env) | ⬜ not started | | | parallel |
| P10 Tests to bar + **client demo** | ⬜ not started | | | ≥85% business logic |
| P11 UAT → feedback fixes → **parallel-run week** → sign-off | ⬜ not started | | | launch gate |
| P12 Launch (hPanel deploy, cron, monitoring, docs) | ⬜ not started | | | |

## Key milestones

- [x] 2026-12-03 — Repo created & pushed (`git@github.com:leelija-dev/grameenbiri.git`, private, `planning/` included)
- [x] 2026-12-03 — Plan docs committed (`main`)
- [x] 2026-12-03 — P0 scaffold running locally (`pnpm dev` → localhost:3001; `/bn`, `/en`, `/health` all verified)
- [x] 2026-12-04 — Prisma schema (36 tables) + MariaDB docker + migrations + append-only triggers verified (UPDATE/DELETE rejected at DB level)
- [x] 2026-12-04 — Seed: 24 permissions, 5 roles (matrix matches PLAN §6), 5 UoMs, admin bootstrap
- [x] 2026-12-04 — Auth.js v5 login E2E: form → session registry row → dashboard (24 perm chips) → sign-out revokes row (`user-signout`) → admin-kill rejects cookie (307)
- [x] 2026-12-04 — Admin section E2E: users CRUD + role/permission toggles (UserPermission row + audit), audit viewer (filters), settings save (DB + audit), permission gate redirects non-admin from /admin, nav hides Admin for staff
- [x] 2026-12-04 — Stock E2E: warehouse + item created (UI/DB/audit), movement +10,000, oversell blocked client-side (disabled+warning) AND server-side (conditional UPDATE affected_rows=0), mixed-UoM 1 packet + 500 g = 600 g with original lines preserved, balance 10,600
- [x] 2026-12-04 — Recipes E2E: BLEND-1 created (60/40 sum badge, output item), activated, batch B-2026-12-04-001 (output 3000 + loss 200 = input 3200) atomically consumed 1,920/1,280 and credited 3,000 blend — all balances exact; insufficient batch blocked (required 59,999.4 vs 8,680 → disabled)
- [x] 2026-12-04 — Registers E2E: agent AG-01 (0.21/biri + materials) & book BOOK-1 created, record Sl.01 (manual first opening), daily entries saved, movement + payment recorded, **footer formulas all exact vs spreadsheet** (net 3000, scrap% 9.0909, হপ্তা 630, DUE −130, খরচ 924/165, জের 4076/−165), final-save warning dialog + lock (inputs disabled), close → immutable snapshot, **next week carried**: opening 4076/−165 + DUE −130 + carry badge
- [x] 2026-12-04 — Agents E2E: statement exact (expected 17,857.143 limiting-material, shortfall 14,857.143, excess 0, হপ্তা 630, DUE −130), settle → immutable snapshot + audit, dispatch 2,000g (balance 8680→6680, ref stamped at insert — append-only trigger caught the old post-insert UPDATE bug and rolled back), partial return 500g (→7180, status partial, audited)
- [x] 2026-12-04 — Packaging+Payments E2E: entry1 (totalPic 400 = sum, balance 300 = 0+500−200), entry2 running balance 600, admin correction work 500→600 (data.correct) cascaded entry2 to 700 with `cascaded:1` audit, payment advance ৳1,000 recorded + totals card, no console errors
- [x] 2026-12-04 — Reports E2E: Excel job (6,932 B, PK magic, attachment name), PDF job (9,372 B, %PDF, Noto Sans Bengali embedded), cron 401/200 with drain summary, staff permission gate (banner, no form/buttons, direct download 403)
- [ ] P1 first login working
- [ ] **Client demo build** (P10)
- [ ] UAT sessions complete
- [ ] Parallel-run week matches spreadsheet (gram & taka)
- [ ] **Go-live on Hostinger**

## Decisions log (client calls during build)

| Date | Decision |
|---|---|
| 2026-12-03 | Codename **Grameen Biri** |
| 2026-12-03 | Prisma + **MariaDB** (PostgreSQL unavailable on Hostinger shared) |
| 2026-12-03 | Auth.js v5 sessions in MariaDB |
| 2026-12-03 | Single flat repo; `dev` = agent branch, `main` = client-pushed |
| 2026-12-03 | Backups: Hostinger weekly primary + local daily dumps purged after weekly; no S3 |
| 2026-12-04 | Sessions: Auth.js forces JWT for credentials-only (source-verified) → **JWT cookie + UserSession registry table** (admin-kill, logout-all, idle timeout, admin-set lifetime all enforced) |
| 2026-12-04 | Prisma 7 requires driver adapter → `@prisma/adapter-mariadb`; dev DB = docker MariaDB:11 on host port 3307 (3306 occupied by foreign mysqld) |
| 2026-12-04 | Settlement = weekly per agent: expected biri = limiting material (provided ÷ consumptionPerPic); shortfall (expected − actual standard) carries to next week; excess → admin owes material; scrap biri pay 0; agents return BIRI not material; dispatches = independent formal layer (do not feed the sheet) |
| 2026-12-04 | New permission `data.correct` (admin-only, seeded) gates ALL corrections of saved data (packaging first; register corrections use the same gate) |
| 2026-12-04 | Reports: ExcelJS + pdfkit with bundled Noto Sans Bengali (SIL OFL) for Bengali PDFs; pdfkit/exceljs are serverExternalPackages (their eval-time path calls break when bundled); bytes stored in DB (7-day expiry), Hostinger cron drains /api/cron/reports with CRON_SECRET |

## Blockers / open questions

_(none yet)_
