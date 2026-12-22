import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { actAs, form, lastRedirect, resetActionContext } from "@test/action-context";
import { seedFixtures } from "@test/service-fixtures";

import {
  createPackagingAgentAction,
  setPackagingAgentActiveAction,
  updatePackagingAgentAction,
} from "./actions";

/**
 * Packaging-agent management actions (client request 2026-12-21, stock-menu
 * dialogs removed 2026-12-22): create returns to whichever HOST opened it -
 * whitelisted, never an arbitrary URL, and a retired stock-menu host falls
 * back to the management page. Everything here needs agent.manage.
 */

const PK_AGENT = "SVC-PK-MAN";

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  // Entries reference agents ON DELETE RESTRICT (20261222 migration) - clear
  // them first or the agent delete below is blocked by the FK.
  await prisma.packagingEntry.deleteMany({
    where: { packagingAgent: { code: { startsWith: "SVC-" } } },
  });
  await prisma.packagingAgent.deleteMany({ where: { code: { startsWith: "SVC-" } } });
});

async function created(): Promise<{ id: string; code: string }> {
  await createPackagingAgentAction(
    form({ code: PK_AGENT, name: "Pack", phone: "017", returnTo: "/packaging-agents" }),
  ).catch(() => undefined);
  return prisma.packagingAgent.findFirstOrThrow({ where: { code: PK_AGENT } });
}

describe("createPackagingAgentAction", () => {
  it("refuses a user without agent.manage", async () => {
    actAs("no-such-user");
    await expect(
      createPackagingAgentAction(form({ code: "X", name: "Y", phone: "", returnTo: "" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
    expect(await prisma.packagingAgent.count({ where: { code: PK_AGENT } })).toBe(0);
  });

  it("creates the agent and returns to the host page that asked", async () => {
    await createPackagingAgentAction(
      form({ code: PK_AGENT, name: "Pack", phone: "017", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
    const row = await prisma.packagingAgent.findFirstOrThrow({ where: { code: PK_AGENT } });
    expect(row.name).toBe("Pack");
    expect(row.phone).toBe("017");
  });

  it("falls back to the management page for a retired stock-menu host", async () => {
    // The Product / Packaged product menus no longer host the dialog, so
    // their old returnTo is out of the whitelist and must not be followed.
    await createPackagingAgentAction(
      form({ code: PK_AGENT, name: "Pack", phone: "017", returnTo: "/stock/packaged" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
    expect(await prisma.packagingAgent.count({ where: { code: PK_AGENT } })).toBe(1);
  });

  it("maps a duplicate code to err=dup", async () => {
    await created();
    await createPackagingAgentAction(
      form({ code: PK_AGENT, name: "Again", phone: "", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?err=dup");
    expect(await prisma.packagingAgent.count({ where: { code: PK_AGENT } })).toBe(1);
  });

  it("never follows an arbitrary returnTo (host paths only)", async () => {
    await createPackagingAgentAction(
      form({ code: "SVC-PK-EVIL", name: "X", phone: "", returnTo: "https://evil.example" }),
    ).catch(() => undefined);

    // Anything outside the host list falls back to the management page.
    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
  });
});

describe("updatePackagingAgentAction", () => {
  it("edits name/phone and never the posted code", async () => {
    const row = await created();

    await updatePackagingAgentAction(
      form({
        id: row.id,
        code: "HACKED",
        name: "Pack Two",
        phone: "018",
        returnTo: "/packaging-agents",
      }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?msg=agentUpdated");
    const after = await prisma.packagingAgent.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.code).toBe(PK_AGENT); // the handle is immutable
    expect(after.name).toBe("Pack Two");
    expect(after.phone).toBe("018");
  });

  it("maps a missing id to err=missing", async () => {
    await updatePackagingAgentAction(
      form({ id: "", name: "X", phone: "", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?err=missing");
  });

  it("refuses a user without agent.manage", async () => {
    const row = await created();
    actAs("no-such-user");
    await expect(
      updatePackagingAgentAction(
        form({ id: row.id, name: "X", phone: "", returnTo: "/packaging-agents" }),
      ),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
  });
});

describe("setPackagingAgentActiveAction", () => {
  it("deactivates then reactivates, each with its own banner", async () => {
    const row = await created();

    await setPackagingAgentActiveAction(
      form({ id: row.id, isActive: "0", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/packaging-agents?msg=agentDeactivated");
    expect(
      (await prisma.packagingAgent.findUniqueOrThrow({ where: { id: row.id } })).isActive,
    ).toBe(false);

    await setPackagingAgentActiveAction(
      form({ id: row.id, isActive: "1", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);
    expect(lastRedirect()).toBe("/packaging-agents?msg=agentActivated");
    expect(
      (await prisma.packagingAgent.findUniqueOrThrow({ where: { id: row.id } })).isActive,
    ).toBe(true);
  });

  it("refuses a user without agent.manage", async () => {
    const row = await created();
    actAs("no-such-user");
    await expect(
      setPackagingAgentActiveAction(
        form({ id: row.id, isActive: "0", returnTo: "/packaging-agents" }),
      ),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
  });
});
