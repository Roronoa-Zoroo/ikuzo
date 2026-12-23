import path from "node:path";

import { defineConfig } from "vitest/config";

/** Unit tests cover the app's own logic on Node; phone features (storage, sign-in) are replaced in each test. */
export default defineConfig({
  resolve: { alias: { "@": path.join(import.meta.dirname, "src") } },
  test: { include: ["src/**/*.test.ts"] },
});
