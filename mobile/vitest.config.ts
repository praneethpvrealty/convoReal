import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));
const shared = fileURLToPath(new URL('../src', import.meta.url));

export default defineConfig({
  // tsconfig keeps JSX for Metro; the test runner has to compile it.
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      '@shared': shared.replace(/\/$/, ''),
      '@': root.replace(/\/$/, ''),
    },
  },
  test: {
    environment: 'node',
    // lib tests are pure logic. A component test opts into a DOM per file
    // (`// @vitest-environment happy-dom`), renders through
    // react-native-web and mocks every native, Supabase and network
    // module it reaches. Neither replaces running the app on a phone.
    include: ['lib/**/*.test.ts', 'components/**/*.test.tsx'],
  },
});
