// P9 E2E: prove layer-3 READ guards block a direct URL hit.
//
// Background: the admin toggle can only ADD register.read (a revoke deletes
// the override row, which restores the role union - so for register_entry,
// which already grants it, unchecking is a no-op). agent_handler is the role
// that does NOT grant register.read, so that is the user this must prove.
//
//   1. temp agent_handler user -> /bn/registers must bounce to /dashboard
//   2. admin grants register.read via the real toggle -> now readable
//   3. admin revokes it -> bounces again
//   4. temp user is always deleted, even if an assertion throws
import "dotenv/config";

import type { PrismaClient } from "../src/generated/prisma/client";

const BASE = process.env.BASE_URL ?? "http://localhost:3003";
const EMAIL = "readguard@test.local";

async function setup(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.user.findUnique({ where: { email: EMAIL } });
  if (existing) await prisma.user.delete({ where: { id: existing.id } });

  const role = await prisma.role.findUniqueOrThrow({ where: { code: "agent_handler" } });
  const bcrypt = await import("bcryptjs");
  await prisma.user.create({
    data: {
      email: EMAIL,
      name: "Read Guard Probe",
      passwordHash: await bcrypt.hash("testpass123", 10),
      locale: "bn",
      roles: { create: [{ roleId: role.id }] },
    },
  });
}

async function teardown(prisma: PrismaClient): Promise<void> {
  const u = await prisma.user.findUnique({ where: { email: EMAIL } });
  if (u) await prisma.user.delete({ where: { id: u.id } });
}

async function main(): Promise<void> {
  const { PrismaMariaDb } = await import("@prisma/adapter-mariadb");
  const { PrismaClient } = await import("../src/generated/prisma/client");
  const prisma = new PrismaClient({
    adapter: new PrismaMariaDb(process.env.DATABASE_URL ?? ""),
  }) as PrismaClient;

  const { chromium } = await import("playwright");
  const browser = await chromium.launch(
    process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
  );

  const results: { name: string; pass: boolean; detail?: string }[] = [];
  const record = (name: string, pass: boolean, detail?: string) => {
    results.push({ name, pass, detail });
    console.log(`${pass ? "ok  " : "FAIL"} ${name}${detail ? " - " + detail : ""}`);
  };

  const login = async (page: import("playwright").Page, id: string, pw: string) => {
    await page.goto(`${BASE}/bn/login`, { waitUntil: "networkidle" });
    await page.fill('input[name="identifier"]', id);
    await page.fill('input[type="password"]', pw);
    await page.click('form:has(input[name="identifier"]) button[type="submit"]');
    await page.waitForURL(/dashboard/, { timeout: 15000 });
  };

  /** Set the register.read override for the probe user through the admin UI. */
  const setToggle = async (
    admin: import("playwright").Page,
    want: boolean,
  ): Promise<string> => {
    await admin.goto(`${BASE}/bn/admin/users`, { waitUntil: "networkidle" });
    const opened = await admin.evaluate((email) => {
      const rows = Array.from(document.querySelectorAll("tbody tr"));
      const row = rows.find((r) => r.textContent?.includes(email));
      if (!row) return "row-not-found";
      const btn = row.querySelector("button");
      if (!btn) return "no-button";
      btn.click();
      return "opened";
    }, EMAIL);
    await admin.waitForTimeout(700);

    const state = await admin.evaluate(() => {
      const hidden = document.querySelector<HTMLInputElement>(
        'input[name="has_register_read"]',
      );
      if (!hidden) return null;
      const box = hidden
        .closest("form")
        ?.querySelector<HTMLInputElement>('input[name="toggle_register_read"]');
      return { current: hidden.value, checked: !!box?.checked };
    });
    if (!state) {
      await admin.keyboard.press("Escape");
      return `${opened}/dialog-not-found`;
    }
    if (state.checked === want) {
      await admin.keyboard.press("Escape");
      return `already-${want}`;
    }

    await admin.evaluate((shouldCheck) => {
      const hidden = document.querySelector<HTMLInputElement>(
        'input[name="has_register_read"]',
      );
      if (!hidden) throw new Error("hidden state input missing");
      const box = hidden
        .closest("form")
        ?.querySelector<HTMLInputElement>('input[name="toggle_register_read"]');
      if (!box) throw new Error("checkbox missing");
      if (box.checked !== shouldCheck) box.click();
    }, want);
    await admin.waitForTimeout(200);
    await admin.evaluate(() => {
      const hidden = document.querySelector('input[name="has_register_read"]');
      const form = hidden?.closest("form");
      const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
      (submit ?? form?.querySelector("button"))?.click();
    });
    await admin.waitForTimeout(2500);
    return `flipped-to-${want} (was ${state.current})`;
  };

  await setup(prisma);

  const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const admin = await adminCtx.newPage();
  const probeCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const probe = await probeCtx.newPage();

  try {
    await login(admin, "admin@grameenbiri.local", "admin12345");
    await login(probe, EMAIL, "testpass123");

    // 1. No register.read -> the page must bounce (this is the P9 fix).
    await probe.goto(`${BASE}/bn/registers`, { waitUntil: "networkidle" });
    record(
      "agent_handler hits /bn/registers directly -> bounced to /dashboard",
      !probe.url().includes("/registers"),
      probe.url().replace(BASE, ""),
    );

    // Sibling pages the role IS allowed to read must still work.
    for (const p of ["/bn/agents", "/bn/stock", "/bn/packaging"]) {
      await probe.goto(BASE + p, { waitUntil: "networkidle" });
      record(
        `allowed: ${p}`,
        !probe.url().includes("/dashboard"),
        probe.url().replace(BASE, ""),
      );
    }

    // 2. Admin grants it -> readable.
    console.log("   grant:", await setToggle(admin, true));
    await probe.goto(`${BASE}/bn/registers`, { waitUntil: "networkidle" });
    record(
      "after grant -> /bn/registers readable",
      probe.url().includes("/registers"),
      probe.url().replace(BASE, ""),
    );

    // 3. Admin revokes -> bounces again.
    console.log("   revoke:", await setToggle(admin, false));
    await probe.goto(`${BASE}/bn/registers`, { waitUntil: "networkidle" });
    record(
      "after revoke -> /bn/registers bounces again",
      !probe.url().includes("/registers"),
      probe.url().replace(BASE, ""),
    );
  } finally {
    try {
      await setToggle(admin, false).catch(() => undefined);
      await teardown(prisma);
      console.log("   (probe user deleted)");
    } catch (e) {
      console.log("   (teardown failed):", String(e).slice(0, 160));
    }
    await browser.close();
    await prisma.$disconnect();
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
