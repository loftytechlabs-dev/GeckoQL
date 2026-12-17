import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { GeckoqlError } from '@geckoql/shared';

export class LlamaBinaryManager {
  constructor(private runtimeDir: string) {
    if (!fs.existsSync(this.runtimeDir)) {
      fs.mkdirSync(this.runtimeDir, { recursive: true });
    }
  }

  public getCustomBinaryPath(): string {
    const ext = process.platform === 'win32' ? '.exe' : '';
    return path.join(this.runtimeDir, 'llama', 'build', 'bin', `llama-server${ext}`);
  }

  public async findBinary(): Promise<string | null> {
    const customPath = this.getCustomBinaryPath();
    if (fs.existsSync(customPath)) return customPath;

    const ext = process.platform === 'win32' ? '.exe' : '';
    const candidates = [
      path.join(this.runtimeDir, 'llama', `llama-server${ext}`),
      '/opt/homebrew/bin/llama-server',
      '/usr/local/bin/llama-server',
      '/usr/bin/llama-server',
      path.join(os.homedir(), '.local', 'bin', 'llama-server'),
      ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, `llama-server${ext}`)),
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  public async install(): Promise<{ success: boolean; path?: string; error?: string }> {
    const destDir = path.join(this.runtimeDir, 'llama');
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    const platform = process.platform;
    const arch = process.arch;

    try {
      let assetName = '';
      if (platform === 'darwin') {
        assetName = arch === 'arm64' ? 'llama-b4800-bin-macos-arm64.zip' : arch === 'x64' ? 'llama-b4800-bin-macos-x64.zip' : '';
      } else if (platform === 'linux') {
        assetName = arch === 'arm64' ? 'llama-b4800-bin-ubuntu-arm64.zip' : arch === 'x64' ? 'llama-b4800-bin-ubuntu-x64.zip' : '';
      } else if (platform === 'win32') {
        assetName = arch === 'arm64' ? 'llama-b4800-bin-win-llvm-arm64.zip' : arch === 'x64' ? 'llama-b4800-bin-win-noavx-x64.zip' : '';
      }
      if (!assetName) {
        throw new GeckoqlError(`Unsupported platform: ${platform} ${arch}`);
      }

      const releaseUrl = `https://github.com/ggerganov/llama.cpp/releases/download/b4800/${assetName}`;
      const zipPath = path.join(destDir, 'llama-release.zip');

      const res = await fetch(releaseUrl);
      if (!res.ok) throw new GeckoqlError(`Failed to download llama.cpp release: ${res.statusText}`);

      const buffer = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(zipPath, buffer);

      if (platform === 'win32') {
        const literalZip = zipPath.replace(/'/g, "''");
        const literalDest = destDir.replace(/'/g, "''");
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${literalZip}' -DestinationPath '${literalDest}' -Force`], { timeout: 120000 });
      } else {
        execFileSync('unzip', ['-o', zipPath, '-d', destDir], { timeout: 120000 });
        const serverBin = this.getCustomBinaryPath();
        if (fs.existsSync(serverBin)) fs.chmodSync(serverBin, 0o755);
      }

      try {
        fs.unlinkSync(zipPath);
      } catch {}

      const found = await this.findBinary();
      return found
        ? { success: true, path: found }
        : { success: false, error: 'Installed files did not contain llama-server executable.' };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to install llama.cpp runtime.' };
    }
  }
}
