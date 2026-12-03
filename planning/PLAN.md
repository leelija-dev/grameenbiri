# Grameen Biri — Consolidated Project Plan

> **Codename:** Grameen Biri (temporary — client may rename later)
> **Repo:** `git@github.com:leelija-dev/grameenbiri.git` (private)
> **Status:** plan approved — see `planning/tracking/STATUS.md` for build progress
> **Supersedes:** all earlier discussion in the DeepSeek threads and plan sessions (see §Decisions register)

---

## 1. Overview

An internal web system for a bidi (cigarette) manufacturing business, replacing the
manual `Biri Group.xlsx` registers. ≤500 users. Single organization.

**Core flows:** raw stock → blend recipes → agent dispatch → weekly registers
(agents) → packaging → manual payments → reports. Fully bilingual (bn/en),
responsive, installable PWA.

**Quality goals (client's words):** fast to develop, secure, user-friendly.

## 2. Decisions register (all client-confirmed)

| Area | Decision |
|---|---|
| Domain | Bidi manufacturing ledger system |
| Hosting | **Hostinger Premium shared hosting** (no Python, no PostgreSQL, no Redis, no Docker, no background workers, 120 s request cap) |
| Backend | **Next.js full-stack** — Route Handlers + Server Actions (FastAPI dropped: hosting has no Python) |
| Database | **MariaDB** via **Prisma** (PostgreSQL unavailable on shared hosting) |
| Auth | **Auth.js v5 (NextAuth)** — sessions in MariaDB (no Redis) |
| Architecture | Single same-origin Next.js app (no separate API/BFF process) |
| Repo layout | **Single flat Next.js app** + `docs/` + `planning/` + `planning/tracking/` |
| Tenancy | Single organization |
| Roles | admin, agent_handler, packaging, register_entry, viewer — multi-role per user; admin toggles `register.read` (for agent handlers) and `report.export` per user |
| Agents | External parties, no login; `agents.pay_per_biri` admin-editable; material list varies per agent |
| Registers | Staff-owned books (Muntu/Suman/Rejaul/Bani/Register 04…); weekly records with per-week `Sl. No.` code; ≤7 day rows (fewer allowed); values in **pic**; **final on save** (admin-only corrections); week starts **Monday** (configurable in settings) |
| Formulas | খরচ = (net+scrap) × item consumption rate (history kept) · জের = (opening + all received) − খরচ → carries forward as next opening · হপ্তা = total_net × pay_per_biri (scrap pays 0) · scrap% = scrap/(net+scrap) · **DUE = paid + advance − earned**, cumulative across weeks |
| UoM | gram/pic/packet/bag + conversions (global defaults + per-item overrides), **mixed-UoM movements allowed** |
| Recipes | Named blend templates (no AI), ratio sum = 100, versioned draft/active/archived |
| Payments | Manual records only, no gateway |
| i18n | Fully bilingual bn/en, bn default, **digits follow locale** (০-৯ / 0-9) |
| Login | Email OR phone + password; no 2FA/OTP in v1 |
| PWA | Installable, mobile-first, NetworkOnly (no offline entry in v1) |
| Theme | Light default + dark mode |
| Design | **Same design/styling as evolviot-attendance** (port `ui` package) |
| Monitoring | **UptimeRobot free** (5-min ping = alerts + keeps idle app warm) |
| Backups | **Hostinger weekly auto-backup (primary)** + daily on-hosting dumps purged after weekly lands (SSH cron); **no cloud copy** |
| Deploy | **GitHub → hPanel auto-deploy** (standalone output, rollback); env vars in hPanel; auto-SSL; domain added later |
| Scope | **Everything in v1** — no phased releases |
| Timeline | Dev as fast as possible → **client demo** → live-user testing (UAT) → parallel-run week → launch. **≈ 4–5 weeks** |
| Testing | Vitest (≥85% business-logic coverage) + Playwright locally, **synthetic data only** (privacy), UAT script + parallel-run sign-off |
| Docs | All planning material in `planning/`; development-status tracking in `planning/tracking/` |

## 3. Stack & constraints

```
GitHub ──push──▶ Hostinger hPanel (auto-build, standalone output, rollback)
                     │
              ┌──────┴───────┐
              │  ONE Next.js 16 app (TypeScript strict)
              │  UI + Route Handlers (API) + Server Actions
              └──────┬───────┘
                     │ Prisma
              ┌──────┴───────┐
              │ MariaDB       │  ← sessions, job queue, audit, all data
              └──────────────┘
   hostinger cron ──▶ /api/cron/* (secret) ──▶ report jobs, backups, retention
   UptimeRobot ──▶ /health every 5 min (alerts + warm-up)
```

**Hard hosting constraints the design respects:**

1. **≤120 s/request** → every report/export goes through a DB queue table + cron
2. **App stops when idle** → UptimeRobot ping doubles as warm-up (always on)
3. **One Node app per plan** (NPROC 80; Next.js ≈ 11 threads; builds spike +70) → single app, deploy off-peak; client must not add other Node apps to this plan
4. **20 GB / 2 GB RAM / 1 core shared** → cursor pagination, indexed list queries, Prisma pool ≤ 10
5. **MariaDB limits** → 10 DBs, 3 GB each (we use 1), 50 connections/user
6. **Weekly-only Hostinger backup** → daily-dump-until-weekly script closes the 7-day gap
7. **Filesystem wiped on redeploy** → generated report files stored **in DB** with expiry cleanup
8. **No inbound WebSockets** → none used

## 4. Repo layout

```
grameenbiri/
├── src/
│   ├── app/                  Next.js App Router (routes, API, cron)
│   ├── components/           feature components (+ ui/ ported from evolviot)
│   ├── lib/                  auth, prisma client, permissions, i18n, utils
│   ├── server/               services (business logic), repositories
│   └── messages/             bn.json / en.json
├── prisma/                   schema.prisma, migrations, seeds (roles/permissions/uom)
├── e2e/                      Playwright journeys
├── docs/                     architecture, database-schema, security, deployment, development, api
├── planning/                 ← this folder: source material + plan
│   └── tracking/             STATUS.md + per-phase notes
└── AGENTS.md                 scope map + engineering rules
```

**Design rules (carried from evolviot-attendance):**
- Business logic lives in `src/server/` services — never in components or route handlers
- Route Handlers/Server Actions = thin orchestration → service → repository (Prisma) → MariaDB
- All stock/money mutations run in **one DB transaction** with `SELECT … FOR UPDATE` row locks
- Every mutation writes `audit_logs` (append-only)
- No raw SQL outside repositories; no business formulas in the UI (UI previews only, server is source of truth)

## 5. Data model

All money in **Taka (BDT)**, weights in **grams**, counts in **pic**.
Every mutable table: `created_at / updated_at / deleted_at` (soft delete).

### 5.1 Identity & access
| Table | Key fields |
|---|---|
| `accounts` | id, email?, phone?, password_hash, name, is_active, is_superadmin, locale (`bn`/`en`) |
| `sessions` | Auth.js session store (account/session/verification tables) |
| `roles` | id, code (`admin`, `agent_handler`, `packaging`, `register_entry`, `viewer`), name_bn, name_en |
| `permissions` | id, code (catalog below), name_bn, name_en |
| `role_permissions` | role_id, permission_id |
| `user_roles` | account_id, role_id (multi-role, union) |
| `audit_logs` | id, account_id, action, entity, entity_id, before_json, after_json, ip, request_id, created_at — **insert-only** |

### 5.2 Stock & warehouse
| Table | Key fields |
|---|---|
| `warehouses` | id, code, name_bn, name_en, is_active |
| `uom` | id, code (`gram`, `pic`, `packet`, `bag`, `piece`…), name_bn, name_en, kind |
| `uom_conversions` | id, stock_item_id? (null = global), from_uom, to_uom, factor — item-specific overrides |
| `stock_items` | id, code, name_bn, name_en, uom_id (base), kind (`raw`, `brand`, `blend`, `finished`, `packaging_material`), reorder_level, **consumption_per_pic** (current rate) |
| `stock_item_rates` | stock_item_id, consumption_per_pic, effective_from, created_by — **rate history** |
| `stock_balances` | stock_item_id, warehouse_id, quantity `DECIMAL(18,3)` — updated only in transactions |
| `stock_movements` | id, type (`opening`, `purchase`, `mix_in`, `mix_out`, `to_agent`, `from_agent`, `to_packaging`, `adjustment`, `return`), stock_item_id, warehouse_id, qty_base, original JSON (mixed UoM display), ref_type, ref_id, account_id, note, occurred_at — **append-only** |
| `recipes` | id, code, name_bn, name_en, version, status (`draft`,`active`,`archived`), expected_yield_pct |
| `recipe_items` | recipe_id, stock_item_id, ratio `DECIMAL(8,4)` — must sum 100 |
| `production_batches` | id, recipe_id, warehouse_id, batch_no, input_qty, output_qty, loss_qty, produced_at, note |
| `production_batch_items` | batch_id, stock_item_id, qty consumed |

### 5.3 Registers (core module)
| Table | Key fields |
|---|---|
| `register_books` | id, code, name, **staff_account_id** (ownership → permissions), is_active |
| `weekly_records` | id, record_code (per-book per-week `Sl. No.`), register_book_id, agent_id, week_start (Mon), week_end, status (`open`,`closed`), opening_source (`manual`\|`carry`), is_final, closed_at |
| `register_daily_entries` | id, weekly_record_id, entry_date, net_qty, scrap_qty, total_qty — unique(record, date); `total = net + scrap` enforced |
| `record_movements` | id, weekly_record_id, type (`opening`,`given`(আমাক),`received`(পাওয়া),`return`(রিটার্ন)), stock_item_id, qty_base, original JSON, occurred_at, note |
| `record_payments` | id, weekly_record_id, kind (`pre_adv`,`advance`,`payment`,`a_c_pay`), amount, paid_on, note |
| `record_materials` | id, weekly_record_id, stock_item_id, provided, expense, balance — per-material footer rows |
| `weekly_closings` | id, weekly_record_id, snapshot (net, scrap, scrap_pct, হপ্তা, total_pay, due, per-material জের), computed_at — **immutable** |

**Rules:**
- Opening of week N = closing of week N−1 (auto carry-forward at record creation)
- **First-ever record** per book+agent: one-time manual opening, locked after save
- Save = final: service + DB trigger reject business-field UPDATEs; corrections only via admin corrections surface (reason + audit)
- Week close → snapshot → next week auto-created suggestion

### 5.4 Agents (external)
| Table | Key fields |
|---|---|
| `agents` | id, code, name, phone, address, **pay_per_biri**, is_active |
| `agent_materials` | agent_id, stock_item_id, is_active — material footer list (varies by agent) |
| `agent_dispatches` | id, agent_id, status (`open`,`partial`,`closed`), dispatched_at |
| `agent_dispatch_items` | dispatch_id, stock_item_id, qty_sent, qty_returned, return_date |
| `agent_settlements` | id, agent_id, period, sent_qty, returned_qty, loss_qty, rate, amount, dues, settled_at |

**DUE** = paid + advance − earned (হপ্তা), cumulative, carried across weeks; negative shown red.

### 5.5 Packaging (mirrors `product packaging.png`)
| Table | Key fields |
|---|---|
| `packaging_entries` | id, entry_date, **bindu, gram, filter, other** (brand columns — brands are stock items), total_pic (auto = sum), bag, work, pay_date, pay_amount, balance, remarks, account_id |

### 5.6 Payments (manual)
| Table | Key fields |
|---|---|
| `payment_records` | id, party_type (`weekly_record`,`agent`,`staff`), party_id, kind (`advance`,`payment`,`due`,`a_c_pay`), amount, paid_on, method (`cash`,`bank`,`bKash`…), note, recorded_by |

### 5.7 Jobs & config
| Table | Key fields |
|---|---|
| `job_queue` | id, kind (`report`), params_json, status (`pending`,`running`,`done`,`failed`), result_bytes LONGBLOB?, result_expires_at, requested_by — processed by cron |
| `app_settings` | singleton: week_start_day (default 1/Monday), currency, default_locale, password policy, session lifetime (admin-set) |
| `notifications` | id, account_id, title_bn/en, body_bn/en, read_at |

**i18n:** `name_bn`/`name_en` columns for data; `src/messages/bn.json` + `en.json` for UI chrome; bn default.

## 6. RBAC permission matrix

Roles (seeded): `admin`, `agent_handler`, `packaging`, `register_entry`, `viewer`.
**Multi-role per user → permission union.** Admin controls two toggles per user:
`register.read` (agent-handler visibility) and `report.export`.

| Permission | admin | agent_handler¹ | packaging | register_entry² | viewer |
|---|:-:|:-:|:-:|:-:|:-:|
| `user.manage` `role.manage` `settings.manage` `audit.read` | ✅ | – | – | – | – |
| `stock.read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `stock.write` `production.batch_write` | ✅ | ✅ | ✅ | – | – |
| `warehouse.manage` `recipe.manage` | ✅ | – | – | – | – |
| `recipe.read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `register.entry` `register.close` | ✅ | – | – | ✅ (own book) | – |
| `register.assign_books` | ✅ | – | – | – | – |
| `agent.manage` `agent.dispatch_write` `agent.settlement_write` | ✅ | ✅ | – | – | – |
| `agent.read` `packaging.read` `payment.read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `packaging.entry` | ✅ | – | ✅ | – | – |
| `payment.write` | ✅ | ✅ | ✅ | ✅ (own records) | – |
| `report.read` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `report.export` | ✅ | **admin-decided** | **admin-decided** | **admin-decided** | **admin-decided** |
| `register.read` | ✅ | **admin-decided** | ✅ | ✅ (own) | ✅ |

¹ default: no register read — granted per user by admin.
² scoped to own book via `register_books.staff_account_id`.

**Three enforcement layers:** (1) nav/UI hiding (UX only) → (2) server layout/session permission check →
(3) **service-layer permission guard + repository row-scoping** (book ownership enforced in queries).
Permission-catalog test: every guard code must exist in seeds (test-enforced).

**Corrections:** staff see *"Save cannot be changed after saving — ask admin; double-check before final save"*
confirm dialog; post-save read-only; **admin-only corrections surface** (reason mandatory → audit).

## 7. Module specs

- **M1 Auth** — Auth.js v5 credentials (email OR phone), MariaDB sessions, HttpOnly cookie, admin-set lifetime, lockout + rate limit (DB-backed), logout-all, audit.
- **M2 Dashboard** — role-aware KPIs; navigator grid (books × week, entry counts, status, quick-open).
- **M3 Stock** — items/UoM/warehouse CRUD; movement entry with **mixed-UoM input** ("2 bag + 300 g" → base + originals), live balance preview, insufficient-stock blocked; history + filters.
- **M4 Recipes** — ratio editor with live sum badge (must = 100), versioning; batch screen: required-vs-available → single transaction (consume raws, create blend, record loss, yield).
- **M5 Registers** — book list (own/all) → weekly grid → record detail: opening (auto/manual), daily rows (pic), movements (আমাক/পাওয়া/রিটার্ন), payments, **live footer** (per-material provided/খরচ/জের, totals, scrap%, হপ্তা, Total Pay, DUE-red), final-save flow, close + carry-forward.
- **M6 Agents** — CRUD (+pay_per_biri, material list), dispatch/return (mixed UoM), settlements, statement report.
- **M7 Packaging** — grid = Date | Bindu | Gram | Filter | Other | Total Pic (auto) | Bag | Work | Pay Dt. | Pay | Balance | Remarks; brands from stock items; final-save rule.
- **M8 Payments** — manual records per party, running balances, DUE ledger.
- **M9 Reports** — DB queue + cron; PDF/Excel (exceljs / pdf libs) stored in DB with expiry; set: stock ledger, weekly register (sheet format), scrap% analysis, agent statement, packaging summary, payment/dues, batches, audit; filters; export permission.
- **M10 Admin** — users/roles/permission toggles, book assignment, corrections surface, audit viewer, settings (week start, locale, password policy, session lifetime).
- **M11 PWA + i18n** — manifest, install banner, bn/en toggle, locale digits, NetworkOnly service worker, dark mode (light default).

## 8. Security design

- **Auth:** Auth.js v5, argon2/bcrypt hashes, DB sessions (revocable), admin-configurable lifetime, lockout, rate limits (DB-backed, trusted-proxy aware)
- **AuthZ:** three layers (§6); row-scoping in repositories
- **Integrity:** all balance ops in one transaction + `FOR UPDATE`; append-only ledgers & audit (UPDATE/DELETE rejected at service + DB level); `DECIMAL` everywhere; constraints (`total=net+scrap`, ratio=100, unique week code, unique record+date); server-side computation of carry-forward/DUE; final-save flag
- **API:** strict validation on every input, CSRF (Auth.js + SameSite), same-origin only, security headers once in `lib/security-headers` (CSP, HSTS, X-Frame-Options DENY, nosniff), generic error messages (details to logs), secret-protected `/api/cron/*`
- **Ops:** secrets only in hPanel env vars (never in git/images), auto-SSL, private repo, dependency audits in CI (`pnpm audit`), non-negotiable `.gitignore`
- **Audit:** every mutation → `audit_logs`; login/permission events always; viewer in admin
- **v1 exclusions:** no 2FA, no OTP, no payment gateway (nothing PCI), password-only login

## 9. Testing strategy

- **Vitest unit:** formulas (খরচ/জের/হপ্তা/DUE/scrap%), ratio validation, UoM chaining, carry-forward, sequence codes, bn/en digit conversion, mixed-UoM parser
- **Vitest service:** transaction rollback, concurrent movement safety, final-save rejection, book row-scoping, permission matrix (every guard × role)
- **Vitest route:** endpoint auth/validation/CSRF
- **Playwright E2E (local, desktop + mobile viewport):** 10 critical journeys — login (email+phone), register entry→final save→read-only, first-week manual opening + lock, week-2 carry-forward, recipe→batch→balances atomic + insufficient blocked, dispatch→return→settlement→DUE, packaging totals, report job→download, viewer 403, bn locale digits/labels, PWA install
- **i18n lint:** no hard-coded strings; bn+en catalogs complete
- **Quality gates (CI):** `biome lint+format` → `tsc --noEmit` → `vitest run` → `pnpm audit` → Playwright on main
- **Coverage:** ≥85% business logic (`src/server/`), overall ≥75%
- **Data:** synthetic fixtures only (privacy) — no real ledger values in tests
- **UAT:** written script (any tester) → seed synthetic week → 1–2 sessions → **parallel-run week vs spreadsheet (must match to gram & taka)** → sign-off → launch
- **Pre-launch security:** permission-matrix tests, dependency audit, headers check, auth-flow review

## 10. Deployment (Hostinger Premium)

- **Flow:** push `main` → hPanel GitHub integration builds (standalone output) → app runs; rollback to earlier deployment available
- **Env:** all secrets/config in hPanel env vars; separate values per env (UAT vs prod via separate app/DB if needed — decide at setup: single app + separate DB name for UAT)
- **Cron:** hostinger cron → `GET /api/cron/<task>?token=…` (secret): report jobs (every 5 min), queue retention cleanup (daily), **daily DB dump + purge-after-weekly logic** (see backups)
- **Backups:** Hostinger weekly auto (primary) + **daily on-hosting dump kept only until weekly lands, then purged** (SSH cron; restore drill documented in `docs/deployment.md`)
- **Monitoring:** UptimeRobot → `/health` every 5 min (alert email + warm-up)
- **Domain:** later; until then hPanel temporary domain works (HTTP)
- **UAT environment:** second Node app slot on same plan (3-website limit) **or** same app with a UAT database — pick during P9; note process budget (80 NPROC, one Next.js ≈ 11 threads)
- **Go-live checklist** in `docs/deployment.md`: env vars, cron, UptimeRobot, backups verified, admin seeded, restore drill done

## 11. Build order & timeline

| Phase | Deliverable |
|---|---|
| **P0 Foundation** | Next.js 16 scaffold, Prisma + MariaDB schema, Auth.js v5, evolviot ui port, i18n (bn/en), lint/CI gates, AGENTS.md, docs skeleton |
| **P1 Identity** | Login (email/phone), roles/permission seeds, permission guards, audit log, admin user editor |
| **P2 Stock core** | UoM + conversions, items, warehouses, movements (mixed UoM), balances, rate history, transaction guards |
| **P3 Recipes** | Templates (ratio validation), batch production, yields |
| **P4 Registers** | Books/agents/weekly records, daily rows, movements, payments, **live footer formulas**, final-save, close + carry-forward, navigator grid |
| **P5 Agents** | CRUD, pay_per_biri, materials, dispatch/return, settlements, DUE |
| **P6 Packaging + Payments** | Grid, payment records, balances |
| **P7 Reports** | Job queue + cron, report set, download center, export permission |
| **P8 UX polish** | PWA, dark mode, locale digits, mobile pass, dashboard KPIs *(parallel)* |
| **P9 Hardening** | Security headers, rate limits, CSRF, cron + backups + UptimeRobot, UAT env *(parallel)* |
| **P10 Tests** | Full suites, coverage bar, E2E journeys → **client demo** |
| **P11 UAT** | UAT sessions → feedback fixes → **parallel-run week** → sign-off |
| **P12 Launch** | hPanel deploy, cron live, monitoring, docs handover |

**Timeline ≈ 4–5 weeks** (dev compressed as fast as possible; parallel-run week is the non-compressible floor).

**Definition of Done (every feature):** code + unit tests (formulas covered) · permission guard + matrix test · bn+en strings · audit on mutations · mobile+desktop checked · E2E updated if user-facing · Conventional Commit.

## 12. Working agreement

- Development on branch **`dev`** (agent branch) → client merges/reviews → `main` (client-pushed; agent push to `main` is permission-denied by design)
- Commits: Conventional Commits; **client pushes** (agent notifies after each commit)
- Durable decisions live in this file / `docs/` — not in session history
- Planning material in `planning/`; build tracking in `planning/tracking/STATUS.md`
