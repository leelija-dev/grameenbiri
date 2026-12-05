# Local testing — two isolated stacks

Testers use the app on the LAN while I keep working on the same machine.
Nothing is shared except the computer: **different port, different database,
different build directory.**

| | Mine (working) | Testers |
|---|---|---|
| URL | `http://localhost:3003` | **`http://192.168.1.103:3005`** |
| Database | `grameenbiri` | `grameenbiri_test` |
| Build dir | `.next` | `.next-test` |
| Secrets | `.env` | `.env.test.local` (generated, gitignored) |
| Accounts | `admin@grameenbiri.local` | `tester.admin@…`, `tester.staff@…` |

Because the build directories are separate, I can rebuild and restart my stack
without touching theirs — and wipe their database without touching mine.

---

## Credentials for testers

| Role | Email | Password |
|---|---|---|
| **Admin** — full access: settings, users, close week, corrections | `tester.admin@grameenbiri.local` | `Admin#Test2026` |
| **Staff** — register entry (day-to-day data entry, read-only elsewhere) | `tester.staff@grameenbiri.local` | `Staff#Test2026` |

Give testers the **staff** account unless you want them reviewing admin
screens. Both only work on **port 3005**.

> These two accounts exist only in `grameenbiri_test`. They are not in
> production, and `scripts/seed-test-accounts.ts` refuses to run against any
> database whose name does not end in `_test`.

---

## Starting, stopping, resetting

```powershell
# first run: creates the database, migrates, seeds, builds, starts
powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1 -Setup

# afterwards: start (builds only if .next-test is missing)
powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1

# after code changes, to refresh what testers see
powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1 -Build

# throw their data away and re-seed from scratch
powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1 -Reset

# stop only the tester instance (never touches :3003)
powershell -ExecutionPolicy Bypass -File scripts\tester-stack.ps1 -Stop
```

`-ExecutionPolicy Bypass` is needed because Windows blocks `.ps1` by default.

Generated on first run, in `.env.test.local` (gitignored): `DATABASE_URL`,
`AUTH_SECRET`, `CRON_SECRET`, plus the bootstrap admin credentials. The file
is reused afterwards — regenerating it would sign every tester out.

---

## Proving the isolation

```powershell
$env:PW_CHANNEL="chrome"; pnpm exec tsx scripts\stack-check.ts
```

Expected **8/8**: both stacks healthy · both tester accounts work on `:3005`
· `tester.admin` is **rejected** on `:3003` · `admin` is **rejected** on
`:3005` · the two databases hold different data.

Run it after any change to `scripts/tester-stack.ps1`, `next.config.ts` or
`docker-compose.yml`.

---

## What is *not* isolated (please read)

- **The MariaDB container is shared.** Both databases live in
  `grameenbiri-dev-db`. If I stop or recreate that container, **both** stacks
  go down. I avoid doing it while testers are active — tell me when a session
  is running.
- **`node_modules` is shared.** If I change dependencies, their already-running
  process is fine, but their *next* `-Build` picks up the new code.
- **The machine is shared.** Two `next start` processes plus MariaDB; local
  resources only, no effect on Hostinger.

## Known limitations

- **Plain HTTP.** Credentials travel in cleartext on the Wi-Fi. Fine on a
  trusted home/office network; not on public Wi-Fi.
- **PWA install will not work.** Chrome only registers a service worker in a
  secure context (HTTPS or `localhost`), so "Add to home screen" fails on
  `http://192.168.1.103`. Per the P9 decision, install testing happens on the
  live HTTPS domain after launch. Everything else (pages, data, dark mode,
  Bengali) works normally.
- **LAN only.** The URL above works for devices on the same Wi-Fi. It is not
  reachable from outside your network, and no port-forwarding exists.

## If testers cannot connect

1. On the tester device open `http://192.168.1.103:3005/health` — you should
   see `{"status":"ok",...}`.
2. If it times out, the machine's firewall is blocking node.exe. The existing
   rules already allow TCP for `node.exe` on Private and Public profiles, so
   first confirm the device is on the **same Wi-Fi** and that the IP is still
   `192.168.1.103` (`ipconfig` — DHCP can change it).
3. Still blocked? From an **elevated** PowerShell:
   ```powershell
   New-NetFirewallRule -DisplayName "Grameen Biri tester stack" `
     -Direction Inbound -Protocol TCP -LocalPort 3005 -Action Allow -Profile Private,Public
   ```
4. The MariaDB port (`3307`) is deliberately bound to `127.0.0.1` only —
   testers never need it, and exposing it would put the dev database on the
   Wi-Fi.
