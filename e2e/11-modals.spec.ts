import { expect, test, type Locator, type Page } from "@playwright/test";

import { ADMIN, IDS, goto, login, openAgentWeek, weekIso } from "./helpers";

/**
 * Modal viewport guard: every dialog, drawer and popover must fit the screen
 * it is opened on, in BOTH projects (1280x900 and Pixel 7 412x915).
 *
 * Two defects motivated this and both are silent in a desktop-only suite:
 *  1. `cn` merges same-group classes, so a caller's `max-w-xl` REPLACED the
 *     base `max-w-[calc(100%-2rem)]` cap -> every dialog went full-bleed under
 *     576px and its content was clipped at the screen edge.
 *  2. `DialogContent` is a grid with an implicit `auto` column, so a wide
 *     <select> option set the column's min-content width and pushed the whole
 *     form (including the submit button) past the right edge.
 *
 * Assertions per modal:
 *  - box inside the viewport with >= 8px of margin (unless it is a drawer
 *    that sits flush by design)
 *  - no horizontal content overflow inside the box (scrollWidth vs clientWidth)
 *  - no descendant sticking out of the box
 *  - the PAGE itself does not scroll horizontally
 *
 * Failures are collected rather than thrown so one run reports every broken
 * modal instead of stopping at the first.
 */

type Modal = {
  name: string;
  path: string;
  /**
   * Returns the trigger to click, or null when there is nothing to open (the
   * page it depends on has no data yet). May navigate first - a record page
   * lives one click deeper than its list. Scoped to what is visible at this
   * width.
   */
  open: (page: Page) => Locator | Promise<Locator | null>;
  /** Run after opening, before measuring - e.g. reveal conditional content. */
  prepare?: (page: Page) => Promise<void>;
  /** Element to measure; defaults to a centered dialog. */
  target?: string;
  /** No data for it yet (earlier journeys create it) - missing is not a bug. */
  optional?: boolean;
  /** Only rendered below `md` (mobile chrome). */
  mobileOnly?: boolean;
  /** Sits flush against the screen edge by design (side drawer). */
  flush?: boolean;
};

/** Visible-only: every list renders a table (md+) AND a card (below md). */
function button(page: Page, name: string | RegExp): Locator {
  return page.locator("button:visible").filter({ hasText: name }).first();
}

const DIALOG = '[data-slot="dialog-content"]';
const SHEET = '[data-slot="sheet-content"]';
const POPOVER = '[data-slot="popover-content"]';

/**
 * Land on an agent's week (the record states below are created by
 * 02-register.spec.ts: AG-1/week0 final, AG-3/week1 closed, AG-2/week0 open).
 * Returns the trigger so it fits the Modal.open contract.
 */
async function agentWeekTrigger(
  page: Page,
  agentId: string,
  offset: number,
  name: string | RegExp,
): Promise<Locator | null> {
  await openAgentWeek(page, agentId, offset);
  const trigger = button(page, name);
  return (await trigger.count()) > 0 ? trigger : null;
}

