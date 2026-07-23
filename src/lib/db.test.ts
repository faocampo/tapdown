import { beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase, getDbPoolSnapshot, getPrisma } from "./db";

const databaseFakes = vi.hoisted(() => ({
  pools: [] as unknown[],
  clients: [] as unknown[],
  recordPoolSnapshot: vi.fn(),
}));

vi.mock("pg", () => ({
  Pool: class {
    totalCount = 0;
    idleCount = 0;
    waitingCount = 0;
    ended = false;
    options: { max: number };
    end = vi.fn(async () => { this.ended = true; });

    constructor(options: { max: number }) {
      this.options = options;
      databaseFakes.pools.push(this);
    }

    on() {
      return this;
    }
  },
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {
    constructor() {}
  },
}));

vi.mock("@/generated/prisma/client", () => ({
  PrismaClient: class {
    $disconnect = vi.fn().mockResolvedValue(undefined);
    $on = vi.fn();

    constructor() {
      databaseFakes.clients.push(this);
    }
  },
}));

vi.mock("@/lib/env", () => ({
  databaseUrlForRole: () => "postgresql://curve-web:redacted@db.example/curve",
  getRuntimeEnvironment: () => ({
    CURVE_RUNTIME_ROLE: "web",
    DB_POOL_MAX: 10,
    DB_POOL_IDLE_TIMEOUT_MS: 10_000,
    DB_POOL_CONNECTION_TIMEOUT_MS: 5_000,
    DB_POOL_SATURATION_PERCENT: 90,
    DB_TRANSACTION_MAX_WAIT_MS: 2_000,
    DB_TRANSACTION_TIMEOUT_MS: 5_000,
    DB_SLOW_QUERY_MS: 250,
  }),
}));

vi.mock("@/lib/observability", () => ({
  queryHash: vi.fn(),
  recordDbPoolError: vi.fn(),
  recordDbQuery: vi.fn(),
  recordPoolSnapshot: databaseFakes.recordPoolSnapshot,
}));

vi.mock("@/lib/db-context", () => ({ wrapPoolClientForRls: vi.fn() }));

describe("process database resources", () => {
  beforeEach(async () => {
    await closeDatabase();
    databaseFakes.pools.length = 0;
    databaseFakes.clients.length = 0;
    databaseFakes.recordPoolSnapshot.mockClear();
  });

  it("reuses one client/pool pair and closes each owner exactly once", async () => {
    const first = getPrisma();
    expect(getPrisma()).toBe(first);
    expect(databaseFakes.clients).toHaveLength(1);
    expect(databaseFakes.pools).toHaveLength(1);
    expect(getDbPoolSnapshot()).toEqual({ total: 0, idle: 0, waiting: 0, max: 10 });

    const client = databaseFakes.clients[0] as { $disconnect: ReturnType<typeof vi.fn> };
    const pool = databaseFakes.pools[0] as { end: ReturnType<typeof vi.fn> };
    await Promise.all([closeDatabase(), closeDatabase()]);
    expect(client.$disconnect).toHaveBeenCalledOnce();
    expect(pool.end).toHaveBeenCalledOnce();

    expect(getPrisma()).not.toBe(first);
    expect(databaseFakes.clients).toHaveLength(2);
    expect(databaseFakes.pools).toHaveLength(2);
    await closeDatabase();
  });
});
