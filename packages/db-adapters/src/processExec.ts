import * as cp from 'node:child_process';
import * as path from 'node:path';

const POSIX_EXTRA_PATHS = [
  '/usr/local/bin',
  '/opt/homebrew/bin',
  '/opt/homebrew/sbin',
  '/usr/local/sbin',
  '/usr/bin',
  '/bin',
  '/usr/sbin',
  '/sbin',
];

export function buildEnrichedPath(
  basePath: string = process.env.PATH || process.env.Path || '',
  platform: NodeJS.Platform = process.platform
): string {
  if (platform === 'win32') {
    return basePath;
  }
  const existing = basePath.split(':').filter(Boolean);
  const merged = [...POSIX_EXTRA_PATHS, ...existing];
  return Array.from(new Set(merged)).join(path.posix.delimiter);
}

export function withEnrichedPath(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sourceEnv = env || process.env;
  const basePath = sourceEnv.PATH ?? sourceEnv.Path ?? '';
  const enriched = buildEnrichedPath(basePath);
  if (process.platform === 'win32') {
    return {
      ...sourceEnv,
      PATH: enriched,
    };
  }
  return {
    ...sourceEnv,
    PATH: enriched,
  };
}

export function execFilePromise(
  bin: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
  stdinText?: string,
  timeoutMs = 15000,
  signal?: AbortSignal
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ stdout: '', stderr: 'Query cancelled.', exitCode: 1 });
      return;
    }

    const child = cp.spawn(bin, args, {
      env: withEnrichedPath(env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (result: { stdout: string; stderr: string; exitCode: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {}
      finish({ stdout, stderr: 'Query cancelled.', exitCode: 1 });
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {}
      finish({ stdout, stderr: stderr || `Query timed out after ${timeoutMs}ms.`, exitCode: 1 });
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
    });
    child.on('error', (err) => {
      finish({ stdout: '', stderr: err.message, exitCode: 1 });
    });
    child.on('close', (code) => {
      finish({
        stdout,
        stderr: signal?.aborted ? 'Query cancelled.' : stderr,
        exitCode: signal?.aborted ? 1 : code ?? 0,
      });
    });

    if (stdinText !== undefined) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  });
}

export async function commandExists(cmd: string): Promise<boolean> {
  const tool = process.platform === 'win32' ? 'where' : 'which';
  const res = await execFilePromise(tool, [cmd], undefined, undefined, 2000);
  return res.exitCode === 0 && res.stdout.trim().length > 0;
}
