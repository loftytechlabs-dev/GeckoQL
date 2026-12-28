import { spawn, ChildProcess, execSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import net from 'node:net';
import {
  GeckoqlError,
  type ChatCompletionRequest,
  type ChatCompletionResponse,
  type RuntimeConfig,
  type RuntimeHealth,
  type RuntimeInstance,
  type ServerState,
} from '@geckoql/shared';
import { LlamaBinaryManager } from './binary.js';

export class LlamaRuntime extends EventEmitter {
  public readonly id = 'llama.cpp';
  private childProcess?: ChildProcess;
  private binaryPath?: string;
  private currentConfig?: RuntimeConfig;
  private currentInstance?: RuntimeInstance;
  private state: ServerState = 'STOPPED';
  private startTime?: number;
  private static helpTextCache = new Map<string, string>();

  constructor(private runtimeDir: string) {
    super();
  }

  public getState(): ServerState {
    return this.state;
  }

  public getCurrentInstance(): RuntimeInstance | undefined {
    if (!this.currentInstance) return undefined;
    const rss = this.measureProcessRssBytes(this.currentInstance.pid);
    return {
      ...this.currentInstance,
      memoryRssBytes: rss ?? this.currentInstance.memoryRssBytes,
    };
  }

  private setState(state: ServerState, instance?: RuntimeInstance): void {
    this.state = state;
    this.currentInstance = instance ? { ...instance, state } : undefined;
    this.emit('state-changed', { state, instance: this.getCurrentInstance() });
  }

  public async isInstalled(): Promise<boolean> {
    const found = await new LlamaBinaryManager(this.runtimeDir).findBinary();
    return Boolean(found);
  }

  public async getBinaryPath(): Promise<string | null> {
    return new LlamaBinaryManager(this.runtimeDir).findBinary();
  }

  public async install(): Promise<{ success: boolean; path?: string; error?: string }> {
    return new LlamaBinaryManager(this.runtimeDir).install();
  }

  private getHelpText(binaryPath: string): string {
    if (LlamaRuntime.helpTextCache.has(binaryPath)) {
      return LlamaRuntime.helpTextCache.get(binaryPath)!;
    }
    try {
      const output = execSync(`"${binaryPath}" -h`, {
        timeout: 2000,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      LlamaRuntime.helpTextCache.set(binaryPath, output);
      return output;
    } catch (e: any) {
      const combined = `${e.stdout || ''}${e.stderr || ''}`;
      LlamaRuntime.helpTextCache.set(binaryPath, combined);
      return combined;
    }
  }

  private isPortAvailable(port: number, host = '127.0.0.1'): Promise<boolean> {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.unref();
      server.on('error', () => resolve(false));
      server.listen({ port, host, exclusive: true }, () => {
        server.close(() => resolve(true));
      });
    });
  }

  private async findAvailablePort(preferredPort: number): Promise<number> {
    if (await this.isPortAvailable(preferredPort)) return preferredPort;
    for (let p = preferredPort + 1; p <= preferredPort + 50; p++) {
      if (await this.isPortAvailable(p)) return p;
    }
    return preferredPort;
  }

  private measureProcessRssBytes(pid?: number): number | undefined {
    if (!pid) return undefined;
    try {
      if (process.platform === 'darwin' || process.platform === 'linux') {
        const out = execSync(`ps -p ${pid} -o rss=`, { encoding: 'utf-8', timeout: 800 }).trim();
        const kb = parseInt(out, 10);
        if (!Number.isNaN(kb) && kb > 0) return kb * 1024;
      }
    } catch {}
    return undefined;
  }

  public async start(config: RuntimeConfig): Promise<RuntimeInstance> {
    if (!this.binaryPath) {
      const found = await new LlamaBinaryManager(this.runtimeDir).findBinary();
      if (!found) {
        throw new GeckoqlError('llama-server binary is not installed or could not be found.', 'RUNTIME_NOT_FOUND');
      }
      this.binaryPath = found;
    }

    if (this.childProcess) {
      await this.stop();
    }

    const port = await this.findAvailablePort(config.port);
    const effectiveConfig = { ...config, port };
    this.currentConfig = effectiveConfig;

    const contextLength = effectiveConfig.lowMemoryMode
      ? Math.min(effectiveConfig.contextSize || 2048, 2048)
      : effectiveConfig.contextSize || 4096;

    const args = [
      '-m',
      path.resolve(effectiveConfig.modelPath),
      '-c',
      String(contextLength),
      '-ngl',
      String(effectiveConfig.gpuLayers),
      '-t',
      String(effectiveConfig.threads),
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--metrics',
    ];

    const helpText = this.getHelpText(this.binaryPath);
    const supportsFa = helpText ? helpText.includes('-fa') || helpText.includes('--flash-attn') : true;
    const faTakesValue = helpText
      ? /-fa[^\n]*\[on\|off\|auto\]/i.test(helpText) || /--flash-attn[^\n]*\[on\|off\|auto\]/i.test(helpText)
      : true;

    if (supportsFa && effectiveConfig.flashAttention !== false) {
      if (faTakesValue) args.push('-fa', 'on');
      else args.push('-fa');
    }

    this.setState('STARTING');

    return new Promise<RuntimeInstance>((resolve, reject) => {
      let started = false;
      const recentStderr: string[] = [];

      const timeoutTimer = setTimeout(() => {
        if (!started) {
          void this.stop();
          const detail = recentStderr.slice(-5).join(' ');
          this.setState('ERROR');
          reject(new GeckoqlError(`llama-server startup timed out after 30s. ${detail}`, 'RUNTIME_TIMEOUT'));
        }
      }, 30000);

      const binDir = path.dirname(this.binaryPath!);
      const child = spawn(this.binaryPath!, args, {
        cwd: binDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PATH: `${binDir}${path.delimiter}${process.env.PATH || ''}`,
          GGML_METAL_PATH_RESOURCES: this.binaryPath!.replace(/llama-server$/, ''),
        },
      });

      this.childProcess = child;
      this.startTime = Date.now();

      const instance: RuntimeInstance = {
        id: effectiveConfig.instanceId,
        runtimeId: this.id,
        pid: child.pid,
        port,
        state: 'STARTING',
        modelPath: effectiveConfig.modelPath,
        modelName: effectiveConfig.modelName,
        gpuLayersOffloaded: effectiveConfig.gpuLayers,
        loadedAt: Date.now(),
        contextLength,
      };

      const markReady = () => {
        if (started) return;
        started = true;
        clearTimeout(timeoutTimer);
        instance.state = 'RUNNING';
        instance.memoryRssBytes = this.measureProcessRssBytes(child.pid);
        this.setState('RUNNING', instance);
        resolve(this.getCurrentInstance()!);
      };

      const checkReadyOutput = (text: string) => {
        // Wait for /health to return 200 { status: 'ok' } before resolving start(),
        // because llama-server logs "HTTP server is listening" before model weights finish loading.
        if (text.includes('model loaded') && this.currentConfig) {
          void this.pollHealthUntilReady(port, 30).then((ok) => {
            if (ok) markReady();
          });
        }
      };

      child.stdout?.on('data', (data: Buffer) => {
        const text = data.toString('utf-8').trim();
        if (text) this.emit('log', 'DEBUG', `[llama-server] ${text}`);
        checkReadyOutput(text);
      });

      child.stderr?.on('data', (data: Buffer) => {
        const text = data.toString('utf-8').trim();
        if (text) {
          recentStderr.push(text);
          if (recentStderr.length > 20) recentStderr.shift();
          this.emit('log', 'INFO', `[llama-server] ${text}`);
        }
        checkReadyOutput(text);
      });

      child.on('error', (err) => {
        clearTimeout(timeoutTimer);
        this.setState('ERROR');
        if (!started) {
          started = true;
          reject(err);
        }
      });

      child.on('exit', (code) => {
        clearTimeout(timeoutTimer);
        this.childProcess = undefined;
        if (!started) {
          started = true;
          this.setState('ERROR');
          reject(
            new GeckoqlError(
              `llama-server exited with code ${code}: ${recentStderr.slice(-4).join(' ')}`,
              'RUNTIME_START_FAILED'
            )
          );
        } else if (this.state !== 'STOPPING') {
          this.setState('STOPPED');
        }
      });

      void this.pollHealthUntilReady(port, 150).then((ok) => {
        if (ok) markReady();
      });
    });
  }

  private async pollHealthUntilReady(port: number, maxAttempts: number): Promise<boolean> {
    for (let i = 0; i < maxAttempts; i++) {
      if (!this.childProcess) return false;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(500) });
        if (res.ok) {
          const data = (await res.json()) as any;
          if (data.status === 'ok') return true;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  }

  public async stop(): Promise<void> {
    if (!this.childProcess) {
      this.setState('STOPPED');
      return;
    }

    const pid = this.childProcess.pid;
    this.setState('STOPPING');

    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (resolved) return;
        resolved = true;
        this.childProcess = undefined;
        this.currentConfig = undefined;
        this.setState('STOPPED');
        resolve();
      };

      this.childProcess?.once('exit', done);

      try {
        if (pid) {
          if (process.platform === 'win32') {
            execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore', timeout: 3000 });
          } else {
            process.kill(pid, 'SIGTERM');
          }
        }
      } catch {}

      setTimeout(() => {
        try {
          if (this.childProcess && pid && process.platform !== 'win32') {
            process.kill(pid, 'SIGKILL');
          }
        } catch {}
        done();
      }, 2000);
    });
  }

  public async health(): Promise<RuntimeHealth> {
    if (this.state !== 'RUNNING' || !this.currentConfig) {
      return { isHealthy: false, state: this.state, modelLoaded: false };
    }
    try {
      const res = await fetch(`http://127.0.0.1:${this.currentConfig.port}/health`, {
        signal: AbortSignal.timeout(1500),
      });
      const data = (await res.json()) as any;
      return {
        isHealthy: data.status === 'ok',
        state: this.state,
        modelLoaded: Boolean(this.currentConfig.modelName),
        rssBytes: this.measureProcessRssBytes(this.currentInstance?.pid),
        uptimeSeconds: this.startTime ? Math.floor((Date.now() - this.startTime) / 1000) : 0,
      };
    } catch (err: any) {
      return {
        isHealthy: false,
        state: 'DEGRADED',
        modelLoaded: false,
        error: err?.message,
      };
    }
  }

  public async *chatStream(
    request: ChatCompletionRequest,
    signal?: AbortSignal
  ): AsyncIterable<ChatCompletionResponse> {
    if (!this.currentConfig || this.state !== 'RUNNING') {
      throw new GeckoqlError('Local llama.cpp server is not running.', 'RUNTIME_NOT_READY');
    }

    const res = await fetch(`http://127.0.0.1:${this.currentConfig.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, stream: true }),
      signal,
    });

    if (!res.ok || !res.body) {
      const errText = await res.text().catch(() => 'Unknown llama-server error');
      throw new GeckoqlError(`llama-server error (${res.status}): ${errText}`, 'UPSTREAM_ERROR');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const onAbort = () => {
      try {
        void reader.cancel();
      } catch {}
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      while (true) {
        if (signal?.aborted) break;
        const { done, value } = await reader.read();
        if (done || signal?.aborted) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;
          if (trimmed === 'data: [DONE]') return;
          if (trimmed.startsWith('data: ')) {
            try {
              yield JSON.parse(trimmed.slice(6)) as ChatCompletionResponse;
            } catch {}
          }
        }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      try {
        reader.releaseLock();
      } catch {}
    }
  }
}
