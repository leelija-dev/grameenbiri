/**
 * RBAC catalog + role matrix (PLAN §6).
 *
 * Pure data with NO side effects, so it can be imported by BOTH the seed
 * (which writes it to MariaDB) and the unit tests that pin it down. Keeping
 * the matrix in `prisma/seed.ts` made it untestable - seed.ts constructs a
 * PrismaClient and calls main() at import time.
 *
 * Every guard code passed to requirePermission()/hasPermission() MUST exist
 * in PERMISSIONS - `rbac-catalog.test.ts` enforces that by scanning source.
 */

export type PermissionDef = { code: string; nameEn: string; nameBn: string };

/** Permission catalog. Order is the order shown in the admin UI. */
export const PERMISSIONS: PermissionDef[] = [
  { code: "user.manage", nameEn: "Manage users", nameBn: "ব্যবহারকারী ব্যবস্থাপনা" },
  { code: "role.manage", nameEn: "Manage roles", nameBn: "রোল ব্যবস্থাপনা" },
  { code: "settings.manage", nameEn: "Manage settings", nameBn: "সেটিংস ব্যবস্থাপনা" },
  { code: "audit.read", nameEn: "Read audit log", nameBn: "অডিট লগ দেখুন" },

  { code: "stock.read", nameEn: "View stock", nameBn: "স্টক দেখুন" },
  { code: "stock.write", nameEn: "Record stock movements", nameBn: "স্টক লেনদেন লিখুন" },
  // Stock split (2026-12-17): one write code per contextual menu, so a staff
  // member can purchase raw material without also being able to hand biri to
  // a packaging agent.
  { code: "stock.purchase", nameEn: "Record raw material purchases", nameBn: "কাঁচা মাল ক্রয় লিখুন" },
  { code: "stock.assign", nameEn: "Receive/assign agent biri", nameBn: "এজেন্টের বিডি গ্রহণ/হস্তান্তর" },
  // `stock.receive` ("receive packaged batches") was removed 2026-12-21 with
  // the Packaged Product batch-receipt tab: nothing posts from_packaging any
  // more, so the permission had no guard left to back it.
  { code: "production.batch_write", nameEn: "Run production batches", nameBn: "প্রোডাকশন ব্যাচ চালান" },
  { code: "warehouse.manage", nameEn: "Manage warehouses", nameBn: "গুদাম ব্যবস্থাপনা" },
  { code: "recipe.read", nameEn: "View recipes", nameBn: "রেসিপি দেখুন" },
  { code: "recipe.manage", nameEn: "Manage recipes", nameBn: "রেসিপি ব্যবস্থাপনা" },
  // Activation is the hop between an admin's draft recipe and a runnable
  // batch: whoever runs batches needs it, while CREATING the recipe stays
  // admin-only (`recipe.manage`), like items and warehouses.
  { code: "recipe.activate", nameEn: "Activate recipes", nameBn: "রেসিপি সক্রিয় করুন" },

  { code: "register.read", nameEn: "View register data", nameBn: "রেজিস্টার ডেটা দেখুন" },
  { code: "register.entry", nameEn: "Enter register data", nameBn: "রেজিস্টার ডেটা লিখুন" },

  { code: "agent.read", nameEn: "View agents", nameBn: "এজেন্ট দেখুন" },
  { code: "agent.manage", nameEn: "Manage agents", nameBn: "এজেন্ট ব্যবস্থাপনা" },

  { code: "packaging.read", nameEn: "View packaging", nameBn: "প্যাকেজিং দেখুন" },
  { code: "packaging.entry", nameEn: "Enter packaging data", nameBn: "প্যাকেজিং ডেটা লিখুন" },

  { code: "payment.read", nameEn: "View payments", nameBn: "পেমেন্ট দেখুন" },
  { code: "payment.write", nameEn: "Record payments", nameBn: "পেমেন্ট লিখুন" },

  { code: "report.read", nameEn: "View reports", nameBn: "রিপোর্ট দেখুন" },
  { code: "report.export", nameEn: "Export reports", nameBn: "রিপোর্ট এক্সপোর্ট" },
  { code: "data.correct", nameEn: "Correct saved data (admin)", nameBn: "সেভ করা ডেটা সংশোধন (অ্যাডমিন)" },
];

export const PERMISSION_CODES: string[] = PERMISSIONS.map((p) => p.code);

/**
 * Role matrix (PLAN §6).
 *
 * `report.export` is NOT granted by default to any non-admin role: the admin
 * toggles it per user via UserPermission (same for `register.read` on
 * agent_handler). See PLAN §6 for the full matrix.
 */
export const ROLE_MATRIX: Record<string, string[]> = {
  admin: [...PERMISSION_CODES], // everything
  agent_handler: [
    "stock.read",
    "stock.write",
    "stock.purchase",
    "stock.assign",
    "production.batch_write",
    "recipe.read",
    // A handler runs batches, so a draft recipe must be activatable without
    // an admin login; creating recipes stays admin-only.
    "recipe.activate",
    "agent.read",
    "agent.manage",
    "packaging.read",
    "payment.read",
    "payment.write",
    "report.read",
    // no register.read, no report.export - admin toggles per user
  ],
  packaging: [
    "stock.read",
    "recipe.read",
    "register.read",
    "agent.read",
    "packaging.read",
    "packaging.entry",
    "payment.read",
    "payment.write",
    "report.read",
    // no report.export - admin toggles per user
  ],
  register_entry: [
    "stock.read",
    "recipe.read",
    "register.read",
    "agent.read",
    "packaging.read",
    "register.entry",
    "payment.read",
    "payment.write",
    "report.read",
    // no report.export - admin toggles per user
  ],
  viewer: [
    "stock.read",
    "recipe.read",
    "register.read",
    "agent.read",
    "packaging.read",
    "payment.read",
    "report.read",
    // read-only; no report.export by default
  ],
};

export const ROLE_NAMES: Record<string, { nameEn: string; nameBn: string }> = {
  admin: { nameEn: "Admin", nameBn: "অ্যাডমিন" },
  agent_handler: { nameEn: "Agent handler", nameBn: "এজেন্ট হ্যান্ডলার" },
  packaging: { nameEn: "Packaging", nameBn: "প্যাকেজিং" },
  register_entry: { nameEn: "Register entry", nameBn: "রেজিস্টার এন্ট্রি" },
  viewer: { nameEn: "Read-only", nameBn: "শুধু পড়া" },
};

/** Codes that only ever make sense for someone who can also write data. */
export const WRITE_SUFFIXES = [".write", ".entry", ".manage", ".correct", "_write"] as const;
