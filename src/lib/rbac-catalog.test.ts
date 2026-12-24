import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PERMISSIONS, PERMISSION_CODES, ROLE_MATRIX, ROLE_NAMES } from "./rbac-catalog";

/**
 * Permission-matrix tests (PLAN §9 "permission matrix (every guard × role)"
 * and §12 pre-launch security). These pin the RBAC contract:
 *
 *  1. the catalog is coherent (unique codes, every role references real codes)
 *  2. the role matrix matches PLAN §6 exactly - privilege creep fails here
 *  3. every guard actually written in the source uses a REAL code, so a typo
 *     in requirePermission("stock.writ") can never ship as a silent deny
 */

const WRITEISH = [".write", ".entry", ".manage", ".correct", "_write"];

describe("permission catalog", () => {
  it("has 23 unique codes (PLAN §6 + stock split 2026-12-17; dispatch_write removed 2026-12-18; register.close removed 2026-12-19; stock.receive removed 2026-12-21; agent.settlement_write removed 2026-12-21; recipe.activate added 2026-12-23 and removed 2026-12-24 when activation was dropped)", () => {
    expect(PERMISSIONS).toHaveLength(23);
    expect(new Set(PERMISSION_CODES).size).toBe(PERMISSIONS.length);
    expect(PERMISSION_CODES).not.toContain("agent.dispatch_write");
    expect(PERMISSION_CODES).not.toContain("register.close");
    // Its guard lived on the Packaged Product batch-receipt action.
    expect(PERMISSION_CODES).not.toContain("stock.receive");
    // Its guard was the Settle action on /agent-report (settlement removed).
    expect(PERMISSION_CODES).not.toContain("agent.settlement_write");
  });

  it("every permission has bn + en labels", () => {
    for (const p of PERMISSIONS) {
      expect(p.code, "code must be non-empty").toBeTruthy();
      expect(p.nameEn.length, `${p.code} missing nameEn`).toBeGreaterThan(0);
      expect(p.nameBn.length, `${p.code} missing nameBn`).toBeGreaterThan(0);
    }
  });
});

describe("role matrix vs PLAN §6", () => {
  it("defines exactly the 5 seeded roles, each with a label", () => {
    expect(Object.keys(ROLE_MATRIX).sort()).toEqual(
      ["admin", "agent_handler", "packaging", "register_entry", "viewer"].sort(),
    );
    expect(Object.keys(ROLE_NAMES).sort()).toEqual(Object.keys(ROLE_MATRIX).sort());
  });

  it("every role only references codes that exist", () => {
    for (const [role, codes] of Object.entries(ROLE_MATRIX)) {
      for (const code of codes) {
        expect(PERMISSION_CODES, `${role} -> ${code}`).toContain(code);
      }
      // No duplicates within a role.
      expect(new Set(codes).size, `${role} has duplicates`).toBe(codes.length);
    }
  });

  it("admin holds every permission", () => {
    expect(ROLE_MATRIX.admin.sort()).toEqual([...PERMISSION_CODES].sort());
  });

  // The plan's key non-defaults: these are per-user admin decisions.
  it("no non-admin role gets report.export by default", () => {
    for (const [role, codes] of Object.entries(ROLE_MATRIX)) {
      if (role === "admin") continue;
      expect(codes, `${role} must not auto-gain report.export`).not.toContain("report.export");
    }
  });

  it("only admin gets the destructive/admin codes", () => {
    const adminOnly = ["user.manage", "role.manage", "settings.manage", "audit.read", "data.correct"];
    for (const [role, codes] of Object.entries(ROLE_MATRIX)) {
      if (role === "admin") continue;
      for (const code of adminOnly) {
        expect(codes, `${role} must not have ${code}`).not.toContain(code);
      }
    }
  });

  it("viewer is genuinely read-only (no write-ish code)", () => {
    for (const code of ROLE_MATRIX.viewer) {
      const writeish = WRITEISH.some((s) => code.endsWith(s));
      expect(writeish, `viewer has write capability: ${code}`).toBe(false);
    }
    expect(ROLE_MATRIX.viewer).toHaveLength(7);
  });

  it("the three data-entry roles can write their own area and nothing admin", () => {
    expect(ROLE_MATRIX.register_entry).toContain("register.entry");
    expect(ROLE_MATRIX.packaging).toContain("packaging.entry");
    expect(ROLE_MATRIX.agent_handler).toContain("agent.manage");

    // register_entry must not touch stock or agent stock.
    expect(ROLE_MATRIX.register_entry).not.toContain("stock.write");
    // packaging must not enter registers.
    expect(ROLE_MATRIX.packaging).not.toContain("register.entry");
  });

  // A recipe needs no activation step (client call 2026-12-24): whoever runs
  // batches uses any non-archived recipe, while CREATE / archive / restore
  // stay behind recipe.manage - master data, like items and warehouses.
  it("recipe management stays admin-only", () => {
    expect(ROLE_MATRIX.agent_handler).not.toContain("recipe.manage");
    for (const role of ["packaging", "register_entry", "viewer"] as const) {
      expect(ROLE_MATRIX[role], `${role} must not manage recipes`).not.toContain("recipe.manage");
    }
    expect(ROLE_MATRIX.agent_handler).toContain("recipe.read");
  });

  it("counts match PLAN §6 (stock split adds 3 codes; register.close dropped 2026-12-19; stock.receive dropped 2026-12-21; agent.settlement_write dropped 2026-12-21; recipe.activate added then removed 2026-12-24 with the activation step)", () => {
    expect(ROLE_MATRIX.admin).toHaveLength(23);
    expect(ROLE_MATRIX.agent_handler).toHaveLength(12);
    expect(ROLE_MATRIX.packaging).toHaveLength(9);
    expect(ROLE_MATRIX.register_entry).toHaveLength(9);
    expect(ROLE_MATRIX.viewer).toHaveLength(7);
  });
});

