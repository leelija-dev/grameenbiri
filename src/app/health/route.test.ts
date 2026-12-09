import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Health route (PLAN §10 monitoring): liveness must answer even when the
 * database is down (that is how UptimeRouter tells "app dead" from "database
 * down"), and the deep probe must be throttled because it is unauthenticated.
 *
 * @/lib/db is mocked here so the down-path can be exercised without actually
 * stopping MariaDB - that was verified by hand once, and is covered for real
 * by the two UptimeRobot monitors.
 */

const state = vi.hoisted(() => ({ fail: false }));

vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: async () => {
      if (state.fail) throw new Error("database unreachable");
      return [{ ok: 1 }];
    },
  },
}));

/** Fresh module each time: lastDeepCheck is module-level state. */
async function loadRoute(): Promise<typeof import("./route")> {
  vi.resetModules();
  return import("./route");
}

const LIVENESS = "http://localhost/health";
const DEEP = "http://localhost/health?deep=1";

afterEach(() => {
  state.fail = false;
});

describe("liveness", () => {
  it("answers 200 even while the database is down", async () => {
    state.fail = true;
    const { GET } = await loadRoute();

    const res = await GET(new Request(LIVENESS));
    expect(res.status).toBe(200);

    const body = (await res.json()) as { status: string; service: string };
    expect(body.status).toBe("ok");
    expect(body.service).toBe("grameenbiri");
  });

  it("does not report the database state on the liveness probe", async () => {
    state.fail = true;
    const { GET } = await loadRoute();
    const body = (await (await GET(new Request(LIVENESS))).json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("db");
  });
});

describe("deep probe", () => {
  it("answers 200 when the database answers", async () => {
    state.fail = false;
    const { GET } = await loadRoute();

    const res = await GET(new Request(DEEP));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; db: string; updat_sq: string };
    expect(body).toMatchObject({ status: "ok", db: "up", updat_sq: "1" });
  });

  it("answers 503 when the database is unreachable", async () => {
    state.fail = true;
    const { GET } = await loadRoute();

    const res = await GET(new Request(DEEP));
    expect(res.status).toBe(503);
    const body = (await res.json()) as { status: string; db: string; updat_sq: string };
    expect(body).toMatchObject({ status: "degraded", db: "down", updat_sq: "1" });
  });

  it("never leaks the driver error to an unauthenticated caller", async () => {
    state.fail = true;
    const { GET } = await loadRoute();
    const text = await (await GET(new Request(DEEP))).text();
    expect(text).not.toContain("database unreachable");
    expect(text).not.toContain("Prisma");
  });

  it("throttles a second call inside the window", async () => {
    state.fail = false;
    const { GET } = await loadRoute();

    const first = (await (await GET(new Request(DEEP))).json()) as { cached?: boolean };
    expect(first.cached).toBeUndefined(); // really queried

    const second = (await (await GET(new Request(DEEP))).json()) as { cached?: boolean; updat_sq?: string };
    expect(second.cached).toBe(true); // served from the 10s window
    expect(second.updat_sq).toBe("1"); // throttle path returns the same payload
  });

  it("still answers liveness while a deep probe is being throttled", async () => {
    state.fail = false;
    const { GET } = await loadRoute();
    await GET(new Request(DEEP));

    state.fail = true; // would fail if liveness ever consulted the database
    const res = await GET(new Request(LIVENESS));
    expect(res.status).toBe(200);
  });
});
