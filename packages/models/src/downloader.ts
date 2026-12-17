import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { GeckoqlError, InsufficientResourcesError, type DownloadProgress } from '@geckoql/shared';

export interface DownloadOptions {
  id: string;
  modelId: string;
  variantId: string;
  url: string;
  destPath: string;
  expectedSizeBytes: number;
  expectedSha256?: string;
  onProgress?: (progress: DownloadProgress) => void;
}

export class ModelDownloader {
  private activeTasks = new Map<
    string,
    { abortController: AbortController; action: 'none' | 'pause' | 'cancel' }
  >();

  public async download(options: DownloadOptions): Promise<string> {
    const { id, modelId, variantId, url, destPath, expectedSizeBytes, expectedSha256, onProgress } = options;

    const dir = path.dirname(destPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const tempPath = `${destPath}.downloading`;
    let startByte = 0;
    if (fs.existsSync(tempPath)) {
      startByte = fs.statSync(tempPath).size;
    }

    const remainingRequired = Math.max(0, expectedSizeBytes - startByte);
    this.verifyDiskSpace(dir, remainingRequired);

    const abortController = new AbortController();
    this.activeTasks.set(id, { abortController, action: 'none' });

    const filename = path.basename(destPath);
    let downloadedBytes = startByte;
    let totalBytes = expectedSizeBytes;
    const startedAt = Date.now();
    let lastSampleTime = startedAt;
    let lastSampleBytes = downloadedBytes;
    let lastNotifyTime = 0;
    let bytesPerSecond = 0;

    const notifyProgress = (status: DownloadProgress['status'], error?: string, force = false) => {
      const now = Date.now();
      if (!force && status === 'downloading' && now - lastNotifyTime < 200) return;
      lastNotifyTime = now;

      const timeDelta = (now - lastSampleTime) / 1000;
      if (timeDelta >= 0.5) {
        bytesPerSecond = (downloadedBytes - lastSampleBytes) / timeDelta;
        lastSampleTime = now;
        lastSampleBytes = downloadedBytes;
      }

      const remainingBytes = Math.max(0, totalBytes - downloadedBytes);
      const estimatedSecondsRemaining =
        bytesPerSecond > 0 ? Math.round(remainingBytes / bytesPerSecond) : undefined;

      onProgress?.({
        id,
        modelId,
        variantId,
        filename,
        status,
        downloadedBytes,
        totalBytes,
        bytesPerSecond,
        estimatedSecondsRemaining,
        error,
        startedAt,
        updatedAt: now,
      });
    };

    notifyProgress('downloading', undefined, true);

    try {
      const headers: Record<string, string> = { 'User-Agent': 'GeckoQLDesktop/1.0' };
      if (startByte > 0) headers['Range'] = `bytes=${startByte}-`;

      const response = await fetch(url, { headers, signal: abortController.signal });
      if (!response.ok && response.status !== 206) {
        throw new GeckoqlError(`HTTP download failed (${response.status}): ${response.statusText}`, 'DOWNLOAD_FAILED');
      }

      if (response.status === 200 && startByte > 0) {
        // Server did not honor Range; restart cleanly
        startByte = 0;
        downloadedBytes = 0;
      }

      const contentLenHeader = response.headers.get('content-length');
      if (contentLenHeader) {
        const len = parseInt(contentLenHeader, 10);
        if (!Number.isNaN(len)) {
          totalBytes = response.status === 206 ? startByte + len : len;
        }
      }

      if (!response.body) {
        throw new GeckoqlError('Download response body is empty', 'DOWNLOAD_EMPTY');
      }

      const writeStream = fs.createWriteStream(tempPath, { flags: startByte > 0 ? 'a' : 'w' });
      const reader = response.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          writeStream.write(Buffer.from(value));
          downloadedBytes += value.length;
          notifyProgress('downloading');
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });

      if (expectedSha256) {
        notifyProgress('verifying', undefined, true);
        const actualHash = await this.computeSha256(tempPath);
        if (actualHash.toLowerCase() !== expectedSha256.toLowerCase()) {
          fs.unlinkSync(tempPath);
          throw new GeckoqlError(`Checksum mismatch: expected ${expectedSha256}, got ${actualHash}`, 'CHECKSUM_MISMATCH');
        }
      }

      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      fs.renameSync(tempPath, destPath);

      notifyProgress('completed', undefined, true);
      this.activeTasks.delete(id);
      return destPath;
    } catch (err: any) {
      const task = this.activeTasks.get(id);
      const action = task?.action || 'none';
      this.activeTasks.delete(id);

      if (abortController.signal.aborted) {
        if (action === 'pause') {
          notifyProgress('paused', undefined, true);
          throw new GeckoqlError('Download paused by user', 'DOWNLOAD_PAUSED');
        }
        if (fs.existsSync(tempPath)) {
          try {
            fs.unlinkSync(tempPath);
          } catch {}
        }
        notifyProgress('cancelled', undefined, true);
        throw new GeckoqlError('Download cancelled by user', 'DOWNLOAD_CANCELLED');
      }

      notifyProgress('failed', err?.message || 'Download failed', true);
      throw err;
    }
  }

  public pause(id: string): boolean {
    const task = this.activeTasks.get(id);
    if (!task) return false;
    task.action = 'pause';
    task.abortController.abort();
    return true;
  }

  public cancel(id: string): boolean {
    const task = this.activeTasks.get(id);
    if (!task) return false;
    task.action = 'cancel';
    task.abortController.abort();
    return true;
  }

  private verifyDiskSpace(dir: string, requiredBytes: number): void {
    if (requiredBytes <= 0) return;
    try {
      if (fs.statfsSync) {
        const stat = fs.statfsSync(dir);
        const freeBytes = stat.bavail * stat.bsize;
        const safetyMargin = 250 * 1024 * 1024;
        if (freeBytes < requiredBytes + safetyMargin) {
          const reqGB = (requiredBytes / 1024 ** 3).toFixed(2);
          const availGB = (freeBytes / 1024 ** 3).toFixed(2);
          throw new InsufficientResourcesError(
            `Not enough disk space. Required: ${reqGB} GB, Available: ${availGB} GB.`
          );
        }
      }
    } catch (err) {
      if (err instanceof InsufficientResourcesError) throw err;
    }
  }

  private computeSha256(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(filePath);
      stream.on('data', (data) => hash.update(data));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
  }
}