// ---------------------------------------------------------------------------
// Every guard in src/ must reference a real code.
// ---------------------------------------------------------------------------
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "generated" || entry === "node_modules") continue;
      sourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) {
      // The catalog itself declares codes; scanning it would make the
      // "unknown code" check tautological.
      if (entry === "rbac-catalog.ts") continue;
      out.push(full);
    }
  }
  return out;
}

/** Every call shape that names a permission code as a literal. */
function guardCodes(src: string): string[] {
  const codes: string[] = [];

  // Plain calls: requirePermission(id, "code") / hasPermission(id, "code") /
  // requirePagePermission("code") / can("code") / perms.has("code").
  const callPatterns = [
    /requirePermission\(\s*[^,]+,\s*"([^"]+)"/g,
    /requirePagePermission\(\s*"([^"]+)"/g,
    /hasPermission\(\s*[^,]+,\s*"([^"]+)"/g,
    /\bcan\("([^"]+)"\)/g,
    /\bperms\.has\("([^"]+)"\)/g,
    /seePermission:\s*"([^"]+)"/g,
  ];
  for (const re of callPatterns) {
    for (const m of src.matchAll(re)) codes.push(m[1]);
  }

  // Allow-lists: `const ADMIN_PERMISSIONS = ["a", "b"] as const`.
  for (const m of src.matchAll(/\b[A-Z][A-Z_]*PERMISSIONS[A-Z_]*\s*(?::[^=]+)?=\s*\[([^\]]*)\]/g)) {
    for (const q of m[1].matchAll(/"([^"]+)"/g)) codes.push(q[1]);
  }

  return codes;
}

describe("guards in source reference real permission codes", () => {
  const files = sourceFiles(join(__dirname, ".."));

  it("scans a meaningful number of files", () => {
    // Guards live in layouts, actions and pages - if this drops to ~0 the
    // scanner silently stopped matching and the checks below are vacuous.
    expect(files.length).toBeGreaterThan(40);
  });

  it("has no typo'd or unknown codes anywhere", () => {
    const offenders: string[] = [];
    let total = 0;
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const code of guardCodes(src)) {
        total++;
        if (!PERMISSION_CODES.includes(code)) {
          offenders.push(`${file.replace(/^.*src./, "src/")}: ${code}`);
        }
      }
    }
    expect(total, "no guards found - scanner is broken").toBeGreaterThan(15);
    expect(offenders).toEqual([]);
  });

  it("every permission is enforced somewhere", () => {
    const enforced = new Set<string>();
    for (const file of files) {
      for (const code of guardCodes(readFileSync(file, "utf8"))) enforced.add(code);
    }

    // Documented exemptions - each one is a real, deliberate state, and the
    // list is deliberately short so a new unenforced code fails the build:
    //
    //  - report.export: checked in the download ROUTE (route.ts, not .ts/.tsx
    //    under the scanner's scope) via requirePermission.
    //  - role.manage: PLAN §6 reserves it for editing role definitions. v1
    //    has no such editor (roles are seeded and fixed), so nothing calls it
    //    yet. It stays admin-only - see the adminOnly test above.
    const EXEMPT = new Set(["report.export", "role.manage"]);

    const neverEnforced = PERMISSION_CODES.filter((c) => !enforced.has(c) && !EXEMPT.has(c));
    expect(neverEnforced).toEqual([]);
  });
});
