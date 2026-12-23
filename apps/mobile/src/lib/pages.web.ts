import { kv } from "./kv";

/** The browser's storage is small: a page that does not fit is not saved. */
export const pages = {
  ...kv,
  setItem: async (key: string, value: string): Promise<void> => {
    try {
      await kv.setItem(key, value);
    } catch {
      // The page itself is on screen.
    }
  },
};

export const tidyPages = async (): Promise<void> => {
  await Promise.resolve();
};
