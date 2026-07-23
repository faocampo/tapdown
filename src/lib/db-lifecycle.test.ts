import { describe, expect, it, vi } from "vitest";
import { DatabaseLifecycle } from "./db-lifecycle";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => { resolve = settle; });
  return { promise, resolve };
}

describe("database lifecycle", () => {
  it("reuses one process resource pair until shutdown completes", () => {
    const lifecycle = new DatabaseLifecycle();
    const resources = {
      client: { $disconnect: vi.fn().mockResolvedValue(undefined) },
      pool: { ended: false, end: vi.fn().mockResolvedValue(undefined) },
    };
    const factory = vi.fn(() => resources);
    expect(lifecycle.getOrCreate(factory)).toBe(resources);
    expect(lifecycle.getOrCreate(factory)).toBe(resources);
    expect(factory).toHaveBeenCalledOnce();
  });

  it("serializes concurrent shutdown and clears resources only after both owners close", async () => {
    const lifecycle = new DatabaseLifecycle();
    const disconnect = deferred();
    const end = vi.fn().mockResolvedValue(undefined);
    const resources = {
      client: { $disconnect: vi.fn(() => disconnect.promise) },
      pool: { ended: false, end },
    };
    lifecycle.getOrCreate(() => resources);

    const first = lifecycle.close();
    const second = lifecycle.close();
    expect(resources.client.$disconnect).toHaveBeenCalledOnce();
    expect(lifecycle.current()).toBe(resources);
    expect(() => lifecycle.getOrCreate(() => resources)).toThrow("shutting down");

    disconnect.resolve();
    await Promise.all([first, second]);
    expect(end).toHaveBeenCalledOnce();
    expect(lifecycle.current()).toBeUndefined();
    await lifecycle.close();
    expect(end).toHaveBeenCalledOnce();
  });

  it("still closes the external pool when the client disconnect fails", async () => {
    const lifecycle = new DatabaseLifecycle();
    const failure = new Error("client disconnect failed");
    const pool = { ended: false, end: vi.fn().mockResolvedValue(undefined) };
    lifecycle.getOrCreate(() => ({
      client: { $disconnect: vi.fn().mockRejectedValue(failure) },
      pool,
    }));
    await expect(lifecycle.close()).rejects.toBe(failure);
    expect(pool.end).toHaveBeenCalledOnce();
    expect(lifecycle.current()).toBeUndefined();
  });
});
