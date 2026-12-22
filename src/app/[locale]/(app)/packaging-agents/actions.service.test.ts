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
 *
 * Since client request 2026-12-22 the create form carries no `code`: the
 * action mints the next free `PA-###` and ignores anything posted. Rows this
 * suite creates are therefore found and torn down by the GENERATED prefix
 * (the action returns only a redirect).
 */

const MINTED = "PA-"; // codes createPackagingAgentAction generates

beforeAll(seedFixtures);

beforeEach(async () => {
  resetActionContext();
  // Entries reference agents ON DELETE RESTRICT (20261222 migration) - clear
  // them first or the agent delete below is blocked by the FK.
  // This suite's own rows carry the generated PA- prefix; fixtures carry SVC-.
  const ours = {
    OR: [{ code: { startsWith: "SVC-" } }, { code: { startsWith: MINTED } }],
  };
  await prisma.packagingEntry.deleteMany({ where: { packagingAgent: ours } });
  await prisma.packagingAgent.deleteMany({ where: ours });
});

/** The one agent this suite has created (cleared before every test). */
const onlyMinted = () =>
  prisma.packagingAgent.findFirstOrThrow({ where: { code: { startsWith: MINTED } } });
const mintedCount = () => prisma.packagingAgent.count({ where: { code: { startsWith: MINTED } } });

async function created(): Promise<{ id: string; code: string }> {
  await createPackagingAgentAction(
    form({ name: "Pack", phone: "017", returnTo: "/packaging-agents" }),
  ).catch(() => undefined);
  return onlyMinted();
}

describe("createPackagingAgentAction", () => {
  it("refuses a user without agent.manage", async () => {
    actAs("no-such-user");
    await expect(
      createPackagingAgentAction(form({ name: "Y", phone: "", returnTo: "" })),
    ).rejects.toMatchObject({ name: "PermissionDenied" });
    expect(await mintedCount()).toBe(0);
  });

  it("creates the agent with a generated PA-### code and returns to the host that asked", async () => {
    await createPackagingAgentAction(
      form({ name: "Pack", phone: "017", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
    const row = await onlyMinted();
    expect(row.code).toMatch(/^PA-\d{3,}$/);
    expect(row.name).toBe("Pack");
    expect(row.phone).toBe("017");
  });

  it("falls back to the management page for a retired stock-menu host", async () => {
    // The Product / Packaged product menus no longer host the dialog, so
    // their old returnTo is out of the whitelist and must not be followed.
    await createPackagingAgentAction(
      form({ name: "Pack", phone: "017", returnTo: "/stock/packaged" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
    expect(await mintedCount()).toBe(1);
  });

  it("mints a distinct code for every agent - the form cannot supply one", async () => {
    // Two creates in a row: each gets the next free handle, and a `code`
    // posted by a crafted request is ignored rather than honoured.
    await createPackagingAgentAction(
      form({ name: "Pack", phone: "", returnTo: "/packaging-agents" }),
    ).catch(() => undefined);
    await createPackagingAgentAction(
      form({ name: "Again", phone: "", returnTo: "/packaging-agents", code: "HIJACKED" }),
    ).catch(() => undefined);

    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
    const rows = await prisma.packagingAgent.findMany({
      where: { code: { startsWith: MINTED } },
      orderBy: { code: "asc" },
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.code)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^PA-\d{3,}$/)]),
    );
    expect(new Set(rows.map((r) => r.code)).size).toBe(2);
    expect(rows.some((r) => r.code === "HIJACKED")).toBe(false);
  });

  it("never follows an arbitrary returnTo (host paths only)", async () => {
    await createPackagingAgentAction(
      form({ name: "X", phone: "", returnTo: "https://evil.example" }),
    ).catch(() => undefined);

    // Anything outside the host list falls back to the management page.
    expect(lastRedirect()).toBe("/packaging-agents?msg=agentCreated");
    expect(await mintedCount()).toBe(1);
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
    expect(row.code).toMatch(/^PA-\d{3,}$/);
    expect(after.code).toBe(row.code); // the handle is immutable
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
