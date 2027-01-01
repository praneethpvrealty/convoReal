import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^react-native$/,
        replacement: at('mobile/node_modules/react-native-web/dist/index.js'),
      },
      {
        find: /^zustand$/,
        replacement: at('mobile/node_modules/zustand/esm/index.mjs'),
      },
      {
        find: /^zustand\/(\w+)$/,
        replacement: `${at('mobile/node_modules/zustand/esm/')}$1.mjs`,
      },
      { find: /^@shared\//, replacement: at('src/') },
      { find: /^@\//, replacement: at('mobile/') },
      {
        find: /^(react|react-dom|@tanstack\/react-query)(?=\/|$)/,
        replacement: `${at('node_modules/')}$1`,
      },
      {
        find: /^(@expo\/vector-icons|expo-router|expo-linear-gradient|expo-audio|expo-clipboard|expo-file-system|react-native-safe-area-context|@react-native-async-storage\/async-storage)(?=\/|$)/,
        replacement: `${at('mobile/node_modules/')}$1`,
      },
    ],
  },
  test: {
    environment: 'happy-dom',
    setupFiles: ['./src/test/setup-dom.ts'],
    include: ['e2e/mobile-*.test.tsx'],
    server: { deps: { inline: [/react-native-web/, /zustand/] } },
  },
});
