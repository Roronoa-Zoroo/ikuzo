import { QueryClient, QueryObserver } from "@tanstack/react-query";
import type { NetworkState } from "expo-network";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { watchConnection } from "./connection";

const phone = vi.hoisted(() => ({ report: undefined as ((state: NetworkState) => void) | undefined }));

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-network", () => ({
  addNetworkStateListener: (listener: (state: NetworkState) => void) => {
    phone.report = listener;
    return {
      remove: () => {
        phone.report = undefined;
      },
    };
  },
  getNetworkStateAsync: async () => await Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

it("loads a failed page once the internet can be reached, not only when Android says it is connected", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { networkMode: "offlineFirst", retry: false } } });
  queryClient.mount();
  watchConnection(queryClient);
  let works = false;
  const load = vi.fn(async () => {
    await Promise.resolve();
    if (!works) {
      throw new Error("fetch failed");
    }
    return "page";
  });
  await vi.runAllTimersAsync();
  phone.report?.({ isConnected: false, isInternetReachable: false });
  const page = new QueryObserver(queryClient, { queryFn: load, queryKey: ["page"] });
  const leave = page.subscribe(() => {
    // Being watched is what makes the page active.
  });
  await vi.runAllTimersAsync();
  expect(page.getCurrentResult().status).toBe("error");

  phone.report?.({ isConnected: true, isInternetReachable: false });
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledTimes(2);
  expect(page.getCurrentResult().status).toBe("error");

  works = true;
  phone.report?.({ isConnected: true, isInternetReachable: true });
  await vi.runAllTimersAsync();
  expect(page.getCurrentResult().data).toBe("page");

  // Android reports often: what has loaded is left alone.
  phone.report?.({ isConnected: true, isInternetReachable: true });
  await vi.runAllTimersAsync();
  expect(load).toHaveBeenCalledTimes(3);
  leave();
});