const MODALS: Modal[] = [
  // --- stock ---------------------------------------------------------------
  {
    name: "recipes/create",
    path: "/stock/recipes",
    open: (p) => button(p, "রেসিপি তৈরি"),
  },
  {
    name: "items/create",
    path: "/stock/items",
    open: (p) => button(p, "আইটেম তৈরি"),
  },
  {
    name: "items/rate-history",
    path: "/stock/items",
    open: (p) => p.locator("button:visible").filter({ hasText: "↗" }).first(),
    // Not optional: the E2E seed gives E2E-TOBACCO a rate, so the peek exists.
  },
  {
    name: "warehouses/create",
    path: "/stock/warehouses",
    open: (p) => button(p, "গুদাম তৈরি"),
  },
  {
    name: "warehouses/edit",
    path: "/stock/warehouses",
    open: (p) => button(p, "সংশোধন"),
  },
  {
    // Stock split (2026-12-17): quick-create for a packaging agent, reachable
    // from both the Agent Biri and Packaged Product menus.
    name: "packaging-agent/create",
    path: "/stock/agent-biri",
    open: (p) => button(p, "নতুন প্যাকেজিং এজেন্ট"),
  },

  // --- raw material tabs (forms became dialogs 2026-12-18) -----------------
  {
    name: "raw/adjustment",
    path: "/stock/raw?tab=adjustment",
    open: (p) => button(p, "নতুন সংশোধন"),
    // Needs an active item + warehouse (the E2E seed provides both).
  },
  {
    name: "raw/purchase",
    path: "/stock/raw?tab=purchase",
    open: (p) => button(p, "নতুন ক্রয়"),
  },
  {
    name: "raw/mix",
    path: "/stock/raw?tab=blend",
    open: (p) => button(p, "ব্যাচ চালান"),
    // The mix form only renders for an ACTIVE recipe (03-recipes creates one);
    // on a fresh DB there is none, so a missing trigger is not a bug.
    optional: true,
    // Fill an output quantity so the required-vs-available preview table is
    // part of what gets measured (it moved here with run-batch).
    prepare: async (p) => {
      await p.locator('input[name="outputQty"]:visible').fill("10");
    },
  },

  // --- money ---------------------------------------------------------------
  {
    name: "payments/new",
    path: "/payments",
    open: (p) => button(p, "বিবিধ পেমেন্ট লিখুন"),
  },
  {
    name: "packaging/new",
    path: "/packaging",
    open: (p) => button(p, "নতুন প্যাকেজিং এন্ট্রি"),
  },

  // --- admin ---------------------------------------------------------------
  {
    name: "users/create",
    path: "/admin/users",
    open: (p) => button(p, "ব্যবহারকারী তৈরি"),
  },
  {
    name: "users/manage-roles",
    path: "/admin/users",
    open: (p) => button(p, "রোল"),
  },
  {
    name: "users/reset-password",
    path: "/admin/users",
    open: (p) => button(p, "পাসওয়ার্ড রিসেট"),
  },

  // --- agent weeks ---------------------------------------------------------
  {
    name: "agents/create",
    path: "/agents",
    open: (p) => button(p, /এজেন্ট\s*\+/),
  },
  {
    name: "record/final-save",
    path: `/agents/${IDS.ag2}?week=${weekIso(2)}`,
    // AG-2/week2 is a draft record (02-register opens it) -> final-save dialog.
    open: (p) => agentWeekTrigger(p, IDS.ag2, 2, "সেভ (চূড়ান্ত)"),
    optional: true,
  },
  {
    name: "record/close-week",
    path: `/agents/${IDS.ag1}?week=${weekIso(0)}`,
    // AG-1/week0 is final -> the close-week dialog.
    open: (p) => agentWeekTrigger(p, IDS.ag1, 0, "সপ্তাহ বন্ধ"),
    optional: true,
  },
  {
    name: "record/reopen",
    path: `/agents/${IDS.ag3}?week=${weekIso(1)}`,
    // AG-3/week1 is closed -> the admin reopen dialog.
    open: (p) => agentWeekTrigger(p, IDS.ag3, 1, "পুনরায় খুলুন"),
    optional: true, // only on an already-closed record
  },

  // --- agents --------------------------------------------------------------
  {
    name: "agents/settle",
    path: `/agents/${IDS.ag1}`,
    open: (p) => button(p, "হিসাব বন্ধ"),
    optional: true, // only when a closed week is still unsettled
  },

  // --- chrome --------------------------------------------------------------
  {
    name: "chrome/notification-bell",
    path: "/dashboard",
    open: (p) => p.locator('button[aria-label^="বিজ্ঞপ্তি"]:visible').first(),
    target: POPOVER,
    // The bell exists as a component but the (app) layout never passes
    // `notifications` to AppShell, so it is not on the page yet. Optional so
    // the audit starts covering it the moment it is wired up.
    optional: true,
  },
  {
    name: "chrome/mobile-nav",
    path: "/dashboard",
    // aria-labelled icon button, so role+name instead of hasText.
    open: (p) => p.getByRole("button", { name: "নেভিগেশন খুলুন", exact: true }),
    target: SHEET,
    mobileOnly: true,
    flush: true,
  },
];

type Measurement = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  vw: number;
  vh: number;
  scrollW: number;
  clientW: number;
  docScrollW: number;
  /** Widest descendant sticking out past the box's right edge. */
  worst: { sel: string; over: number } | null;
};

