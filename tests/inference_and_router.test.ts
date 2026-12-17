import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AdaptiveModelRouter, InferenceService } from '@geckoql/inference';
import { LlamaRuntime } from '@geckoql/runtime-engines';
import { CredentialVault } from '@geckoql/security';
import type { ModelInstallation, RoutingPolicy } from '@geckoql/shared';

describe('Adaptive model routing & inference schema privacy', () => {
  it('routes simple vs complex queries appropriately and avoids unnecessary reloads', () => {
    const router = new AdaptiveModelRouter();
    const models: ModelInstallation[] = [
      {
        id: 'm_small',
        modelId: 'qwen2.5-0.5b',
        variantId: 'q4',
        name: 'Qwen 0.5B',
        localPath: '/tmp/small.gguf',
        sizeBytes: 500_000_000,
        installedAt: 1,
        isLoaded: true,
        format: 'gguf',
        quantization: 'Q4_K_M',
        contextLength: 4096,
        verifiedCapabilities: { sql_generation: { verified: true, testedAt: 1 } },
      },
      {
        id: 'm_coder',
        modelId: 'qwen2.5-coder-7b',
        variantId: 'q4',
        name: 'Qwen Coder 7B',
        localPath: '/tmp/coder.gguf',
        sizeBytes: 4_500_000_000,
        installedAt: 1,
        isLoaded: false,
        format: 'gguf',
        quantization: 'Q4_K_M',
        contextLength: 32768,
        verifiedCapabilities: {
          sql_generation: { verified: true, testedAt: 1 },
          complex_joins: { verified: true, testedAt: 1 },
        },
      },
    ];

    const policy: RoutingPolicy = {
      mode: 'adaptive',
      preferLowMemory: false,
      avoidUnnecessaryReloads: true,
    };

    const simple = router.selectModel({
      policy,
      complexity: 'simple',
      installedModels: models,
      activeInstallationId: 'm_small',
    });
    expect(simple.targetInstallationId).toBe('m_small');
    expect(simple.requiresModelSwitch).toBe(false);

    const complex = router.selectModel({
      policy,
      complexity: 'complex',
      installedModels: models,
      activeInstallationId: 'm_small',
    });
    expect(complex.targetInstallationId).toBe('m_coder');
    expect(complex.requiresModelSwitch).toBe(true);

    // Ensure tiny 135M model with sql_generation verified does NOT beat unbenchmarked 1.5B Coder on complex SQL
    const smolVsQwen: ModelInstallation[] = [
      {
        id: 'inst_smol',
        modelId: 'smollm2-135m',
        variantId: 'q8_0',
        name: 'SmolLM2 135M Instruct',
        localPath: '/tmp/smol.gguf',
        sizeBytes: 144_811_360,
        installedAt: 1,
        isLoaded: true,
        format: 'gguf',
        quantization: 'Q8_0',
        contextLength: 2048,
        verifiedCapabilities: { sql_generation: { verified: true, testedAt: 1 } },
      },
      {
        id: 'inst_qwen',
        modelId: 'qwen2.5-coder-1.5b',
        variantId: 'q4_k_m',
        name: 'Qwen 2.5 Coder 1.5B Instruct',
        localPath: '/tmp/qwen.gguf',
        sizeBytes: 1_117_320_768,
        installedAt: 2,
        isLoaded: false,
        format: 'gguf',
        quantization: 'Q4_K_M',
        contextLength: 32768,
      },
    ];
    const complexSwitch = router.selectModel({
      policy,
      complexity: 'complex',
      installedModels: smolVsQwen,
      activeInstallationId: 'inst_smol',
    });
    expect(complexSwitch.targetInstallationId).toBe('inst_qwen');
  });

  it('blocks sending schema context to external providers unless explicitly authorized', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geckoql-inf-'));
    const runtime = new LlamaRuntime(tmpDir);
    const vault = new CredentialVault(path.join(tmpDir, 'vault.json'));
    const svc = new InferenceService(runtime, vault);

    svc.loadProviders([
      {
        id: 'zaylo_ext',
        name: 'Zaylo External',
        kind: 'zaylo',
        baseUrl: 'http://127.0.0.1:4444/v1',
        enabled: true,
        isDefault: false,
        allowSchemaTransmission: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ]);

    await expect(
      svc.chat({
        providerId: 'zaylo_ext',
        containsSchemaContext: true,
        request: { model: 'default', messages: [{ role: 'user', content: 'SELECT 1' }] },
      })
    ).rejects.toThrow(/not permitted to receive database schema/i);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
