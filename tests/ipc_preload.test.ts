import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Electron preload IPC whitelist parity', () => {
  it('exposes every main-process IPC handler channel in preload ALLOWED_CHANNELS', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const handlersSrc = fs.readFileSync(
      path.join(root, 'apps/desktop/electron/ipc/handlers.ts'),
      'utf8'
    );
    const preloadSrc = fs.readFileSync(
      path.join(root, 'apps/desktop/electron/preload.cjs'),
      'utf8'
    );

    const registered = [...handlersSrc.matchAll(/handle\(\s*'([^']+)'/g)].map((m) => m[1]);
    const allowedBlock = /const ALLOWED_CHANNELS = new Set\(\[([\s\S]*?)\]\);/.exec(preloadSrc)?.[1] || '';
    const allowed = new Set([...allowedBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]));

    const missing = registered.filter((ch) => !allowed.has(ch));
    expect(missing).toEqual([]);
  });
});
