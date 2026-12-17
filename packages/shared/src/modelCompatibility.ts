import type { GPUBackend, HardwareProfile, Model, ModelVariant } from './types.js';

export type DeviceCompatibilityRating =
  | 'Excellent'
  | 'Good'
  | 'Limited'
  | 'Not recommended'
  | 'Unsupported';

export interface DeviceHardwareSummary {
  supportedBackends: GPUBackend[];
  hasHardwareAcceleration: boolean;
  primaryGpuLabel: string;
  primaryBackend: GPUBackend;
  totalRamBytes: number;
  availableRamBytes: number;
  memoryBudgetBytes: number;
  vramBudgetBytes: number;
  maxRecommendedContext: number;
  cpuLabel: string;
  cpuCores: number;
  cpuThreads: number;
}

export interface ModelDeviceCompatibility {
  rating: DeviceCompatibilityRating;
  isRecommendedForDevice: boolean;
  isTopDevicePick: boolean;
  efficiencyRankScore: number;
  tierLabel: string;
  reason: string;
  executionBackend: GPUBackend;
  executionModeLabel: string;
  estimatedMemoryBytes: number;
  availableMemoryBytes: number;
  canFitInVRAM: boolean;
  recommendedContextLimit: number;
  recommendedGpuLayers: number;
  estimatedHeadroomBytes: number;
}

export interface EvaluatedModelRecommendation {
  model: Model;
  variant: ModelVariant;
  compatibility: ModelDeviceCompatibility;
}

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function fmtGB(bytes: number): string {
  if (bytes >= GIB) return `${(bytes / GIB).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / MIB))} MB`;
}

function parseParamBillions(paramCount: string): number {
  const normalized = paramCount.trim().toUpperCase();
  const match = normalized.match(/(\d+(?:\.\d+)?)\s*([BM])?/);
  if (!match) return 1.5;
  const val = parseFloat(match[1]);
  if (match[2] === 'M') return val / 1000;
  return val;
}

export function analyzeDeviceHardware(hardware: HardwareProfile): DeviceHardwareSummary {
  const supportedBackends: GPUBackend[] = [];
  let hasHardwareAcceleration = false;
  let vramBudgetBytes = 0;

  for (const gpu of hardware.gpus) {
    if (gpu.backend !== 'cpu' && !supportedBackends.includes(gpu.backend)) {
      supportedBackends.push(gpu.backend);
      hasHardwareAcceleration = true;
    }
    if (gpu.vramBytes && gpu.vramBytes > vramBudgetBytes) {
      vramBudgetBytes = Math.floor(gpu.vramBytes * (gpu.isIntegrated ? 0.7 : 0.85));
    }
  }

  if (supportedBackends.length === 0) {
    supportedBackends.push('cpu');
  }

  const totalRamBytes = hardware.memory.totalBytes;
  const availableRamBytes = hardware.memory.availableBytes;

  // Reserve 2 GB for OS stability on 6 GB+ hosts, 1 GB on smaller hosts
  const osReservedRAM = totalRamBytes >= 6 * GIB ? 2 * GIB : 1 * GIB;
  const appHeadroom = Math.max(768 * MIB, Math.min(2 * GIB, totalRamBytes * 0.12));
  const memoryBudgetBytes = Math.max(0, Math.min(totalRamBytes - osReservedRAM, availableRamBytes - appHeadroom));

  let maxRecommendedContext = 4096;
  if (totalRamBytes >= 32 * GIB) {
    maxRecommendedContext = 32768;
  } else if (totalRamBytes >= 16 * GIB) {
    maxRecommendedContext = 8192;
  } else if (totalRamBytes >= 8 * GIB) {
    maxRecommendedContext = 4096;
  } else {
    maxRecommendedContext = 2048;
  }

  const primaryGpu = hardware.primaryGPU || hardware.gpus[0];
  const primaryBackend = primaryGpu?.backend || supportedBackends[0] || 'cpu';
  const primaryGpuLabel = primaryGpu?.model || (primaryBackend === 'cpu' ? 'CPU Only' : primaryBackend.toUpperCase());

  return {
    supportedBackends,
    hasHardwareAcceleration,
    primaryGpuLabel,
    primaryBackend,
    totalRamBytes,
    availableRamBytes,
    memoryBudgetBytes,
    vramBudgetBytes,
    maxRecommendedContext,
    cpuLabel: hardware.cpu.model,
    cpuCores: hardware.cpu.physicalCores,
    cpuThreads: hardware.cpu.logicalThreads,
  };
}

