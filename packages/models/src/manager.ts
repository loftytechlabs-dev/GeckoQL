import fs from 'node:fs';
import path from 'node:path';
import {
  GeckoqlError,
  NotFoundError,
  type DownloadProgress,
  type Model,
  type ModelCapabilityTag,
  type ModelInstallation,
  type ModelQuantization,
} from '@geckoql/shared';
import { CURATED_MODELS } from './curated.js';
import { ModelDownloader } from './downloader.js';
import { HuggingFaceProvider } from './huggingface.js';

export interface ModelPersistencePort {
  listInstallations(): ModelInstallation[];
  getInstallation(id: string): ModelInstallation | null;
  upsertInstallation(inst: ModelInstallation): void;
  deleteInstallation(id: string): void;
}

export class ModelManager {
  private downloader = new ModelDownloader();
  private hfProvider = new HuggingFaceProvider();
  private activeDownloads = new Map<string, DownloadProgress>();
  private modelsDir: string;

  constructor(private persistence: ModelPersistencePort, modelsDir: string) {
    this.modelsDir = modelsDir;
    if (!fs.existsSync(this.modelsDir)) {
      fs.mkdirSync(this.modelsDir, { recursive: true });
    }
    this.scanLocalDirectory();
  }

  public getModelsDir(): string {
    return this.modelsDir;
  }

  public setModelsDir(dir: string): string {
    this.modelsDir = dir;
    if (!fs.existsSync(this.modelsDir)) {
      fs.mkdirSync(this.modelsDir, { recursive: true });
    }
    this.scanLocalDirectory();
    return this.modelsDir;
  }

  public getAvailableModels(): Model[] {
    return CURATED_MODELS;
  }

  public async searchHuggingFace(query: string, limit = 12): Promise<Model[]> {
    return this.hfProvider.search(query, limit);
  }

