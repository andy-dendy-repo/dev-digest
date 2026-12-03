import { defineConfig } from 'vitest/config';

// No aliases on purpose: this package resolves nothing outside itself.
// `@devdigest/shared` is deliberately NOT reachable from here — see AGENTS.md.
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
  },
});
