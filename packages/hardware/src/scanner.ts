import os from 'node:os';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import type {
  Architecture,
  CPUInfo,
  DiskInfo,
  GPUBackend,
  GPUInfo,
  HardwareProfile,
  MemoryInfo,
  SystemPlatform,
} from '@geckoql/shared';

export class HardwareScanner {
  public static async scan(): Promise<HardwareProfile> {
    const platform = process.platform as SystemPlatform;
    const arch = process.arch as Architecture;

    const cpu = this.detectCPU(platform, arch);
    const memory = this.detectMemory(platform);
    const gpus = this.detectGPUs(platform);
    const disks = this.detectDisks(platform);
    const primaryGPU = gpus.length > 0 ? gpus.find((g) => !g.isIntegrated) || gpus[0] : undefined;

    return {
      platform,
      osRelease: os.release(),
      hostname: os.hostname(),
      cpu,
      memory,
      gpus,
      primaryGPU,
      disks,
      detectedAt: Date.now(),
    };
  }

  public static detectCPU(platform: SystemPlatform, arch: Architecture): CPUInfo {
    const cpus = os.cpus();
    let model = cpus.length > 0 ? cpus[0].model.trim() : 'Unknown CPU';
    const baseFrequencyHz = cpus.length > 0 ? cpus[0].speed * 1_000_000 : undefined;
    const logicalThreads = cpus.length || 1;
    let physicalCores = logicalThreads;

    if (platform === 'darwin') {
      try {
        const brand = execSync('sysctl -n machdep.cpu.brand_string', { encoding: 'utf-8', timeout: 2000 }).trim();
        if (brand) model = brand;
        const cores = parseInt(execSync('sysctl -n hw.physicalcpu', { encoding: 'utf-8', timeout: 2000 }).trim(), 10);
        if (!Number.isNaN(cores)) physicalCores = cores;
      } catch {
        physicalCores = Math.max(1, Math.floor(logicalThreads / 2));
      }
    } else if (platform === 'linux') {
      try {
        const cpuinfo = fs.readFileSync('/proc/cpuinfo', 'utf-8');
        const modelMatch = cpuinfo.match(/model name\s+:\s+(.+)/i);
        if (modelMatch) model = modelMatch[1].trim();
        const coreMatches = cpuinfo.match(/cpu cores\s+:\s+(\d+)/i);
        if (coreMatches) physicalCores = parseInt(coreMatches[1], 10);
      } catch {
        physicalCores = Math.max(1, Math.floor(logicalThreads / 2));
      }
    } else if (platform === 'win32') {
      try {
        const psOut = execSync(
          'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Processor | Select-Object -First 1 NumberOfCores,Name | ConvertTo-Json -Compress"',
          { encoding: 'utf-8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }
        ).trim();
        if (psOut) {
          const info = JSON.parse(psOut) as { NumberOfCores?: number; Name?: string };
          if (info.Name) model = info.Name.trim();
          if (typeof info.NumberOfCores === 'number' && info.NumberOfCores > 0) {
            physicalCores = info.NumberOfCores;
          }
        }
      } catch {
        physicalCores = Math.max(1, Math.floor(logicalThreads / 2));
      }
    }

    return { model, architecture: arch, physicalCores, logicalThreads, baseFrequencyHz };
  }

  public static detectMemory(platform: SystemPlatform): MemoryInfo {
    const totalBytes = os.totalmem();
    let availableBytes = os.freemem();

    if (platform === 'darwin') {
      try {
        const vmStat = execSync('vm_stat', { encoding: 'utf-8', timeout: 2000 });
        const pageSizeMatch = vmStat.match(/page size of (\d+) bytes/);
        const pageSize = pageSizeMatch ? parseInt(pageSizeMatch[1], 10) : 4096;
        const activePages = parseInt(vmStat.match(/Pages active:\s+(\d+)/)?.[1] || '0', 10);
        const wiredPages = parseInt(vmStat.match(/Pages wired down:\s+(\d+)/)?.[1] || '0', 10);
        const compressorPages = parseInt(vmStat.match(/Pages occupied by compressor:\s+(\d+)/)?.[1] || '0', 10);

        const usedBytes = Math.min(totalBytes, Math.max(0, (activePages + wiredPages + compressorPages) * pageSize));
        const avail = Math.min(totalBytes, Math.max(0, totalBytes - usedBytes));
        return { totalBytes, availableBytes: avail, usedBytes };
      } catch {
        availableBytes = os.freemem();
      }
    } else if (platform === 'linux') {
      try {
        const meminfo = fs.readFileSync('/proc/meminfo', 'utf-8');
        const memAvail = meminfo.match(/MemAvailable:\s+(\d+)\s+kB/i);
        if (memAvail) availableBytes = parseInt(memAvail[1], 10) * 1024;
      } catch {
        availableBytes = os.freemem();
      }
    }

    availableBytes = Math.min(totalBytes, Math.max(0, availableBytes));
    return { totalBytes, availableBytes, usedBytes: totalBytes - availableBytes };
  }

  public static detectGPUs(platform: SystemPlatform): GPUInfo[] {
    const gpus: GPUInfo[] = [];

    if (platform === 'darwin') {
      try {
        const output = execSync('system_profiler SPDisplaysDataType', { encoding: 'utf-8', timeout: 4000 });
        for (const block of output.split('\n\n')) {
          const chipsetMatch = block.match(/Chipset Model:\s*(.+)/i);
          if (!chipsetMatch) continue;
          const model = chipsetMatch[1].trim();
          const vendorMatch = block.match(/Vendor:\s*(.+)/i);
          let vendor = vendorMatch ? vendorMatch[1].trim() : 'Unknown';
          if (model.includes('Intel')) vendor = 'Intel';
          else if (model.includes('AMD') || model.includes('Radeon')) vendor = 'AMD';
          else if (model.includes('Apple')) vendor = 'Apple';
          else if (model.includes('NVIDIA')) vendor = 'NVIDIA';

          let vramBytes: number | undefined;
          const vramMatch = block.match(/VRAM\s*(?:\([^)]+\))?:\s*(\d+)\s*(MB|GB)/i);
          if (vramMatch) {
            const val = parseInt(vramMatch[1], 10);
            vramBytes = vramMatch[2].toUpperCase() === 'GB' ? val * 1024 ** 3 : val * 1024 ** 2;
          } else if (vendor === 'Apple') {
            vramBytes = os.totalmem();
          }

          // "Built-In" describes the display on MacBooks, not the GPU's memory architecture.
          const isIntegrated = vendor === 'Apple' || vendor === 'Intel' || /\b(integrated|apu)\b/i.test(model);
          gpus.push({ vendor, model, vramBytes, backend: 'metal', isIntegrated });
        }
      } catch {
        if (os.cpus()[0]?.model.includes('Apple')) {
          gpus.push({
            vendor: 'Apple',
            model: os.cpus()[0].model,
            vramBytes: os.totalmem(),
            backend: 'metal',
            isIntegrated: true,
          });
        }
      }
    } else if (platform === 'linux' || platform === 'win32') {
      try {
        const smi = execSync('nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits', {
          encoding: 'utf-8',
          timeout: 3000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        for (const line of smi.trim().split('\n').filter(Boolean)) {
          const [name, memMb, driver] = line.split(',').map((s) => s.trim());
          const totalMb = parseInt(memMb, 10);
          gpus.push({
            vendor: 'NVIDIA',
            model: name,
            vramBytes: !Number.isNaN(totalMb) ? totalMb * 1024 ** 2 : undefined,
            driverVersion: driver,
            backend: 'cuda',
            isIntegrated: false,
          });
        }
      } catch {}

      if (gpus.length === 0 && platform === 'win32') {
        try {
          const psGpu = execSync(
            'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress"',
            { encoding: 'utf-8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }
          ).trim();
          if (psGpu) {
            const parsed = JSON.parse(psGpu);
            const list: Array<{ Name?: string; AdapterRAM?: number; DriverVersion?: string }> = Array.isArray(parsed)
              ? parsed
              : [parsed];
            for (const item of list) {
              const name = (item.Name || '').trim();
              if (!name) continue;
              const vendor = /NVIDIA/i.test(name)
                ? 'NVIDIA'
                : /AMD|Radeon|ATI/i.test(name)
                ? 'AMD'
                : /Intel/i.test(name)
                ? 'Intel'
                : 'Unknown';
              const isIntegrated =
                vendor === 'Intel' || /\b(UHD|Iris|HD Graphics|Vega \d+|Integrated|Radeon\(TM\) Graphics)\b/i.test(name);
              const backend: GPUBackend = vendor === 'NVIDIA' ? 'cuda' : vendor === 'AMD' ? 'vulkan' : 'cpu';
              const vramBytes = typeof item.AdapterRAM === 'number' && item.AdapterRAM > 0 ? item.AdapterRAM : undefined;
              gpus.push({
                vendor,
                model: name,
                vramBytes,
                driverVersion: item.DriverVersion?.trim() || undefined,
                backend,
                isIntegrated,
              });
            }
          }
        } catch {}
      }

      if (gpus.length === 0 && platform === 'linux') {
        try {
          const lspci = execSync('lspci | grep -iE "vga|3d|display"', { encoding: 'utf-8', timeout: 2000 });
          for (const line of lspci.trim().split('\n').filter(Boolean)) {
            const vendor = line.includes('NVIDIA')
              ? 'NVIDIA'
              : line.includes('AMD') || line.includes('ATI')
              ? 'AMD'
              : line.includes('Intel')
              ? 'Intel'
              : 'Unknown';
            const backend: GPUBackend = vendor === 'NVIDIA' ? 'cuda' : vendor === 'AMD' ? 'rocm' : 'vulkan';
            gpus.push({
              vendor,
              model: line.replace(/^[0-9a-f:.]+\s+[^:]+:\s+/, '').trim(),
              backend,
              isIntegrated: vendor === 'Intel',
            });
          }
        } catch {}
      }
    }

    if (gpus.length === 0) {
      gpus.push({
        vendor: 'CPU',
        model: os.cpus()[0]?.model || 'Host CPU',
        backend: 'cpu',
        isIntegrated: true,
      });
    }

    return gpus;
  }

  public static detectDisks(platform: SystemPlatform): DiskInfo[] {
    const disks: DiskInfo[] = [];
    try {
      if (platform === 'darwin' || platform === 'linux') {
        const df = execSync('df -k /', { encoding: 'utf-8', timeout: 2000 });
        const lines = df.trim().split('\n');
        if (lines.length > 1) {
          const tokens = lines[1].split(/\s+/);
          const totalKb = parseInt(tokens[1], 10);
          const usedKb = parseInt(tokens[2], 10);
          const availKb = parseInt(tokens[3], 10);
          disks.push({
            mount: tokens[tokens.length - 1] || '/',
            totalBytes: totalKb * 1024,
            usedBytes: usedKb * 1024,
            availableBytes: availKb * 1024,
          });
        }
      } else if (platform === 'win32') {
        const psDisk = execSync(
          'powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_LogicalDisk -Filter \'DriveType=3\' | Select-Object DeviceID,FreeSpace,Size | ConvertTo-Json -Compress"',
          { encoding: 'utf-8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] }
        ).trim();
        if (psDisk) {
          const parsed = JSON.parse(psDisk);
          const list: Array<{ DeviceID?: string; FreeSpace?: number; Size?: number }> = Array.isArray(parsed)
            ? parsed
            : [parsed];
          for (const d of list) {
            const mount = (d.DeviceID || '').trim();
            const free = Number(d.FreeSpace);
            const total = Number(d.Size);
            if (mount && Number.isFinite(total) && total > 0 && Number.isFinite(free)) {
              disks.push({ mount, totalBytes: total, availableBytes: free, usedBytes: total - free });
            }
          }
        }
      }
    } catch {}
    return disks;
  }
}