  public scanLocalDirectory(): void {
    if (!fs.existsSync(this.modelsDir)) return;
    try {
      const entries = fs.readdirSync(this.modelsDir, { withFileTypes: true });
      const existing = this.persistence.listInstallations();

      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.gguf')) continue;
        const fullPath = path.join(this.modelsDir, entry.name);
        if (existing.some((i) => i.localPath === fullPath)) continue;

        const stats = fs.statSync(fullPath);
        const quantMatch = entry.name.match(/(Q4_K_M|Q4_K_S|Q5_K_M|Q6_K|Q8_0|F16|Q3_K_M)/i);
        const quantization = (quantMatch ? quantMatch[1].toUpperCase() : 'Q4_K_M') as ModelQuantization;
        const baseId = entry.name.replace(/\.gguf$/i, '');

        const curatedMatch = CURATED_MODELS.find((m) =>
          m.variants.some((v) => path.basename(v.downloadUrl) === entry.name)
        );
        const variantMatch = curatedMatch?.variants.find((v) => path.basename(v.downloadUrl) === entry.name);

        this.persistence.upsertInstallation({
          id: `inst_${baseId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
          modelId: curatedMatch?.id || baseId,
          variantId: variantMatch?.id || baseId,
          name: curatedMatch?.name || baseId.replace(/[-_]/g, ' '),
          publisher: curatedMatch?.publisher || 'Local File',
          parameterCount: curatedMatch?.parameterCount,
          architecture: curatedMatch?.architecture,
          license: curatedMatch?.license,
          localPath: fullPath,
          sizeBytes: stats.size,
          installedAt: stats.mtimeMs || Date.now(),
          isLoaded: false,
          format: 'gguf',
          quantization,
          contextLength: variantMatch?.contextLength || 8192,
        });
      }
    } catch {}
  }

  public getInstalledModels(): ModelInstallation[] {
    this.scanLocalDirectory();
    return this.persistence.listInstallations().filter((inst) => fs.existsSync(inst.localPath));
  }

  public importLocalGguf(sourcePath: string): ModelInstallation {
    if (!fs.existsSync(sourcePath) || !sourcePath.toLowerCase().endsWith('.gguf')) {
      throw new GeckoqlError('Selected file must be an existing .gguf model file.', 'INVALID_MODEL_FILE');
    }
    const stats = fs.statSync(sourcePath);
    const filename = path.basename(sourcePath);
    const baseId = filename.replace(/\.gguf$/i, '');
    const quantMatch = filename.match(/(Q4_K_M|Q4_K_S|Q5_K_M|Q6_K|Q8_0|F16|Q3_K_M)/i);
    const quantization = (quantMatch ? quantMatch[1].toUpperCase() : 'Q4_K_M') as ModelQuantization;

    const inst: ModelInstallation = {
      id: `inst_${baseId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}`,
      modelId: baseId,
      variantId: baseId,
      name: baseId.replace(/[-_]/g, ' '),
      publisher: 'Local Import',
      localPath: sourcePath,
      sizeBytes: stats.size,
      installedAt: Date.now(),
      isLoaded: false,
      format: 'gguf',
      quantization,
      contextLength: 8192,
    };
    this.persistence.upsertInstallation(inst);
    return inst;
  }

  public startDownload(params: {
    modelId: string;
    variantId: string;
    downloadUrl?: string;
    name?: string;
    sizeBytes?: number;
    onProgress?: (p: DownloadProgress) => void;
  }): string {
    const model = CURATED_MODELS.find((m) => m.id === params.modelId);
    let variant = model?.variants.find((v) => v.id === params.variantId);

    if (!variant && params.downloadUrl) {
      variant = {
        id: params.variantId,
        name: params.name || 'Custom GGUF',
        quantization: 'Q4_K_M',
        format: 'gguf',
        sizeBytes: params.sizeBytes || 1_500_000_000,
        downloadUrl: params.downloadUrl,
        contextLength: 8192,
        estimatedRAMBytes: 2_500_000_000,
        estimatedVRAMBytes: 2_000_000_000,
        gpuLayers: 33,
      };
    }

    if (!variant) {
      throw new NotFoundError(`Model variant "${params.variantId}" not found.`);
    }

    const existingActive = Array.from(this.activeDownloads.values()).find(
      (d) =>
        (d.variantId === variant!.id || d.modelId === params.modelId) &&
        (d.status === 'downloading' || d.status === 'verifying')
    );
    if (existingActive) {
      return existingActive.id;
    }

    const downloadId = `dl_${variant.id}_${Date.now()}`;
    const filename = path.basename(new URL(variant.downloadUrl).pathname) || `${variant.id}.gguf`;
    const destPath = path.join(this.modelsDir, filename);

    const now = Date.now();
    const initialProgress: DownloadProgress = {
      id: downloadId,
      modelId: params.modelId,
      variantId: variant.id,
      filename,
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes: variant.sizeBytes,
      bytesPerSecond: 0,
      startedAt: now,
      updatedAt: now,
    };
    this.activeDownloads.set(downloadId, initialProgress);
    params.onProgress?.(initialProgress);

    let completedProgress: DownloadProgress | null = null;
    let terminalEmitted = false;

    const onProgress = (p: DownloadProgress) => {
      if (p.status === 'completed') {
        completedProgress = p;
        const verifyingProgress: DownloadProgress = { ...p, status: 'verifying' };
        this.activeDownloads.set(downloadId, verifyingProgress);
        params.onProgress?.(verifyingProgress);
        return;
      }
      if (p.status === 'cancelled' || p.status === 'failed' || p.status === 'paused') {
        terminalEmitted = true;
        this.activeDownloads.delete(downloadId);
      } else {
        this.activeDownloads.set(downloadId, p);
      }
      params.onProgress?.(p);
    };

    void this.downloader
      .download({
        id: downloadId,
        modelId: params.modelId,
        variantId: variant.id,
        url: variant.downloadUrl,
        destPath,
        expectedSizeBytes: variant.sizeBytes,
        expectedSha256: variant.sha256,
        onProgress,
      })
      .then((finalPath) => {
        const stats = fs.statSync(finalPath);
        this.persistence.upsertInstallation({
          id: `inst_${variant!.id}`,
          modelId: params.modelId,
          variantId: variant!.id,
          name: model?.name || params.name || filename,
          publisher: model?.publisher || 'Hugging Face',
          parameterCount: model?.parameterCount,
          architecture: model?.architecture,
          license: model?.license,
          localPath: finalPath,
          sizeBytes: stats.size,
          installedAt: Date.now(),
          isLoaded: false,
          format: 'gguf',
          quantization: variant!.quantization,
          contextLength: variant!.contextLength,
        });
        this.activeDownloads.delete(downloadId);
        terminalEmitted = true;
        const donePayload: DownloadProgress = completedProgress || {
          id: downloadId,
          modelId: params.modelId,
          variantId: variant!.id,
          filename,
          status: 'completed',
          downloadedBytes: stats.size,
          totalBytes: stats.size,
          bytesPerSecond: 0,
          startedAt: now,
          updatedAt: Date.now(),
        };
        params.onProgress?.(donePayload);
      })
      .catch((err: unknown) => {
        this.activeDownloads.delete(downloadId);
        if (!terminalEmitted) {
          terminalEmitted = true;
          const message = err instanceof Error ? err.message : 'Download failed';
          params.onProgress?.({
            id: downloadId,
            modelId: params.modelId,
            variantId: variant!.id,
            filename,
            status: 'failed',
            downloadedBytes: 0,
            totalBytes: variant!.sizeBytes,
            bytesPerSecond: 0,
            error: message,
            startedAt: now,
            updatedAt: Date.now(),
          });
        }
      });

    return downloadId;
  }

  public pauseDownload(downloadId: string): boolean {
    return this.downloader.pause(downloadId);
  }

  public cancelDownload(downloadId: string): boolean {
    const ok = this.downloader.cancel(downloadId);
    this.activeDownloads.delete(downloadId);
    return ok;
  }

  public getActiveDownloads(): DownloadProgress[] {
    return Array.from(this.activeDownloads.values());
  }

  public deleteInstallation(installationId: string): boolean {
    const inst = this.persistence.getInstallation(installationId);
    if (!inst) throw new NotFoundError(`Installation "${installationId}" not found.`);
    if (inst.isLoaded) {
      throw new GeckoqlError('Unload the active model before deleting it.', 'MODEL_IN_USE');
    }
    if (fs.existsSync(inst.localPath) && inst.localPath.startsWith(this.modelsDir)) {
      try {
        fs.unlinkSync(inst.localPath);
      } catch {}
    }
    this.persistence.deleteInstallation(installationId);
    return true;
  }

  public recordCapabilityVerification(
    installationId: string,
    capability: ModelCapabilityTag,
    verified: boolean,
    score?: number,
    tokensPerSec?: number
  ): ModelInstallation | null {
    const inst = this.persistence.getInstallation(installationId);
    if (!inst) return null;
    const updated: ModelInstallation = {
      ...inst,
      verifiedCapabilities: {
        ...(inst.verifiedCapabilities || {}),
        [capability]: {
          verified,
          score,
          tokensPerSec,
          testedAt: Date.now(),
        },
      },
    };
    this.persistence.upsertInstallation(updated);
    return updated;
  }
}
