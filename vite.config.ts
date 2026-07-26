import { defineConfig } from 'vitest/config';

// `base` must match the GitHub Pages path. For a project page served from
// https://<user>.github.io/wildcard-advisor/ this has to be '/wildcard-advisor/'.
// Overridable so a custom domain or user page can build with BASE_PATH=/.
const base = process.env.BASE_PATH ?? '/wildcard-advisor/';

export default defineConfig({
  base,
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tools/**/*.test.ts'],
  },
});
