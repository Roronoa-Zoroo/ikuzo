import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createRateLimiter, fetchWithTimeout, RequestCancelledError, setConnected } from "./http";

const INTERVAL = 700;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("createRateLimiter", () => {
  it("starts the first request at once and spaces the others", async () => {
    const limit = createRateLimiter(INTERVAL);
    const start = Date.now();
    const times: number[] = [];
    const run = async () => {
      await limit(async () => {
        times.push(Date.now() - start);
        await Promise.resolve();
      });
    };
    const all = Promise.all([run(), run(), run()]);
    await vi.runAllTimersAsync();
    await all;
    expect(times).toEqual([0, INTERVAL, 2 * INTERVAL]);
  });

  it("lets what the user opened pass everything that waits, and background work go last", async () => {
    const limit = createRateLimiter(INTERVAL);
    const order: string[] = [];
    const run = async (name: string, priority?: "first" | "last") => {
      await limit(
        async () => {
          order.push(name);
          await Promise.resolve();
        },
        { priority }
      );
    };
    const all = Promise.all([run("running"), run("refresh", "last"), run("row 1"), run("row 2"), run("page", "first")]);
    await vi.runAllTimersAsync();
    await all;
    expect(order).toEqual(["running", "page", "row 1", "row 2", "refresh"]);
  });

  it("drops a cancelled request without using its turn", async () => {
    const limit = createRateLimiter(INTERVAL);
    const start = Date.now();
    const controller = new AbortController();
    const outdated = vi.fn(async () => {
      await Promise.resolve();
    });
    void limit(async () => {
      await Promise.resolve();
    });
    const cancelled = limit(outdated, { signal: controller.signal });
    const next = limit(async () => await Promise.resolve(Date.now() - start));
    controller.abort();
    await expect(cancelled).rejects.toBeInstanceOf(RequestCancelledError);
    await vi.runAllTimersAsync();
    await expect(next).resolves.toBe(INTERVAL);
    expect(outdated).not.toHaveBeenCalled();
  });

  it("carries on after a request fails", async () => {
    const limit = createRateLimiter(INTERVAL);
    await expect(
      limit(async () => {
        await Promise.resolve();
        throw new Error("offline");
      })
    ).rejects.toThrow("offline");
    const next = limit(async () => await Promise.resolve("ok"));
    await vi.runAllTimersAsync();
    await expect(next).resolves.toBe("ok");
  });
});

/** A server that never answers; it only notices when the request is given up. */
const silentServer = async (_url: string, init: RequestInit) =>
  // oxlint-disable-next-line promise/avoid-new
  await new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => {
      reject(new Error("aborted"));
    });
  });

describe("fetchWithTimeout", () => {
  it("tells a server that does not answer from a request nobody wants any more", async () => {
    vi.stubGlobal("fetch", silentServer);
    const slow = expect(fetchWithTimeout("https://example.org/a")).rejects.toThrow("No answer from example.org");
    await vi.runAllTimersAsync();
    await slow;

    const controller = new AbortController();
    const left = expect(
      fetchWithTimeout("https://example.org/a", { signal: controller.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);
    controller.abort();
    await left;
  });

  it("gives up sooner while the phone has no connection", async () => {
    vi.stubGlobal("fetch", silentServer);
    setConnected(false);
    const offline = expect(fetchWithTimeout("https://example.org/a")).rejects.toThrow("within 2s");
    setConnected(true);
    const online = expect(fetchWithTimeout("https://example.org/a")).rejects.toThrow("within 8s");
    await vi.runAllTimersAsync();
    await Promise.all([offline, online]);
  });
});
