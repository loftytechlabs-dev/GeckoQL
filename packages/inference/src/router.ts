import type {
  ModelInstallation,
  QueryIntent,
  RoutingPolicy,
  SqlEngineType,
} from '@geckoql/shared';

export type RoutingTaskComplexity = 'simple' | 'complex' | 'explanation';

export interface RoutingDecision {
  targetInstallationId?: string;
  targetModelName?: string;
  reason: string;
  complexity: RoutingTaskComplexity;
  requiresModelSwitch: boolean;
}

export function classifySqlTaskComplexity(intent: QueryIntent, engine: SqlEngineType): RoutingTaskComplexity {
  if (intent.kind === 'optimize_query' || intent.kind === 'analyze_relationships') {
    return 'complex';
  }
  if (
    intent.kind === 'compare_datasets' ||
    intent.kind === 'create_object' ||
    intent.kind === 'modify_schema' ||
    Boolean(intent.relatedMetricTable) ||
    (intent.targetEntities && intent.targetEntities.length > 1) ||
    engine === 'postgres' && Boolean(intent.groupBy)
  ) {
    return 'complex';
  }
  return 'simple';
}

export class AdaptiveModelRouter {
  public selectModel(params: {
    policy: RoutingPolicy;
    complexity: RoutingTaskComplexity;
    installedModels: ModelInstallation[];
    activeInstallationId?: string;
    availableMemoryBytes?: number;
  }): RoutingDecision {
    const { policy, complexity, installedModels, activeInstallationId, availableMemoryBytes } = params;
    const active = installedModels.find((m) => m.id === activeInstallationId);

    if (installedModels.length === 0) {
      return {
        reason: 'No local GGUF models installed.',
        complexity,
        requiresModelSwitch: false,
      };
    }

    if (policy.mode === 'manual') {
      const target = active || installedModels[0];
      return {
        targetInstallationId: target.id,
        targetModelName: target.name,
        reason: 'Manual routing policy uses the currently active model.',
        complexity,
        requiresModelSwitch: target.id !== activeInstallationId,
      };
    }

    // Filter models within memory budget if specified
    const maxBytes =
      policy.maxMemoryBudgetMb
        ? policy.maxMemoryBudgetMb * 1024 * 1024
        : availableMemoryBytes
        ? availableMemoryBytes * 0.8
        : undefined;

    const withinBudget = maxBytes
      ? installedModels.filter((m) => m.sizeBytes * 1.3 <= maxBytes)
      : installedModels;
    const pool = withinBudget.length > 0 ? withinBudget : installedModels;

    // Explicit routing overrides
    const preferredId =
      complexity === 'simple'
        ? policy.simpleTasksModelId
        : complexity === 'complex'
        ? policy.complexSqlModelId
        : policy.explanationModelId;

    if (preferredId) {
      const preferred = pool.find((m) => m.id === preferredId);
      if (preferred) {
        return {
          targetInstallationId: preferred.id,
          targetModelName: preferred.name,
          reason: `Policy maps ${complexity} tasks to ${preferred.name}.`,
          complexity,
          requiresModelSwitch: preferred.id !== activeInstallationId,
        };
      }
    }

    // Avoid unnecessary model reloads if the currently loaded model is verified or sufficient
    if (policy.avoidUnnecessaryReloads && active && pool.some((m) => m.id === active.id)) {
      if (complexity === 'simple') {
        return {
          targetInstallationId: active.id,
          targetModelName: active.name,
          reason: `Reusing loaded model ${active.name} to avoid reload overhead.`,
          complexity,
          requiresModelSwitch: false,
        };
      }
      if (active.verifiedCapabilities?.complex_joins?.verified || active.sizeBytes >= 1_500_000_000) {
        return {
          targetInstallationId: active.id,
          targetModelName: active.name,
          reason: `Loaded model ${active.name} is capable of ${complexity} SQL synthesis.`,
          complexity,
          requiresModelSwitch: false,
        };
      }
    }

    // Otherwise score candidates by verified capabilities, coder specialization, & size vs low-memory preference
    const scored = [...pool].sort((a, b) => {
      const capabilityTier = (m: ModelInstallation) => {
        if (complexity === 'complex') {
          const isCoderOrSubstantial = m.sizeBytes >= 700_000_000 || /coder|sql|qwen|deepseek/i.test(m.name);
          return (
            (m.verifiedCapabilities?.complex_joins?.verified ? 20 : 0) +
            (isCoderOrSubstantial ? 12 : 0) +
            (m.verifiedCapabilities?.sql_generation?.verified ? 5 : 0)
          );
        }
        return m.verifiedCapabilities?.sql_generation?.verified ? 5 : 0;
      };
      const aCap = capabilityTier(a);
      const bCap = capabilityTier(b);
      if (bCap !== aCap) return bCap - aCap;
      return complexity === 'simple' || policy.preferLowMemory
        ? a.sizeBytes - b.sizeBytes
        : b.sizeBytes - a.sizeBytes;
    });

    const chosen = scored[0];
    return {
      targetInstallationId: chosen.id,
      targetModelName: chosen.name,
      reason: `Adaptive router selected ${chosen.name} for ${complexity} task.`,
      complexity,
      requiresModelSwitch: chosen.id !== activeInstallationId,
    };
  }
}
