import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['packages/*/test/**/*.test.ts', 'devices/*/test/**/*.test.ts', 'skills/*/template/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'] } });
