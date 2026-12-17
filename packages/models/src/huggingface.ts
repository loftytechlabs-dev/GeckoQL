import type { Model, ModelQuantization, ModelVariant } from '@geckoql/shared';

export class HuggingFaceProvider {
  public readonly id = 'huggingface';

  public async search(query: string, limit = 12): Promise<Model[]> {
    try {
      const searchTerm = query.trim().toLowerCase().includes('gguf') ? query.trim() : `${query.trim()} GGUF`;
      const url = `https://huggingface.co/api/models?search=${encodeURIComponent(searchTerm)}&limit=${limit}&full=true`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'GeckoQLDesktop/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return [];

      const items = (await res.json()) as any[];
      const results: Model[] = [];

      for (const item of items) {
        const repoId = item.id || item.modelId;
        if (!repoId) continue;

        const parts = repoId.split('/');
        const publisher = parts.length > 1 ? parts[0] : 'Community';
        const rawName = parts.length > 1 ? parts[1] : repoId;
        const siblings: Array<{ rfilename: string; size?: number; lfs?: { size?: number } }> =
          item.siblings || [];

        const ggufFiles = siblings.filter(
          (s) => s.rfilename.endsWith('.gguf') && !s.rfilename.toLowerCase().includes('mmproj')
        );
        if (ggufFiles.length === 0) continue;

        const paramMatch = repoId.match(/(\d+(?:\.\d+)?[BM])/i);
        const paramCount = paramMatch ? paramMatch[1].toUpperCase() : 'Unknown';
        const tags: string[] = Array.isArray(item.tags) ? item.tags : ['gguf'];
        const licenseTag = tags.find((t) => t.startsWith('license:'));
        const license = licenseTag ? licenseTag.replace('license:', '') : item.cardData?.license;
        const arch = item.gguf?.architecture || item.config?.model_type || undefined;
        const ctxLen = Number(item.gguf?.context_length) || 8192;

        const variants: ModelVariant[] = [];
        for (const file of ggufFiles.slice(0, 6)) {
          const filename = file.rfilename;
          const quantMatch = filename.match(/(Q4_K_M|Q4_K_S|Q5_K_M|Q6_K|Q8_0|F16|Q3_K_M)/i);
          const quantization = (quantMatch ? quantMatch[1].toUpperCase() : 'Q4_K_M') as ModelQuantization;
          const sizeBytes = Number(file.size ?? file.lfs?.size ?? 0);
          const estRam = sizeBytes > 0 ? Math.round(sizeBytes * 1.35) : 3_000_000_000;
          const estVram = sizeBytes > 0 ? Math.round(sizeBytes * 1.15) : 2_500_000_000;
          const variantId = `${repoId.replace(/[^a-zA-Z0-9]/g, '-')}-${quantization}`.toLowerCase();

          variants.push({
            id: variantId,
            name: `${quantization} (${filename.split('/').pop()})`,
            quantization,
            format: 'gguf',
            sizeBytes,
            downloadUrl: `https://huggingface.co/${repoId}/resolve/main/${filename}`,
            contextLength: ctxLen,
            estimatedRAMBytes: estRam,
            estimatedVRAMBytes: estVram,
            gpuLayers: 33,
          });
        }

        if (variants.length === 0) continue;
        const isSql = /sql|coder|code|qwen|deepseek/i.test(repoId);

        results.push({
          id: repoId.replace(/[^a-zA-Z0-9-]/g, '-').toLowerCase(),
          name: rawName.replace(/-GGUF$/i, '').replace(/_/g, ' '),
          publisher,
          description: item.description || `GGUF repository ${repoId} on Hugging Face`,
          parameterCount: paramCount,
          architecture: arch,
          license: typeof license === 'string' ? license : undefined,
          capabilities: isSql
            ? ['intent_classification', 'sql_generation', 'structured_json', 'query_explanation']
            : ['intent_classification', 'structured_json', 'query_explanation'],
          recommendedForSql: isSql,
          tags,
          variants,
          defaultVariantId: variants[0].id,
        });
      }

      return results;
    } catch {
      return [];
    }
  }
}
