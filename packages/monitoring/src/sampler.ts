import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import type { StructuredLog, SystemMetricSample, SystemPlatform } from '@geckoql/shared';
import { HardwareScanner } from '@geckoql/hardware';
import type { InferenceService } from '@geckoql/inference';
import { redactRecord, redactSensitiveText } from '@geckoql/security';

export class SystemMonitor extends EventEmitter {
  private timer?: NodeJS.Timeout;
  private prevCpuTimes: Array<{ idle: number; total: number }> = [];
  private lastSample?: SystemMetricSample;
  private isSampling = false;
  private nvidiaSmiAvailable: boolean | null = null;
  private logs: StructuredLog[] = [];
  private activeConnectionCountProvider?: () => number;
  private runningQueryCountProvider?: () => number;

  constructor(private inferenceService?: InferenceService, private intervalMs = 1500) {
    super();
  }

  public setDatabaseMetricsProviders(
    activeConnections: () => number,
    runningQueries: () => number
  ): void {
    this.activeConnectionCountProvider = activeConnections;
    this.runningQueryCountProvider = runningQueries;
  }

  public log(
    level: StructuredLog['level'],
    source: string,
    message: string,
    metadata?: Record<string, unknown>
  ): void {
    const entry: StructuredLog = {
      id: `log_${crypto.randomBytes(6).toString('hex')}`,
      timestamp: Date.now(),
      level,
      source,
      message: redactSensitiveText(message),
      metadata: redactRecord(metadata),
    };
    this.logs.unshift(entry);
    if (this.logs.length > 400) this.logs.pop();
    this.emit('log', entry);
  }

  public getLogs(limit = 150): StructuredLog[] {
    return this.logs.slice(0, limit);
  }

  public clearLogs(): void {
    this.logs = [];
  }

  public start(): void {
    if (this.timer) return;
    this.prevCpuTimes = this.getCpuTimes();
    void this.sample();
    this.timer = setInterval(() => {
      void this.sample();
    }, this.intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  public getCurrentSample(): SystemMetricSample {
    return this.lastSample || this.createInstantSample();
  }

  public async sample(): Promise<SystemMetricSample> {
    if (this.isSampling) return this.getCurrentSample();
    this.isSampling = true;
    try {
      const platform = process.platform as SystemPlatform;
      const mem = HardwareScanner.detectMemory(platform);
      const cpuPercent = this.calculateCpuPercent();
      const gpuStats = this.readGpuTelemetry(platform);
      const inf = this.inferenceService?.getMetrics() || {
        activeRequests: 0,
        averageTokensPerSec: 0,
        averageLatencyMs: 0,
      };

      const sample: SystemMetricSample = {
        timestamp: Date.now(),
        cpuPercent: Math.min(100, Math.max(0, parseFloat(cpuPercent.toFixed(1)))),
        memoryUsedBytes: mem.usedBytes,
        memoryTotalBytes: mem.totalBytes,
        gpuUtilizationPercent: gpuStats.utilizationPercent,
        gpuMemoryUsedBytes: gpuStats.memoryUsedBytes,
        activeRequests: inf.activeRequests,
        tokensPerSecond: inf.averageTokensPerSec,
        latencyMs: inf.averageLatencyMs,
        activeConnections: this.activeConnectionCountProvider?.() ?? 0,
        runningQueries: this.runningQueryCountProvider?.() ?? 0,
      };

      this.lastSample = sample;
      this.emit('sample', sample);
      return sample;
    } finally {
      this.isSampling = false;
    }
  }

  private readGpuTelemetry(platform: SystemPlatform): {
    utilizationPercent: number | null;
    memoryUsedBytes: number | null;
  } {
    if ((platform === 'linux' || platform === 'win32') && this.nvidiaSmiAvailable !== false) {
      try {
        const out = execSync(
          'nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader,nounits',
          { encoding: 'utf-8', timeout: 800, stdio: ['ignore', 'pipe', 'ignore'] }
        ).trim();
        this.nvidiaSmiAvailable = true;
        const firstLine = out.split('\n')[0];
        if (firstLine) {
          const [utilStr, memMbStr] = firstLine.split(',').map((s) => s.trim());
          const util = parseFloat(utilStr);
          const memMb = parseFloat(memMbStr);
          return {
            utilizationPercent: Number.isFinite(util) ? util : null,
            memoryUsedBytes: Number.isFinite(memMb) ? memMb * 1024 * 1024 : null,
          };
        }
      } catch {
        this.nvidiaSmiAvailable = false;
      }
    }
    // Honest null when GPU utilization telemetry is unavailable (e.g. macOS user-space without sudo powermetrics)
    return { utilizationPercent: null, memoryUsedBytes: null };
  }

  private createInstantSample(): SystemMetricSample {
    const mem = HardwareScanner.detectMemory(process.platform as SystemPlatform);
    return {
      timestamp: Date.now(),
      cpuPercent: 0,
      memoryUsedBytes: mem.usedBytes,
      memoryTotalBytes: mem.totalBytes,
      gpuUtilizationPercent: null,
      gpuMemoryUsedBytes: null,
      activeRequests: 0,
      tokensPerSecond: 0,
      latencyMs: 0,
      activeConnections: 0,
      runningQueries: 0,
    };
  }

  private getCpuTimes(): Array<{ idle: number; total: number }> {
    return os.cpus().map((cpu) => ({
      idle: cpu.times.idle,
      total: Object.values(cpu.times).reduce((a, b) => a + b, 0),
    }));
  }

  private calculateCpuPercent(): number {
    const current = this.getCpuTimes();
    if (this.prevCpuTimes.length === 0 || this.prevCpuTimes.length !== current.length) {
      this.prevCpuTimes = current;
      return 0;
    }

    let totalDiff = 0;
    let idleDiff = 0;
    for (let i = 0; i < current.length; i++) {
      totalDiff += current[i].total - this.prevCpuTimes[i].total;
      idleDiff += current[i].idle - this.prevCpuTimes[i].idle;
    }
    this.prevCpuTimes = current;
    if (totalDiff <= 0) return 0;
    return ((totalDiff - idleDiff) / totalDiff) * 100;
  }
}
