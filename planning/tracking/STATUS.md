# Grameen Biri — Development Status Tracker

> Update this file at every phase gate. Live source of truth for build progress.
> Plan: [`../PLAN.md`](../PLAN.md)

**Current phase: P10 — Tests to bar + client demo** 🔄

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
| P8 UX polish (PWA, dark mode, locale digits, mobile) | ✅ done | 2026-12-04 | 2026-12-05 | manifest + SW + icons, dashboard KPI cards, Bengali digits end-to-end (type ৭ → stored 7), locale-pinned login/deep links, Lighthouse 100/100/100 both themes, 13/13 pages no overflow at 375px |
| P9 Hardening (headers, rate limits, cron, backups, UptimeRobot, UAT env) | ✅ done | 2026-12-05 | 2026-12-05 | CI gates (lint/tsc/vitest/build/audit), **page-level READ guards** (layer 3 gap closed), RBAC permission-matrix tests, /health liveness + ?deep=1 DB probe, backup-db.sh + restore drill, docs/deployment.md, audit 3→1 (accepted), UAT = local only |
| P9 Hardening (headers, rate limits, cron, backups, UptimeRobot, UAT env) | ⬜ not started | | | parallel |
| P10 Tests to bar + **client demo** | 🔄 in progress | 2026-12-07 | | **both coverage bars MET**: business logic `src/server` 89.25% (≥85%) · **overall 77.32%** (≥75%) · 565 tests · i18n parity lint ✅ · **10 Playwright journeys green (14 tests, desktop)** ✅ · remaining: client demo |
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
- [x] 2026-12-05 — P8 PWA: `/manifest.webmanifest` + `public/sw.js` (static-only cache, NetworkOnly for app data per client decision) + generated 192/512 icons (blue hexagon on navy, pixel-verified); SW registers in production only
- [x] 2026-12-05 — P8 dashboard KPI cards (open weeks, at/below reorder, week net, week pic) with role-filtered links; seed corrected to PLAN §6 (packaging 9, register_entry 10 perms)
- [x] 2026-12-05 — P8 Bengali digits E2E: staff types `৭` in a movement qty → stored as `7` → listed as `৭ gram`, `msg=created`, no errors; `parseNum`/`formatNum` unit-tested (incl. round-trip)
- [x] 2026-12-05 — P8 locale: `/bn/…` deep link → login → back to the same page in `bn` (was silently flipping to `en`); `/en/…` flow still `en`; proxy now treats `/bn/login` as public and preserves the `bn` prefix in the auth gate
- [x] 2026-12-05 — P8 a11y: Lighthouse **100 / 100 / 100** in dark *and* light on dashboard/registers/stock (fixed active-nav contrast via new `--color-primary-emphasis` token; fixed header overflow at ~785px)
- [x] 2026-12-05 — P8 mobile: Playwright at 375×812 — **13/13 pages no horizontal overflow**, tables scroll in their own containers, hamburger + 281px drawer verified, reports form select fixed
- [x] 2026-12-05 — Bug: `Number("৭")` → NaN → `Column 'quantity' cannot be null` (HTTP 500). Fixed at the source (`parseNum`) **and** hardened 7 server guards (`NaN <= 0` is false, so unguarded checks passed NaN straight to the DB)
- [x] 2026-12-05 — P9 **layer-3 READ guards**: every feature page guarded only its WRITE permission, so revoking `agent.read` hid the nav link but `/agents` still rendered. New `requirePagePermission()` added to 16 pages; E2E proves agent_handler bounces from `/bn/registers`, becomes readable on grant, bounces again on revoke
- [x] 2026-12-05 — P9 RBAC tests (13): catalog coherence, PLAN §6 matrix pinned (counts, admin=all, viewer read-only, no auto `report.export`), and a source scanner proving every guard references a real code + every permission is enforced somewhere
- [x] 2026-12-05 — P9 CI (`.github/workflows/ci.yml`): eslint → tsc → vitest → `next build` (dummy env, so a page doing DB work at build time fails loudly) → `pnpm audit --prod --audit-level high`
- [x] 2026-12-05 — P9 dependency audit 3 → 1: overrode `effect` (high, ReDoS in prisma CLI) and `uuid` in `pnpm-workspace.yaml`, verified Excel write/read round-trip + `prisma validate` + seed; `glob` accepted (unreachable, and forcing v14 would break archiver's v7 API)
- [x] 2026-12-05 — P9 `/health` liveness (always 200) + `?deep=1` DB probe (503 when down), throttled 1 query/10s so an unauthenticated flood can't drain the pool. **Verified by stopping MariaDB**: deep → 503, liveness → 200, restored → 200
- [x] 2026-12-05 — P9 `scripts/backup-db.sh` (ShellCheck clean): daily `mysqldump --single-transaction` + gzip integrity check + 7-day rotation, `restore` gated behind `CONFIRM_RESTORE=yes`; `docs/deployment.md` with env vars, cron, UptimeRobot, restore drill and go-live checklist
- [x] 2026-12-05 — **Local tester stack** (`scripts/tester-stack.ps1`, `docs/testing.md`): second instance on **:3005** with its own `grameenbiri_test` DB and `.next-test` build dir, so testers work on the LAN while I keep rebuilding :3003. `stack-check.ts` proves isolation **8/8** (tester accounts rejected on :3003, my admin rejected on :3005, 10 rows vs 0), and my rebuild leaves their stack serving 200 throughout
- [x] 2026-12-05 — Security: MariaDB republished from `0.0.0.0:3307` to **`127.0.0.1:3307`** (the dev root password was reachable from every device on the Wi-Fi, bypassing the app)
- [x] 2026-12-05 — Security: `clientIp()` replaced by `clientIdentity()` — it returned `"unknown"` for every direct client, so all LAN testers + my tests shared ONE rate-limit bucket (10 failures from anyone blocked everybody), and it trusted `X-Forwarded-For` unconditionally (rotate the header → limit never fires). Now trusted-proxy aware, defaulting to per-account keying; 11 unit tests pin both bugs
- [x] 2026-12-07 — **P10 service-test harness**: third database `grameenbiri_service_test` (migrate + seed, idempotent) + `vitest.service.config.mts`, because mocked Prisma cannot prove the append-only triggers, transaction rollback or the atomic oversell guard. `pnpm test` stays DB-free; `pnpm test:service` / `pnpm coverage` run unit+service together so coverage adds up
- [x] 2026-12-07 — P10 service tests: payments (17), movements (20), items (13), packaging (21) — **177 tests total**, `src/server` coverage **12.46% → 30.3%**. Includes a test that the append-only triggers really reject UPDATE/DELETE, that a rejected oversell leaves the balance untouched, and that a packaging correction cascades to later days atomically
- [x] 2026-12-07 — Fixture lessons baked into `test/service-fixtures.ts`: item/warehouse/user are permanent (append-only rows reference them), balances reset per test (movements cannot be deleted), audit rows are asserted by entityId rather than cleaned
- [x] 2026-12-07 — **P10 server-action harness**: `vitest.setup.ts` mocks only `auth()` (switchable session), `redirect()` (capture target, then throw — same control flow) and `getLocale()`; the permission check and the DB write stay REAL. Covers all 12 action files (login excluded — E2E covers it)
- [x] 2026-12-07 — P10 action suites: packaging, payments, warehouses, movements, registers (all ten), agents, items, recipes, reports, settings, sign-out, admin/users — **455 tests, overall 15.06% → 65.29%**, `src/server` 89.25%
- [x] 2026-12-07 — Three more product bugs found by the action suites: (1) a dispatch **oversell** threw `StockError`, which `mapErr` did not handle → 500 instead of `errDispatchQty`; (2) `stock/items` actions used `Number()` on raw input — a P8 gap — so Bengali digits became NaN → Invalid Decimal → 500; (3) `createItem`/`updateItem` skipped `isFinite`, so typing "abc" into a rate field was a 500 (message widened to "enter a valid non-negative number" since it now covers both cases)
- [x] 2026-12-07 — Cross-suite leakage found: the items suites only cleaned in `beforeEach`, so the last test's raw-with-rate survived into the settlement suite and `footerMaterials`' fallback counted it (1 material → 2). Fixed with `afterAll` in both suites **and** stray-`SVC-*` cleanup inside `seedFixtures`, which runs before every suite
- [x] 2026-12-07 — P10 **i18n parity lint** (`src/i18n/messages.test.ts`, 9 tests): namespace/key parity both directions, no blanks, ICU-aware placeholder comparison, hard-coded Bengali scan (allowlist: `৳`, `বাংলা`) — detector itself unit-tested so it cannot pass vacuously
- [x] 2026-12-07 — P10 **auth/credential tests** (10): extracted `authorizeCredentials` out of Auth.js's `Credentials()` config so lockout, per-key rate limit and the `UserSession` registry row are testable; `next/package.json` has no `./server` export so Node's ESM resolver could not load `next-auth`/`next-intl` — fixed with a `next/server` alias + inlining both packages. **Real bug found**: `AuditLog.ip` was `VARCHAR(45)` but holds the rate-limit key `account:<email>`, so long-email failures failed to insert (swallowed by `recordAudit`) and the brute-force limit never fired → widened to `VARCHAR(191)` + migration
- [x] 2026-12-07 — P10 **route-handler tests** (21): `/health` liveness vs `?deep=1` DB probe incl. throttle and no-error-leak, cron token gate (timing-safe, wrong-length rejected before compare, missing `CRON_SECRET`), report download (401/403/404/410, headers, no existence leak), `proxy.ts` auth gate (15 tests: locale prefix preserved in login URL + callback, public paths, session passes)
- [x] 2026-12-07 — P10 **report-fetcher tests** (15): all 9 `REPORTS` fetchers against the real DB — sheet shape, totals math (scrap%, packaging sums, payment groups, batch yield), closed vs open register footer, settlement estimate + dispatch section, `record_not_found`
- [x] 2026-12-07 — P10 **permissions tests** (12): role union, `granted=true` adds / `granted=false` revokes, `requirePermission` throws `PermissionDenied`, `requirePagePermission` redirects (`/login` signed out, `/dashboard` under-privileged) — four probe users with all DB state written in `beforeAll` so `React cache()` can never serve a stale set
- [x] 2026-12-07 — P10 **login action tests** (14): `?error=missing` / `?error=invalid` (refused, thrown, non-string), deep-link destinations keep their locale prefix, open-redirect sanitizer rejects `//host`, `\host` and absolute URLs; `signIn` mock made a `vi.fn` so outcomes are scriptable
- [x] 2026-12-07 — P10 **movement-form component tests** (14, jsdom): live preview math pinned — in/out/signed directions, per-warehouse balance lookup, insufficient blocks submit while negative corrections do not, Bengali digits (`৫০` → 50), mixed-UoM 2 bag + 300 g = 2,300 g, line add/remove/reset
- [x] 2026-12-07 — **Coverage bar MET: overall 65.29% → 77.32%** (≥75% target), 565 tests, `src/server` 89.25%. Gates green: lint 0 · tsc 0 · build 0 · unit 160 · service 565 ×2 (idempotent) · coverage run ×1
- [x] 2026-12-07 — Latent test-infra bug found by the double service run: `movements.service.test.ts` stamped a fixed **2027** date on an append-only row, and after 50 runs those rows exactly filled the `take: 50` window, crowding out the row under test. Fixed by scoping both queries to `from_agent` (no future-dated rows, and an inflow so no balance needed) and stamping `now()` in the kind-filter test — no future-dated rows are ever created again
- [x] 2026-12-07 — P10 **Playwright E2E harness**: a THIRD isolated stack (`scripts/e2e-stack.ps1` → `:3004` / `grameenbiri_e2e` / `.next-e2e`) plus fixed-ID fixtures (`scripts/seed-e2e-fixtures.ts`: viewer account, admin phone, `E2E-WH` warehouse, 3 items, 10 kg balances, `E2E-BOOK`, 3 agents, and ONE pre-closed week for AG-2). Runs are drop-and-re-seed because 7 of the 10 journeys write irreversible data; `workers: 1` + `fullyParallel: false` keep the ordering deterministic
- [x] 2026-12-07 — P10 **10 journeys / 14 tests green on desktop AND mobile (28/28)**: login email+phone+generic failure · register entry → final save → read-only · first-week manual opening + week lock · week-2 carry-forward (জের 1516 carried) · recipe → batch → balances + oversized batch blocked · dispatch → return → settlement → DUE (snapshot DUE == live statement) · packaging Total Pic + running balance · report job → served file · viewer read-allowed / admin-redirected · bn default + `/en` labels & digits. `pnpm test:e2e` (desktop) and `pnpm test:e2e:mobile` both exit 0
- [x] 2026-12-07 — Behaviour the journeys pinned down (previously only read from source): `createRecordAction` redirects to the **sheet**, not the book page; `DailyEntriesForm` stays mounted after final/close and only goes `disabled={!canEdit}` (the movement form *does* unmount); nav groups with children (Stock, Admin) are disclosure **buttons**, not links; dispatch/return actions redirect **without** `?week=`, so the statement must be re-entered after every write; Bengali URLs are bare because `localePrefix: "as-needed"`
- [x] P1 first login working (done 2026-12-04)
- [x] 2026-12-21 — **Client simplification (2026-12-19 call) shipped**: `/agents/[id]` = three-tab
  raw entry (Daily entries · Raw material given **with a date field** · Payments) — no derived
  numbers, no lifecycle; every visual (Excel-style sheet, per-week settlement block, Settle
  action, settlement history) lives on `/agent-report`; **weeks never freeze** — the
  `liveFootersForAgent` chain feeds page, report and settlement from live data; migration
  `20261219010000_drop_week_lifecycle` (WeeklyClosing, RecordMaterial, lifecycle columns,
  legacy carry rows, `register.close` → 25-code catalog). Gates green: tsc 0 · lint 0 ·
  unit 216 · service 727 · coverage **76.28% overall / 93.33% `src/server`** · Playwright
  desktop 19/19 + mobile 20/20 (one observed flake: `08-locale` proxy-cache timing — passes
  in isolation and on re-run)
- [x] 2026-12-21 - **Entry + menus simplification (2026-12-21 call) shipped**: `/agents/[id]`
  rebuilt as one-day forms over a filtered, paginated history (week strip / open-week / Sl.
  card gone - the posted date resolves its week, a corrected date MOVES the row together with
  its stock postings, deletes reverse what they posted, `?edit=` ids are agent-scoped);
  Stock -> Agent Biri = 4 URL-synced tabs, Stock -> Packaged = 3, each action tab =
  form-on-top + filtered history with `returnTo` landing back on its own tab; Packaging =
  inline create/correct form above a filtered list (the modal is gone, a failed correction
  stays in edit mode); **new top-level `/packaging-agents` menu** (searchable list with
  assignment/open/receipt counts, create + per-row edit dialogs with a locked code,
  activate/deactivate); `MovementFilters.q` plus assignment/batch-receipt/entry date+search
  filters sit behind every new bar, including a search box on Raw Material's ledger.
  Gates green: tsc 0 - lint 0 - unit 228 - service 782 - Playwright desktop 22/22 +
  mobile 23/23 (same known `08-locale` flake as above: failed one run, passed the re-run).
- [x] 2026-12-22 - **Daily entries go agent-wise (2026-12-22 call) shipped**: the packaging
  register moved off the `/packaging-agents` landing page onto each agent's statement
  (`/packaging-agents/[id]?tab=entries`, in place of the removed Receipts tab - the header's
  Receipts stat card stays). `PackagingEntry` gained a required `packaging_agent_id` (migration
  `20261222054928_packaging_entry_agent` backfills every existing row to the single live agent,
  so dev's stored balances stay correct): one-row-per-agent-per-day and the running-balance
  chain are now per agent, create validates the agent (`bad_agent` → `err=agent`), `?edit=` is
  agent-scoped, and the correction cascade walks only that agent's later rows. The landing page
  lost its tab bar (`tab-config.ts`/`tabs.tsx` deleted, agent-only msg/err codes), `/packaging`
  lands on the list (no global register URL exists anymore), payment-history rows link to their
  own agent's register tab, and the statement gained the msg/err banners (entry saves AND the
  agent dialogs' saves were silently landing there without one). Orphaned i18n keys removed from
  both catalogs: tabAgents, tabReceipts, noReceipts, colBatchNo, packagingTitle/Subtitle.
  Gates green: tsc 0 - lint 0 - unit 222 - service 60 (the four touched suites) - Playwright
  05-packaging + 13-menus 4/4.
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
| 2026-12-05 | **Bengali digits are input, not just display**: every staff-facing quantity input is `type="text" inputMode="decimal"` (HTML `type=number` hard-rejects ০-৯) and every server parse goes through `parseNum`, which accepts either script. Admin settings stay `type=number` (technical config) |
| 2026-12-05 | Locale: `as-needed` + browser `Accept-Language` was silently flipping Bengali deep links to English for the session. Auth gate now preserves the `bn` prefix (which pins `NEXT_LOCALE=bn`), so `/bn/…` round-trips stay Bengali while `/en/…` stays English |
| 2026-12-05 | `parseNum("")` returns **NaN, never 0** (an empty field must not silently become a zero quantity); all server guards use `Number.isFinite`, since `NaN <= 0` is `false` and would otherwise reach MariaDB as NULL |
| 2026-12-05 | New token `--color-primary-emphasis`: `primary` fails WCAG AA (4.5:1) as small text on a `primary/15` pill, so active nav links use a darkened (light mode) / lightened (dark mode) variant |
| 2026-12-05 | **UAT runs locally, no second hosting slot** (client call). Premium = 3 sites / 80 NPROC and one Next.js ≈ 11 threads; a second app would double deploys. Client tests a local build with a seeded synthetic week, parallel-run compares against the spreadsheet before anything ships |
| 2026-12-05 | Page-level READ guards added (`requirePagePermission` → redirect to /dashboard). Reads redirect rather than throw, because a throw during a page render surfaces as a 500 while a server action should fail loudly |
| 2026-12-05 | Dependency overrides live in `pnpm-workspace.yaml` (pnpm 12 ignores `package.json#pnpm`). `effect` + `uuid` overridden; **`glob` deliberately not** - forcing v14 would break `archiver`/`rimraf` which need the v7 callback API, and the path is unreachable from `writeBuffer()` |
| 2026-12-05 | Two UptimeRobot monitors instead of one: `/health` (dependency-free, "app dead") and `/health?deep=1` (503 on DB failure). The deep probe is throttled to 1 query/10s because it is unauthenticated |
| 2026-12-05 | **Tester access = a second local stack** (client call): :3005 + `grameenbiri_test` + `.next-test`, separate secrets. Rationale: my ~15 rebuilds/day and DB experiments would otherwise break their session, and irreversible actions by testers (close week, final save, change week-start) would break my P4/P5 fixtures. Testers get **both** an admin and a staff account |
| 2026-12-05 | **PWA install testing deferred to the live HTTPS domain** (client call): Chrome only registers a service workers in a secure context, so "Add to home screen" cannot be verified over `http://LAN`. Everything else is testable on LAN |
| 2026-12-05 | `TRUSTED_PROXY=1` is **opt-in** and defaults off: forgetting it costs rate-limit granularity, never security. Untrusted clients are keyed per target account instead of per IP, which also removes the shared-`unknown` bucket |
| 2026-12-07 | **Test strategy for actions** (client call): business logic bar first — `src/server` at 89.25% — then reassess the separate "overall ≥75%" bar, which needs ~763 statements mostly in 16 action files and React UI primitives. Actions chosen next because they hold the permission gates and input parsing; React component coverage deferred and to be documented as an explicit exception if it stays uncovered |
| 2026-12-07 | Action tests mock exactly three things (`auth`, `redirect`, `getLocale`) in `vitest.setup.ts`, never the service layer: the redirect target IS the action's user-visible contract, while the permission check and the database write must stay real to mean anything |
| 2026-12-07 | **Overall 75% bar reached without a blanket component-capture pass** (agent call, within the client's "business logic first" strategy): ranked the remaining gaps by statements and took the four highest-value ones — auth verifier (69), route handlers (55), report fetchers (58), then one jsdom suite for `movement-form.tsx` (62) because it holds the live preview math. shadcn primitives (`ui/form`, `ui/dialog`, …) stay uncovered as a documented exception: they are vendored library code whose behaviour is pinned by the journeys that drive them |
| 2026-12-07 | **E2E runs on a third isolated stack** (PLAN §9): `:3004` + `grameenbiri_e2e` + `.next-e2e`, dropped and re-seeded before every run because 7 of the 10 journeys write irreversible data (final save, week close, batches, dispatches, settlements). Serial execution (`workers: 1`) makes cross-test order deterministic, and the mobile viewport gets its own `-Fresh` (`pnpm test:e2e:mobile`) since the desktop run has already written to the database |
| 2026-12-08 | **Locale detection is OFF** (client call, found live on grameenbiri.in): the deployed site served `/en/login` because next-intl negotiated from `Accept-Language`. `localeDetection: false` makes bare URLs always Bengali; English is reached only by an explicit `/en/...` URL or the language picker (which navigates rather than setting a cookie, so it is unaffected). The P9 proxy fix that preserved the `bn` prefix stays as belt-and-braces |
| 2026-12-19 | **Agent page = raw entry only** (client): three URL tabs — Daily entries / Raw material given / Payments — and NOTHING derived on `/agents/[id]` (footer, settlement, history all moved to `/agent-report`, which gained a per-week settlement block, the Settle button and the settlement history). A "View report" link bridges the two |
| 2026-12-19 | **Weeks never freeze** (client): final-save / close / reopen removed end-to-end. জের carry-forward, DUE and settlement are computed LIVE from the previous week's current data by `liveFootersForAgent()` — one chain feeds the agent page, the report and settlement, so they can never disagree. Migration `20261219010000_drop_week_lifecycle` drops `WeeklyClosing` + `RecordMaterial`, the lifecycle columns on `weekly_records`, the legacy carry rows in `record_movements` and the `register.close` permission (catalog now 25 codes) |
| 2026-12-19 | Settlement computes for OPEN weeks: the `not_closed` / `earlier_open` guards are gone and the shortfall chain folds every earlier week live. `settleAction` still writes the immutable `AgentSettlement` snapshot, but redirects back to the report's own filtered view (`agentId/from/to`) |
| 2026-12-19 | Raw-material hand-over gained a **date field** (defaults to today): day-to-day entry can be backdated onto the right day row of the report instead of always stamping "now" |
| 2026-12-21 | **Settlement removed entirely** (client): the Weekly statement block, Settle action and settlement history are off `/agent-report`, the `agent_statement` report is off `/reports` (registry now 9), `settleAction` + `settlement.ts` and their suites are deleted, `AgentSettlement` is dropped by migration `20261221120000_drop_agent_settlement` (historical `agent_settled` audit rows deliberately stay — AuditLog is trigger-blocked from DELETE), and `agent.settlement_write` leaves the RBAC catalog (now 23 codes; seed reports admin 23 / agent_handler 12). `limitingExpected` moved into `expected.ts`, which the `/agents` "Expected biri" column still needs |
| 2026-12-22 | **Packaging entries are agent-wise** (client): "Daily entries" left the `/packaging-agents` landing page for the agent's own statement, replacing the Receipts tab (its history is reachable nowhere else now; the header stat card keeps the count). Migration `20261222054928_packaging_entry_agent` makes `packaging_agent_id` required and backfills all existing rows to the one live agent - with a single agent the old global running-balance chain IS that agent's chain, so stored balances stay correct. One-row-per-day and the balance cascade are per agent from now on; reports/dashboard stay company-wide aggregates |

| 2026-12-22 | **"Expected biri" → "Expected finished product"** (client): the /agents column's key is now `colExpectedFinished` (en + bn; the e2e/04 header pin moved with it), and the agent page's Daily entries form gained a LIVE readout beside Net — the form is a client component fed the `expected.ts` baseline and shows `baseline + edited row's saved net − typed net`, i.e. exactly what the column will read AFTER the save. Scrap and the date never move a cumulative figure, so neither feeds the preview; a null baseline with nothing typed reads "—" and a would-be overshoot is red, matching the column's own rules |

| 2026-12-23 | **Packaged IN restored on the entry itself** (client, during live UAT: "no receipt tab — add it to the stock directly"): a packaging entry with brand counts now posts `from_packaging` IN itself, one line per counted brand under its mapped item (falling back to the single packet item while no brand split is mapped), into an output warehouse the form asks for. Create mode asks for bindu/gram/filter/other again (they ARE the packaged product; totalPic stops being permanently 0), the OUT half stays on the assignment, and a money-only row still posts nothing. New `PackagingError` codes `conversion_missing` / `bad_output` map to `err=conversion` / `err=output` (keys were still in both catalogs), and every rejection this form can get back is preflighted client-side so a rejected submit can never empty the fields |
| 2026-12-23 | **Two bugs found by the live UI run** (fixed same day): (1) the Agent Biri assign form's "From received batch" picker posted `receivedMovementId` and the service stored it, but `assignBiriAction` never read FormData — every assignment silently lost the link to its inflow (`BiriAssignment.receivedMovementId` always NULL); it now persists it and refuses an id that is not a real `biri_received` row (`err=not_found`). (2) a packaging entry rejected server-side (duplicate day) came back with the form RESET, so the user retyped the whole row — the duplicate-day / missing-warehouse / unmapped-brand cases are now blocked before submit with an inline message and the values kept |
| 2026-12-23 | **Stock rows display the SHEET date, the database keeps the save time** (client): a daily entry's `biri_received` postings keep `occurredAt = when the save ran` — reports and payment history read that timestamp and must not move — while `listMovements` now resolves a `displayDate` from the entry's `entryDate` for the assign picker and every ledger (table + mobile card). An entry written for 24 Nov and saved on the 23rd reads "2026-11-24" in the UI and stays stamped 23 Nov in `stock_movements` |
| 2026-12-23 | **New permission `recipe.activate` (catalog now 24 codes)** (client: "let staff work smoothly without breaking RBAC"): activating/archiving a recipe left the recipe→batch flow needing an admin login, because the status action sat behind `recipe.manage`. `recipe.activate` is granted to `agent_handler` (who already holds `production.batch_write`) and admin, gates `setRecipeStatusAction` and both `SetStatusForm`s; **creating** recipes stays `recipe.manage` (admin-only), like items and warehouses. PLAN §6 matrix row added; packaging / register_entry / viewer explicitly do not get it |

## Blockers / open questions

- **First-ever week's manual opening has no entry UI**: the Excel types opening balances (and a
  Pre-Adv amount) on Sl. No. 01, but the app has no form for it — week 1 starts at 0/0. The live
  chain already counts manual `opening` rows if they exist, so only the FORM is missing. Confirm
  with the client whether v1 needs it.