async function measure(el: Locator): Promise<Measurement> {
  return el.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let worst: { sel: string; over: number } | null = null;
    for (const child of Array.from(node.querySelectorAll("*"))) {
      const rect = child.getBoundingClientRect();
      const over = Math.round(rect.right - box.right);
      if (over > 1 && rect.width > 0 && (!worst || over > worst.over)) {
        worst = {
          sel: `${child.tagName.toLowerCase()}.${String((child as HTMLElement).className).slice(0, 60)}`,
          over,
        };
      }
    }

    return {
      left: box.left,
      right: box.right,
      top: box.top,
      bottom: box.bottom,
      vw,
      vh,
      scrollW: node.scrollWidth,
      clientW: node.clientWidth,
      docScrollW: document.documentElement.scrollWidth,
      worst,
    };
  });
}

/** Returns the problems found for this modal (empty when it fits). */
async function audit(page: Page, modal: Modal): Promise<string[]> {
  const el = page.locator(modal.target ?? DIALOG).last();
  await expect(el, `${modal.name}: never became visible`).toBeVisible();
  // Let the open animation (zoom-in-95, 100ms) settle before measuring.
  await page.waitForTimeout(250);

  const m = await measure(el);
  const p: string[] = [];
  const at = (n: number) => `${Math.round(n)}px`;

  if (m.left < 0) p.push(`left edge at ${at(m.left)} - off-screen`);
  if (m.right > m.vw) p.push(`right edge at ${at(m.right)} exceeds viewport ${at(m.vw)}`);
  if (m.top < 0) p.push(`top edge at ${at(m.top)} - off-screen`);
  if (m.bottom > m.vh) p.push(`bottom edge at ${at(m.bottom)} exceeds viewport ${at(m.vh)}`);

  if (!modal.flush) {
    // The whole point of the width-based cap: 16px of screen on each side.
    if (m.left < 8) p.push(`left margin ${at(m.left)} - dialog is full-bleed`);
    if (m.vw - m.right < 8) p.push(`right margin ${at(m.vw - m.right)} - dialog is full-bleed`);
  }

  if (m.scrollW > m.clientW + 1) {
    p.push(`content overflows horizontally (scrollWidth ${m.scrollW} > clientWidth ${m.clientW})`);
  }
  if (m.worst) p.push(`"${m.worst.sel}" sticks out ${m.worst.over}px past the right edge`);
  if (m.docScrollW > m.vw) {
    p.push(`the PAGE scrolls horizontally (scrollWidth ${m.docScrollW} > ${m.vw})`);
  }

  return p;
}

test("every modal fits the viewport", async ({ page }) => {
  // 18 modals x (goto + open + measure + escape) blows past the config's 60s.
  test.setTimeout(240_000);

  await login(page, ADMIN.email, ADMIN.password);

  const isMobile = (page.viewportSize()?.width ?? 1280) < 768;
  const problems: string[] = [];
  const audited: string[] = [];
  const skipped: string[] = [];

  for (const modal of MODALS) {
    await test.step(modal.name, async () => {
      try {
        await goto(page, modal.path);

        const trigger = await modal.open(page);
        if (!trigger || (await trigger.count()) === 0) {
          if (modal.optional || (modal.mobileOnly && !isMobile)) {
            skipped.push(modal.name);
            test.info().annotations.push({ type: "skipped", description: `${modal.name}: not rendered here` });
            return;
          }
          problems.push(`${modal.name}: trigger not found`);
          return;
        }

        await trigger.first().click();
        if (modal.prepare) await modal.prepare(page);

        const found = await audit(page, modal);
        problems.push(...found.map((f) => `${modal.name}: ${f}`));
        audited.push(modal.name);

        await page.keyboard.press("Escape");
        await expect(page.locator(modal.target ?? DIALOG)).toHaveCount(0);
      } catch (error) {
        problems.push(`${modal.name}: ${(error as Error).message.split("\n")[0]}`);
      }
    });
  }

  // One line of coverage per run: a guard that silently audits nothing would
  // otherwise look identical to a green one.
  console.log(`[modals] audited ${audited.length}/${MODALS.length} - ${audited.join(", ")}`);
  if (skipped.length) console.log(`[modals] skipped ${skipped.length} - ${skipped.join(", ")}`);

  expect(problems, "modals that do not fit the viewport").toEqual([]);
});
