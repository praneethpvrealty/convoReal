import { defineConfig } from 'vitest/config';

// Tests against a private, disposable PostgreSQL server that the run creates
// and deletes (src/test/local-db). They need PostgreSQL installed, which CI
// does not have, so they stay out of `npm test`. They never use .env.local.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    include: ['src/**/*.localdb.ts'],
    // Every file uses the one database, so they take turns.
    fileParallelism: false,
    globalSetup: ['./src/test/local-db/global-setup.ts'],
    env: {
      NEXT_PUBLIC_SUPABASE_URL: 'http://local-db.invalid',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'unused',
      SUPABASE_SERVICE_ROLE_KEY: 'unused',
      SUPABASE_DB_URL: '',
      GEMINI_API_KEY: 'unused',
    },
    testTimeout: 20_000,
  },
});
