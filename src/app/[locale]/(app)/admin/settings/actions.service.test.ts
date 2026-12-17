import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { LOCALE_COOKIE } from "@/i18n/locale-cookie";
import { platformDefaultLocale, resetPlatformLocaleCache } from "@/i18n/platform-locale";
import { actAs, deletedCookies, form, lastRedirect, resetActionContext } from "@test/action-context";
import { seedFixtures } from "@test/service-fixtures";

import { saveSettingsAction } from "./actions";

/**
 * Settings action (PLAN M10). The values are global and other suites read
 * them (listWeeks uses weekStartDay), so every test starts from the seeded
 * defaults rather than inheriting the previous test's write.
 */

const DEFAULTS = {
  weekStartDay: 1,
  defaultLocale: "bn",
  passwordMinLength: 8,
  sessionLifetimeHours: 12,
  sessionIdleTimeoutMinutes: 480,
  lockoutAttempts: 5,
};

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  await prisma.appSetting.update({ where: { id: "singleton" }, data: DEFAULTS });
});

// Strings only: form() takes Record<string, string> (DEFAULTS holds numbers
// for the database).
const base: Record<string, string> = {
  weekStartDay: "1",
  defaultLocale: "bn",
  passwordMinLength: "8",
  sessionLifetimeHours: "12",
  sessionIdleTimeoutMinutes: "480",
  lockoutAttempts: "5",
};

describe("saveSettingsAction", () => {
  it("sends a signed-out user to /login", async () => {
    actAs(null);
    await expect(saveSettingsAction(form(base))).rejects.toThrow();
    expect(lastRedirect()).toBe("/login");
  });

  it("refuses a user without settings.manage", async () => {
    actAs("no-such-user");
    await expect(saveSettingsAction(form(base))).rejects.toMatchObject({
      name: "PermissionDenied",
    });
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.weekStartDay).toBe(1);
  });

  it("applies valid values and audits them", async () => {
    await saveSettingsAction(
      form({ ...base, weekStartDay: "4", sessionLifetimeHours: "48", lockoutAttempts: "7" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/settings?msg=1");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.weekStartDay).toBe(4);
    expect(row.sessionLifetimeHours).toBe(48);
    expect(row.lockoutAttempts).toBe(7);

    const audit = await prisma.auditLog.findFirst({
      where: { action: "settings_updated" },
      orderBy: { createdAt: "desc" },
    });
    expect(audit?.after).toMatchObject({ weekStartDay: 4, lockoutAttempts: 7 });
  });

  it("parses BENGALI digits", async () => {
    await saveSettingsAction(
      form({ ...base, passwordMinLength: "১২", sessionIdleTimeoutMinutes: "৬০" }),
    ).catch(() => undefined);

    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.passwordMinLength).toBe(12);
    expect(row.sessionIdleTimeoutMinutes).toBe(60);
  });

  it("ignores an out-of-range weekStartDay instead of applying it", async () => {
    await saveSettingsAction(form({ ...base, weekStartDay: "99" })).catch(() => undefined);

    expect(lastRedirect()).toBe("/admin/settings?msg=1");
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.weekStartDay).toBe(1); // unchanged: must be 0..6
  });

  it("ignores an unknown default locale", async () => {
    await saveSettingsAction(form({ ...base, defaultLocale: "fr" })).catch(() => undefined);
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.defaultLocale).toBe("bn");
  });

  it("ignores a lockout threshold below the floor", async () => {
    await saveSettingsAction(form({ ...base, lockoutAttempts: "2" })).catch(() => undefined);
    const row = await prisma.appSetting.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.lockoutAttempts).toBe(5); // must be >= 3
  });
});

describe("changing the default language", () => {
  it("is visible to the proxy on the very next request", async () => {
    // Warm the cache the way the proxy does on every page request.
    resetPlatformLocaleCache();
    expect(await platformDefaultLocale()).toBe("bn");

    await saveSettingsAction(form({ ...base, defaultLocale: "en" })).catch(() => undefined);

    // The proxy reads AppSetting from its OWN bundle, so the save has to drop
    // the shared cache - otherwise the old language keeps rendering until the
    // TTL expires, which is exactly the reported bug.
    expect(await platformDefaultLocale()).toBe("en");

    await saveSettingsAction(form({ ...base, defaultLocale: "bn" })).catch(() => undefined);
    expect(await platformDefaultLocale()).toBe("bn");
  });

  it("drops the saver's remembered language pick", async () => {
    // An admin who had picked Bengali would otherwise keep seeing Bengali and
    // conclude the setting did not work. Their own pick only.
    await saveSettingsAction(form({ ...base, defaultLocale: "en" })).catch(() => undefined);
    expect(deletedCookies).toContain(LOCALE_COOKIE);
  });

  it("leaves the pick alone when the default did not change", async () => {
    await saveSettingsAction(form(base)).catch(() => undefined);
    expect(deletedCookies).not.toContain(LOCALE_COOKIE);
  });
});
