import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  analyzeDeviceHardware,
  evaluateModelForDevice,
  rankModelsForDevice,
  type DownloadProgress,
  type HardwareProfile,
} from '@geckoql/shared';
import { CURATED_MODELS, ModelManager } from '@geckoql/models';
import { GeckoqlPersistenceStore, openGeckoqlDatabase } from '@geckoql/persistence';

const GIB = 1024 ** 3;

function makeHardware(opts: {
  totalGb: number;
  availGb: number;
  backend: 'cpu' | 'metal' | 'cuda';
  vramGb?: number;
  cores?: number;
}): HardwareProfile {
  return {
    platform: opts.backend === 'cuda' ? 'linux' : 'darwin',
    osRelease: '24.0.0',
    hostname: 'test-host',
    cpu: {
      model: opts.backend === 'metal' ? 'Apple M3 Pro' : 'Intel Core i7',
      architecture: opts.backend === 'metal' ? 'arm64' : 'x64',
      physicalCores: opts.cores ?? 8,
      logicalThreads: (opts.cores ?? 8) * 2,
    },
    memory: {
      totalBytes: opts.totalGb * GIB,
      availableBytes: opts.availGb * GIB,
      usedBytes: (opts.totalGb - opts.availGb) * GIB,
    },
    gpus:
      opts.backend === 'cpu'
        ? []
        : [
            {
              vendor: opts.backend === 'metal' ? 'Apple' : 'NVIDIA',
              model: opts.backend === 'metal' ? 'Apple M3 Pro GPU' : 'RTX 4090',
              vramBytes: (opts.vramGb ?? opts.totalGb * 0.75) * GIB,
              backend: opts.backend,
              isIntegrated: opts.backend === 'metal',
            },
          ],
    primaryGPU:
      opts.backend === 'cpu'
        ? undefined
        : {
            vendor: opts.backend === 'metal' ? 'Apple' : 'NVIDIA',
            model: opts.backend === 'metal' ? 'Apple M3 Pro GPU' : 'RTX 4090',
            vramBytes: (opts.vramGb ?? opts.totalGb * 0.75) * GIB,
            backend: opts.backend,
            isIntegrated: opts.backend === 'metal',
          },
    disks: [{ mount: '/', totalBytes: 500 * GIB, usedBytes: 200 * GIB, availableBytes: 300 * GIB }],
    detectedAt: Date.now(),
  };
}

