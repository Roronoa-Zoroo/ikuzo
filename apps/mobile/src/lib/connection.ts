import { setConnected } from "@ikuzo/anime/http";
import { onlineManager } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import * as Network from "expo-network";
import { Platform } from "react-native";

/**
 * Tells TanStack Query whether there is a connection, so pages that failed without one load as soon
 * as it is back. (In a browser it finds out by itself.)
 */
export const watchConnection = (queryClient: QueryClient): void => {
  if (Platform.OS !== "web") {
    let reachable = true;
    onlineManager.setEventListener((setOnline) => {
      const update = ({ isConnected, isInternetReachable }: Network.NetworkState) => {
        setOnline(isConnected ?? true);
        // Android says "connected" a moment before the internet can be reached. What was loaded in
        // between has failed again, so it gets another try once it really works.
        if (isInternetReachable === true && !reachable) {
          void queryClient.refetchQueries({ predicate: ({ state }) => state.status === "error", type: "active" });
        }
        reachable = isInternetReachable ?? true;
      };
      const start = async () => {
        try {
          update(await Network.getNetworkStateAsync());
        } catch {
          // Unknown: requests are tried as if there is a connection.
        }
      };
      void start();
      const subscription = Network.addNetworkStateListener(update);
      return () => {
        subscription.remove();
      };
    });
  }
  onlineManager.subscribe(setConnected);
};