export function evaluateModelForDevice(
  model: Model,
  variant: ModelVariant,
  hardware: HardwareProfile,
  options?: { lowMemoryMode?: boolean }
): ModelDeviceCompatibility {
  const summary = analyzeDeviceHardware(hardware);
  const isLowMemory = Boolean(options?.lowMemoryMode);

  const contextLimit = isLowMemory
    ? Math.min(variant.contextLength || 2048, 2048)
    : Math.min(variant.contextLength || 4096, summary.maxRecommendedContext);

  const kvPer1k = Math.max(64 * MIB, Math.min(384 * MIB, Math.floor(variant.sizeBytes * 0.08)));
  const kvCacheBytes = Math.floor((contextLimit / 1024) * kvPer1k * (isLowMemory ? 0.45 : 1.0));

  // Low-memory mode reduces KV cache use. It cannot make model weights disappear.
  const estimatedMemoryBytes = Math.max(
    Math.floor(variant.sizeBytes * 1.1 + 256 * MIB + kvCacheBytes),
    Math.floor((variant.estimatedRAMBytes || 0) * (isLowMemory ? 0.9 : 1))
  );

  let canFitInVRAM = false;
  let recommendedGpuLayers = 0;

  if (summary.hasHardwareAcceleration && summary.vramBudgetBytes > 0) {
    if (estimatedMemoryBytes <= summary.vramBudgetBytes) {
      canFitInVRAM = true;
      recommendedGpuLayers = variant.gpuLayers || 99;
    } else {
      const fraction = Math.min(1, Math.max(0, summary.vramBudgetBytes / Math.max(1, estimatedMemoryBytes)));
      recommendedGpuLayers = Math.floor((variant.gpuLayers || 33) * fraction);
    }
  }

  const executionBackend: GPUBackend =
    summary.hasHardwareAcceleration && recommendedGpuLayers > 0 ? summary.primaryBackend : 'cpu';
  const executionModeLabel = canFitInVRAM
    ? `GPU (${executionBackend.toUpperCase()})`
    : recommendedGpuLayers > 0
      ? `Hybrid (${executionBackend.toUpperCase()} + RAM)`
      : `CPU (${summary.cpuThreads} threads)`;

  const estStr = fmtGB(estimatedMemoryBytes);
  const availStr = fmtGB(summary.availableRamBytes);
  const totalStr = fmtGB(summary.totalRamBytes);
  const vramStr = fmtGB(summary.vramBudgetBytes);
  const estimatedHeadroomBytes = summary.availableRamBytes - estimatedMemoryBytes;

  let rating: DeviceCompatibilityRating;
  let reason: string;

  if (estimatedMemoryBytes > summary.totalRamBytes) {
    rating = 'Unsupported';
    reason = isLowMemory
      ? `Active working set (${estStr}) exceeds total system RAM (${totalStr}).`
      : `Estimated memory (${estStr}) exceeds total RAM (${totalStr}). Enable Low-Memory Mode or choose a smaller model.`;
  } else if (estimatedMemoryBytes > summary.memoryBudgetBytes) {
    rating = 'Not recommended';
    reason = `Needs ~${estStr}; safe budget is ${fmtGB(summary.memoryBudgetBytes)} (${availStr} free of ${totalStr}). Close apps or pick a lighter model.`;
  } else if (canFitInVRAM) {
    rating = 'Excellent';
    reason = `Fits cleanly in GPU memory (${estStr} est. vs ${vramStr} VRAM budget) with full ${executionBackend.toUpperCase()} acceleration.`;
  } else if (estimatedMemoryBytes <= summary.memoryBudgetBytes * 0.65 && estimatedMemoryBytes <= summary.availableRamBytes) {
    if (recommendedGpuLayers > 0) {
      rating = 'Excellent';
      reason = `Optimal fit with ${recommendedGpuLayers} GPU layers offloaded and ${fmtGB(estimatedHeadroomBytes)} free headroom.`;
    } else {
      rating = 'Excellent';
      reason = `Runs fast in ${availStr} free RAM (${estStr} est., ${fmtGB(estimatedHeadroomBytes)} headroom) across ${summary.cpuThreads} CPU threads.`;
    }
  } else if (estimatedMemoryBytes <= summary.memoryBudgetBytes * 0.88 && estimatedMemoryBytes <= summary.availableRamBytes) {
    rating = 'Good';
    reason = isLowMemory
      ? `Low-Memory Mode fits within RAM budget (~${estStr} active vs ${availStr} free).`
      : `Fits within device RAM budget (${estStr} est. vs ${availStr} free).`;
  } else {
    rating = 'Limited';
    reason = `Tight memory headroom (${estStr} est. vs ${availStr} free). Expect slower generation under heavy multitasking.`;
  }

  // Compute real device-efficiency ranking score (prioritizing models that run smoothly & fast for SQL on THIS machine)
  const paramsB = parseParamBillions(model.parameterCount);
  const ratingBaseScore: Record<DeviceCompatibilityRating, number> = {
    Excellent: 100,
    Good: 72,
    Limited: 35,
    'Not recommended': 10,
    Unsupported: 0,
  };

  let efficiencyRankScore = ratingBaseScore[rating];

  // SQL specialization bonus
  if (model.recommendedForSql) efficiencyRankScore += 18;
  if (model.capabilities.includes('sql_generation')) efficiencyRankScore += 6;
  if (model.capabilities.includes('complex_joins')) efficiencyRankScore += 4;

  // Device-aware parameter sweet spot:
  // - On GPU with plenty of VRAM/RAM (>= 24 GB): 3B-7B models shine
  // - On 12-20 GB machines or CPU-only hosts: 1.5B-3B models give best latency/quality balance
  // - On <= 8 GB machines: 0.5B-1.5B models avoid swap and stay responsive
  const totalGiB = summary.totalRamBytes / GIB;
  if (totalGiB <= 9) {
    if (paramsB >= 0.45 && paramsB <= 1.8) efficiencyRankScore += 22;
    else if (paramsB < 0.45) efficiencyRankScore += 12;
    else if (paramsB <= 3.5) efficiencyRankScore += 6;
    else efficiencyRankScore -= 15;
  } else if (executionBackend === 'cpu' || totalGiB < 24) {
    if (paramsB >= 1.2 && paramsB <= 3.5) efficiencyRankScore += 22;
    else if (paramsB >= 0.45 && paramsB < 1.2) efficiencyRankScore += 12;
    else if (paramsB > 5 && paramsB <= 8) efficiencyRankScore += 2;
  } else {
    if (paramsB >= 2.8 && paramsB <= 8.0) efficiencyRankScore += 24;
    else if (paramsB >= 1.2) efficiencyRankScore += 14;
  }

  // Headroom bonus (capped)
  if (estimatedHeadroomBytes > 2 * GIB) {
    efficiencyRankScore += Math.min(8, Math.floor(estimatedHeadroomBytes / (2 * GIB)));
  }

  let tierLabel = 'Balanced Fit';
  if (rating === 'Unsupported') tierLabel = 'Exceeds Device RAM';
  else if (rating === 'Not recommended') tierLabel = 'Heavy / Low Free RAM';
  else if (rating === 'Limited') tierLabel = 'Tight Memory';
  else if (rating === 'Excellent') {
    tierLabel = canFitInVRAM || paramsB <= 1.8 ? 'Fast & Efficient' : 'Strong SQL Fit';
  }

  const isRecommendedForDevice =
    (rating === 'Excellent' || rating === 'Good') && Boolean(model.recommendedForSql || paramsB <= 3.5);

  return {
    rating,
    isRecommendedForDevice,
    isTopDevicePick: false,
    efficiencyRankScore,
    tierLabel,
    reason,
    executionBackend,
    executionModeLabel,
    estimatedMemoryBytes,
    availableMemoryBytes: summary.availableRamBytes,
    canFitInVRAM,
    recommendedContextLimit: contextLimit,
    recommendedGpuLayers,
    estimatedHeadroomBytes,
  };
}

export function rankModelsForDevice(
  models: Model[],
  hardware: HardwareProfile,
  options?: { lowMemoryMode?: boolean }
): EvaluatedModelRecommendation[] {
  const evaluated: EvaluatedModelRecommendation[] = models
    .map((model) => {
      const variant = model.variants.find((v) => v.id === model.defaultVariantId) || model.variants[0];
      if (!variant) return null;
      return {
        model,
        variant,
        compatibility: evaluateModelForDevice(model, variant, hardware, options),
      };
    })
    .filter((item): item is EvaluatedModelRecommendation => item !== null)
    .sort((a, b) => b.compatibility.efficiencyRankScore - a.compatibility.efficiencyRankScore);

  const firstFit = evaluated.find(
    (item) => item.compatibility.rating === 'Excellent' || item.compatibility.rating === 'Good'
  );
  if (firstFit) {
    firstFit.compatibility.isTopDevicePick = true;
    firstFit.compatibility.tierLabel = 'Best for This Device';
    firstFit.compatibility.isRecommendedForDevice = true;
  }

  return evaluated;
}
