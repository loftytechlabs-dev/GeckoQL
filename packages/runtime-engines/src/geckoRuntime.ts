import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GECKO_PORT,
  GeckoqlError,
  getGeckoqlRuntimesDir,
  type RuntimeInstance,
  type ServerState,
} from '@geckoql/shared';

export interface GeckoStartConfig {
  instanceId: string;
  modelId: string;
  modelName: string;
  modelPath: string;
  port?: number;
  device?: string;
}

export class GeckoRuntime {
  private child?: ChildProcess;
  private instance?: RuntimeInstance;
  private state: ServerState = 'STOPPED';

  public findBinary(): string | null {
    const name = process.platform === 'win32' ? 'gecko.exe' : 'gecko';
    const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    const pathCandidates = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, name));
    const candidates = [
      process.env.GECKO_BINARY_PATH,
      path.join(getGeckoqlRuntimesDir(), 'gecko', name),
      resourcesPath ? path.join(resourcesPath, 'gecko', name) : undefined,
      path.resolve(process.cwd(), 'gecko.cpp/build', name),
      path.resolve(process.cwd(), '../gecko.cpp/build', name),
      path.resolve(process.cwd(), '../../gecko.cpp/build', name),
      ...pathCandidates,
    ].filter((c): c is string => Boolean(c));

    for (const c of candidates) {
      if (fs.existsSync(c)) return c;
    }
    return null;
  }

  public isInstalled(): boolean {
    return Boolean(this.findBinary());
  }

  public getCurrentInstance(): RuntimeInstance | undefined {
    return this.instance ? { ...this.instance } : undefined;
  }

  public async start(cfg: GeckoStartConfig): Promise<RuntimeInstance> {
    await this.stop();
    const bin = this.findBinary();
    if (!bin) {
      throw new GeckoqlError(
        'gecko.cpp native binary was not found. Set GECKO_BINARY_PATH or place the gecko executable in the GeckoQL runtimes/gecko directory.',
        'RUNTIME_BINARY_MISSING',
        404
      );
    }
    if (!fs.existsSync(cfg.modelPath)) {
      throw new GeckoqlError(`Model file not found: ${cfg.modelPath}`, 'MODEL_NOT_FOUND', 404);
    }

    const port = cfg.port || DEFAULT_GECKO_PORT;
    const args = ['serve', cfg.modelPath, '--host', '127.0.0.1', '--port', String(port), '--device', cfg.device || 'auto'];

    this.state = 'STARTING';
    this.instance = {
      id: cfg.instanceId,
      runtimeId: 'gecko',
      port,
      state: 'STARTING',
      modelPath: cfg.modelPath,
      modelName: cfg.modelName,
      gpuLayersOffloaded: 0,
      loadedAt: Date.now(),
      contextLength: 4096,
    };

    let stderrLog = '';
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = proc;
    proc.stderr?.on('data', (d) => {
      stderrLog += String(d);
    });

    const exitedEarly = new Promise<never>((_, reject) => {
      proc.once('exit', (code) => {
        if (this.state === 'STARTING') {
          this.state = 'ERROR';
          reject(new GeckoqlError(`Gecko exited during model load (code ${code}): ${stderrLog.trim()}`, 'GECKO_START_FAILED', 500));
        }
      });
    });

    const ready = (async () => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) });
          if (res.ok) {
            const json = (await res.json()) as any;
            if (json.modelLoaded) {
              this.state = 'RUNNING';
              this.instance = {
                ...this.instance!,
                pid: proc.pid,
                state: 'RUNNING',
              };
              return this.instance;
            }
          }
        } catch {
          // Server still starting
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new GeckoqlError('Timed out waiting for Gecko server health check.', 'GECKO_TIMEOUT', 504);
    })();

    try {
      return await Promise.race([ready, exitedEarly]);
    } catch (err) {
      await this.stop();
      throw err;
    }
  }

  public async stop(): Promise<void> {
    if (this.child && !this.child.killed) {
      this.child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 150));
      if (!this.child.killed) this.child.kill('SIGKILL');
    }
    this.child = undefined;
    this.instance = undefined;
    this.state = 'STOPPED';
  }
}