describe('Device-based model recommendations & ModelManager download state', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-models-'));

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('picks compact fast SQL models on 8 GB CPU-only machines and flags 7B models as oversized', () => {
    const hw8gbCpu = makeHardware({ totalGb: 8, availGb: 5.5, backend: 'cpu', cores: 4 });
    const summary = analyzeDeviceHardware(hw8gbCpu);
    expect(summary.hasHardwareAcceleration).toBe(false);
    expect(summary.primaryBackend).toBe('cpu');

    const ranked = rankModelsForDevice(CURATED_MODELS, hw8gbCpu);
    expect(ranked[0].compatibility.isTopDevicePick).toBe(true);
    expect(ranked[0].compatibility.tierLabel).toBe('Best for This Device');
    expect(['Excellent', 'Good']).toContain(ranked[0].compatibility.rating);
    expect(ranked[0].model.id).not.toBe('qwen2.5-coder-7b-instruct');

    const qwen7b = CURATED_MODELS.find((m) => m.id === 'qwen2.5-coder-7b-instruct')!;
    const eval7b = evaluateModelForDevice(qwen7b, qwen7b.variants[0], hw8gbCpu);
    expect(['Not recommended', 'Unsupported']).toContain(eval7b.rating);

    const eval7bLowMem = evaluateModelForDevice(qwen7b, qwen7b.variants[0], hw8gbCpu, {
      lowMemoryMode: true,
    });
    expect(eval7bLowMem.estimatedMemoryBytes).toBeLessThan(eval7b.estimatedMemoryBytes);
  });

  it('detects GPU VRAM offload on Metal 18 GB and CUDA 64 GB devices', () => {
    const hwMetal = makeHardware({ totalGb: 18, availGb: 14, backend: 'metal', vramGb: 12, cores: 11 });
    const rankedMetal = rankModelsForDevice(CURATED_MODELS, hwMetal);
    const topMetal = rankedMetal[0];
    expect(topMetal.compatibility.rating).toBe('Excellent');
    expect(topMetal.compatibility.canFitInVRAM).toBe(true);
    expect(topMetal.compatibility.executionBackend).toBe('metal');
    expect(topMetal.compatibility.recommendedGpuLayers).toBeGreaterThan(0);

    const hwCuda = makeHardware({ totalGb: 64, availGb: 52, backend: 'cuda', vramGb: 24, cores: 16 });
    const qwen7b = CURATED_MODELS.find((m) => m.id === 'qwen2.5-coder-7b-instruct')!;
    const evalCuda7b = evaluateModelForDevice(qwen7b, qwen7b.variants[0], hwCuda);
    expect(evalCuda7b.rating).toBe('Excellent');
    expect(evalCuda7b.canFitInVRAM).toBe(true);
    expect(evalCuda7b.executionBackend).toBe('cuda');
  });

  it('never recommends a 6 GB model on an 8 GB host, including low-memory mode', () => {
    const hardware = makeHardware({ totalGb: 8, availGb: 6, backend: 'cpu' });
    const model = CURATED_MODELS[1];
    const variant = { ...model.variants[0], sizeBytes: 6 * GIB, estimatedRAMBytes: 6 * GIB };
    for (const lowMemoryMode of [false, true]) {
      const result = evaluateModelForDevice(model, variant, hardware, { lowMemoryMode });
      expect(result.estimatedMemoryBytes).toBeGreaterThan(variant.sizeBytes);
      expect(result.isRecommendedForDevice).toBe(false);
      expect(['Not recommended', 'Unsupported']).toContain(result.rating);
    }
  });

  it('deduplicates concurrent startDownload calls and persists installation before completed status emits', async () => {
    const db = await openGeckoqlDatabase(path.join(tmpDir, 'models.sqlite'));
    const store = new GeckoqlPersistenceStore(db);
    const modelsDir = path.join(tmpDir, 'gguf-store');
    const manager = new ModelManager(store, modelsDir);

    const payload = Buffer.from('GGUF_TEST_BINARY_CONTENT'.repeat(128));
    const server = http.createServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(payload.length),
      });
      setTimeout(() => {
        res.end(payload);
      }, 40);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const downloadUrl = `http://127.0.0.1:${port}/test-sql-model.gguf`;

    try {
      const events: DownloadProgress[] = [];
      let completedSawInstalled = false;

      const dlId1 = manager.startDownload({
        modelId: 'custom-sql-test',
        variantId: 'custom-sql-test-q4',
        name: 'Custom SQL Test',
        sizeBytes: payload.length,
        downloadUrl,
        onProgress: (p) => {
          events.push(p);
          if (p.status === 'completed') {
            completedSawInstalled = manager
              .getInstalledModels()
              .some((inst) => inst.variantId === 'custom-sql-test-q4');
          }
        },
      });

      // Immediately visible in activeDownloads
      expect(manager.getActiveDownloads().some((d) => d.id === dlId1)).toBe(true);

      // Duplicate call for the same variant returns the same downloadId
      const dlId2 = manager.startDownload({
        modelId: 'custom-sql-test',
        variantId: 'custom-sql-test-q4',
        name: 'Custom SQL Test',
        sizeBytes: payload.length,
        downloadUrl,
      });
      expect(dlId2).toBe(dlId1);

      // Wait until completed fires
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 5000;
        const timer = setInterval(() => {
          if (events.some((e) => e.status === 'completed')) {
            clearInterval(timer);
            resolve();
          } else if (Date.now() > deadline) {
            clearInterval(timer);
            reject(new Error('Timed out waiting for local HTTP model download completion'));
          }
        }, 15);
      });

      expect(completedSawInstalled).toBe(true);
      expect(manager.getActiveDownloads()).toEqual([]);
    } finally {
      server.close();
      db.close();
    }
  });
});
