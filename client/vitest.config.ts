import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { NEXT_REACT_MODULES } from "./src/test/next-react";

// Resolve React to the build Next's App Router runs, not node_modules (see src/test/next-react.ts).
const nextReactAliases = Object.entries(NEXT_REACT_MODULES).map(([name, file]) => ({
  find: new RegExp(`^${name}$`),
  replacement: file,
}));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      ...nextReactAliases,
      { find: "@", replacement: path.resolve(__dirname, "src") },
      { find: "@devdigest/shared", replacement: path.resolve(__dirname, "src/vendor/shared") },
      { find: "@devdigest/ui", replacement: path.resolve(__dirname, "src/vendor/ui") },
    ],
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/next-react-hook.ts", "./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
    // Externalized ESM deps are loaded by Node's ESM resolver, which skips both the
    // aliases above and next-react-hook.ts (CJS only), so they'd get node_modules
    // React. Inline them through Vite. A missing entry shows up as "Invalid hook call".
    server: {
      deps: {
        inline: [/@testing-library\//, /@tanstack\//],
      },
    },
  },
});
