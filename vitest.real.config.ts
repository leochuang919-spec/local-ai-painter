import { defineConfig } from 'vitest/config';

// 真實出圖測試（需要啟動中的 sd-server，見 tests/real）
export default defineConfig({
  test: {
    include: ['tests/real/**/*.test.ts'],
    testTimeout: 20 * 60_000,
  },
});
