import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@geckoql/shared': path.resolve(__dirname, './packages/shared/src'),
      '@geckoql/protocol': path.resolve(__dirname, './packages/protocol/src'),
      '@geckoql/persistence': path.resolve(__dirname, './packages/persistence/src'),
      '@geckoql/security': path.resolve(__dirname, './packages/security/src'),
      '@geckoql/hardware': path.resolve(__dirname, './packages/hardware/src'),
      '@geckoql/db-adapters': path.resolve(__dirname, './packages/db-adapters/src'),
      '@geckoql/schema-engine': path.resolve(__dirname, './packages/schema-engine/src'),
      '@geckoql/compiler': path.resolve(__dirname, './packages/compiler/src'),
      '@geckoql/analytics-studio': path.resolve(__dirname, './packages/analytics-studio/src'),
      '@geckoql/models': path.resolve(__dirname, './packages/models/src'),
      '@geckoql/runtime-engines': path.resolve(__dirname, './packages/runtime-engines/src'),
      '@geckoql/inference': path.resolve(__dirname, './packages/inference/src'),
      '@geckoql/monitoring': path.resolve(__dirname, './packages/monitoring/src'),
      '@geckoql/pipelines': path.resolve(__dirname, './packages/pipelines/src'),
    },
  },
});
