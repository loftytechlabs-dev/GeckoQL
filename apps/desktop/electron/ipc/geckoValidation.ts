import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GeckoValidationSnapshot, GeckoValidationSuiteResult } from '@geckoql/protocol';

const execFileAsync = promisify(execFile);

const GECKO_REPO_CANDIDATES = [
  process.env.GECKO_REPO_DIR,
  path.resolve(process.cwd(), 'gecko.cpp'),
  path.resolve(process.cwd(), '../gecko.cpp'),
  path.resolve(process.cwd(), '../../gecko.cpp'),
].filter((p): p is string => Boolean(p));

function resolveGeckoRepo(): string {
  for (const cand of GECKO_REPO_CANDIDATES) {
    if (existsSync(path.join(cand, 'CMakeLists.txt'))) return cand;
  }
  return GECKO_REPO_CANDIDATES[0] || path.resolve(process.cwd(), 'gecko.cpp');
}

function getPythonBin(): string {
  return process.platform === 'win32' ? 'python' : 'python3';
}

async function runCmd(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs = 240_000
): Promise<{ ok: boolean; stdout: string; stderr: string; durationMs: number }> {
  const t0 = Date.now();
  try {
    const res = await execFileAsync(bin, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { ok: true, stdout: res.stdout || '', stderr: res.stderr || '', durationMs: Date.now() - t0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: e.stdout || '',
      stderr: (e.stderr || '') + (e.message ? `\n${e.message}` : ''),
      durationMs: Date.now() - t0,
    };
  }
}

async function readJsonSafe(filePath: string): Promise<unknown> {
  try {
    if (!existsSync(filePath)) return null;
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export class GeckoValidationService {
  private ctestCache?: GeckoValidationSuiteResult;
  private asanCache?: GeckoValidationSuiteResult;
  private recentErrors: string[] = [];

  public async getSnapshot(): Promise<GeckoValidationSnapshot> {
    const repo = resolveGeckoRepo();
    const geckoBin = path.join(repo, 'build', process.platform === 'win32' ? 'gecko.exe' : 'gecko');
    const asanDir = path.join(repo, 'build-asan');
    const resultsDir = path.join(repo, 'benchmarks', 'results');

    let hardwareRaw = 'gecko.cpp binary not built yet.';
    if (existsSync(geckoBin)) {
      const hw = await runCmd(geckoBin, ['hardware'], repo, 10_000);
      hardwareRaw = hw.ok ? hw.stdout.trim() : `Error probing hardware: ${hw.stderr.trim()}`;
    }

    const [kernelBench, refCompare, realBench, sqlEval] = await Promise.all([
      readJsonSafe(path.join(resultsDir, 'kernel_bench.json')),
      readJsonSafe(path.join(resultsDir, 'ref_compare.json')),
      readJsonSafe(path.join(resultsDir, 'real_bench.json')),
      readJsonSafe(path.join(resultsDir, 'sql_eval.json')),
    ]);

    return {
      geckoRepoDir: repo,
      geckoBinaryPath: existsSync(geckoBin) ? geckoBin : null,
      asanBuilt: existsSync(asanDir),
      hardwareRaw,
      ctestSummary: this.ctestCache,
      asanSummary: this.asanCache,
      kernelBench,
      refCompare,
      realBench,
      sqlEval,
      compatibilityMatrix: [
        {
          architecture: 'qwen2 (Qwen2.5-Coder 1.5B)',
          quantizations: 'Q4_K_M (Q4_K + Q6_K + F32)',
          status: 'verified',
          notes: 'NeoX RoPE, QKV bias, AVX2/Metal 100% token & greedy parity vs llama.cpp.',
        },
        {
          architecture: 'llama / smollm (SmolLM2-135M)',
          quantizations: 'Q8_0 (F32 + Q8_0)',
          status: 'verified',
          notes: 'Interleaved RoPE, 8/8 tokenization parity, 6/6 logit top-1 parity, CPU/Metal 4/4 match.',
        },
        {
          architecture: 'mistral',
          quantizations: 'F32, F16, Q8_0, Q4_K',
          status: 'experimental',
          notes: 'Architecture mapping implemented (Interleaved RoPE, GQA); not tested against a real Mistral GGUF file here.',
        },
        {
          architecture: 'SafeTensors / BF16 Metal / CUDA / Vulkan',
          quantizations: 'BF16 (Metal), CUDA, Vulkan',
          status: 'unsupported',
          notes: 'SafeTensors header parser only; CUDA/Vulkan return explicit unavailable; BF16 matmul falls back to CPU.',
        },
      ],
      errorLogs: [...this.recentErrors],
      generatedAt: Date.now(),
    };
  }

  public async runSuite(
    suite: 'ctest' | 'asan' | 'kernel_bench' | 'ref_compare' | 'real_bench' | 'sql_eval' | 'all'
  ): Promise<{ result: GeckoValidationSuiteResult; snapshot: GeckoValidationSnapshot }> {
    const repo = resolveGeckoRepo();
    const resultsDir = path.join(repo, 'benchmarks', 'results');
    await fs.mkdir(resultsDir, { recursive: true });

    const runSingle = async (name: typeof suite): Promise<GeckoValidationSuiteResult> => {
      let res: { ok: boolean; stdout: string; stderr: string; durationMs: number };
      let summary = '';

      if (name === 'ctest') {
        res = await runCmd('ctest', ['--test-dir', 'build', '--output-on-failure'], repo, 120_000);
        const m = res.stdout.match(/(\d+%\s+tests passed,\s+\d+\s+tests failed out of\s+\d+|\d+%\s+tests passed out of\s+\d+)/i);
        summary = m ? m[1] : res.ok ? 'All CTest suites passed' : 'CTest reported failures';
        const sr: GeckoValidationSuiteResult = {
          suite: 'ctest',
          status: res.ok ? 'passed' : 'failed',
          durationMs: res.durationMs,
          summary,
          rawOutput: `${res.stdout}\n${res.stderr}`.trim(),
          ranAt: Date.now(),
        };
        this.ctestCache = sr;
        if (!res.ok) this.recentErrors.unshift(`[ctest] ${res.stderr || res.stdout}`);
        return sr;
      }

      if (name === 'asan') {
        res = await runCmd('ctest', ['--test-dir', 'build-asan', '--output-on-failure'], repo, 180_000);
        const m = res.stdout.match(/(\d+%\s+tests passed out of\s+\d+)/i);
        summary = m ? `${m[1]} (ASan + UBSan clean)` : res.ok ? 'ASan + UBSan passed' : 'ASan/UBSan failed';
        const sr: GeckoValidationSuiteResult = {
          suite: 'asan',
          status: res.ok ? 'passed' : 'failed',
          durationMs: res.durationMs,
          summary,
          rawOutput: `${res.stdout}\n${res.stderr}`.trim(),
          ranAt: Date.now(),
        };
        this.asanCache = sr;
        if (!res.ok) this.recentErrors.unshift(`[asan] ${res.stderr || res.stdout}`);
        return sr;
      }

      if (name === 'kernel_bench') {
        const benchBin = process.platform === 'win32' ? 'gecko-bench.exe' : 'gecko-bench';
        res = await runCmd(
          path.join(repo, 'build', benchBin),
          ['--iters', '9', '--json', path.join(resultsDir, 'kernel_bench.json'), '--csv', path.join(resultsDir, 'kernel_bench.csv')],
          repo,
          120_000
        );
        summary = res.ok ? 'CPU & GPU kernel latency percentiles updated' : 'Kernel benchmark failed';
        if (!res.ok) this.recentErrors.unshift(`[kernel_bench] ${res.stderr}`);
        return {
          suite: 'kernel_bench',
          status: res.ok ? 'passed' : 'failed',
          durationMs: res.durationMs,
          summary,
          rawOutput: `${res.stdout}\n${res.stderr}`.trim(),
          ranAt: Date.now(),
        };
      }

      if (name === 'ref_compare') {
        const home = os.homedir();
        const smol = path.join(home, '.geckoql', 'models', 'SmolLM2-135M-Instruct-Q8_0.gguf');
        const qwen = path.join(home, '.geckoql', 'models', 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf');
        const models = [smol, qwen].filter((m) => existsSync(m));
        const refArgs = [path.join(repo, 'benchmarks', 'ref_compare.py')];
        if (process.platform === 'darwin') refArgs.push('--metal');
        refArgs.push('--models', ...models);
        res = await runCmd(getPythonBin(), refArgs, repo, 240_000);
        summary = res.ok ? `Compared ${models.length} model(s) vs llama-server` : 'Reference comparison failed';
        if (!res.ok) this.recentErrors.unshift(`[ref_compare] ${res.stderr}`);
        return {
          suite: 'ref_compare',
          status: res.ok ? 'passed' : 'failed',
          durationMs: res.durationMs,
          summary,
          rawOutput: `${res.stdout}\n${res.stderr}`.trim(),
          ranAt: Date.now(),
        };
      }

      if (name === 'real_bench') {
        res = await runCmd(getPythonBin(), [path.join(repo, 'benchmarks', 'real_model_suite.py')], repo, 300_000);
        summary = res.ok ? 'Real-model throughput suite vs llama-bench completed' : 'Real-model suite failed';
        if (!res.ok) this.recentErrors.unshift(`[real_bench] ${res.stderr}`);
        return {
          suite: 'real_bench',
          status: res.ok ? 'passed' : 'failed',
          durationMs: res.durationMs,
          summary,
          rawOutput: `${res.stdout}\n${res.stderr}`.trim(),
          ranAt: Date.now(),
        };
      }

      res = await runCmd(getPythonBin(), [path.join(repo, 'benchmarks', 'sql_eval.py')], repo, 240_000);
      summary = res.ok ? 'Isolated SQLite NL-to-SQL accuracy suite completed' : 'SQL evaluation suite failed';
      if (!res.ok) this.recentErrors.unshift(`[sql_eval] ${res.stderr}`);
      return {
        suite: 'sql_eval',
        status: res.ok ? 'passed' : 'failed',
        durationMs: res.durationMs,
        summary,
        rawOutput: `${res.stdout}\n${res.stderr}`.trim(),
        ranAt: Date.now(),
      };
    };

    if (suite === 'all') {
      const order: Array<'ctest' | 'asan' | 'kernel_bench' | 'sql_eval' | 'ref_compare' | 'real_bench'> = [
        'ctest',
        'asan',
        'kernel_bench',
        'sql_eval',
        'ref_compare',
        'real_bench',
      ];
      const outs: GeckoValidationSuiteResult[] = [];
      let totalMs = 0;
      for (const s of order) {
        const r = await runSingle(s);
        outs.push(r);
        totalMs += r.durationMs;
      }
      const allOk = outs.every((o) => o.status === 'passed');
      const snapshot = await this.getSnapshot();
      return {
        result: {
          suite: 'all',
          status: allOk ? 'passed' : 'failed',
          durationMs: totalMs,
          summary: `${outs.filter((o) => o.status === 'passed').length}/${outs.length} suites passed`,
          rawOutput: outs.map((o) => `=== ${o.suite} (${o.status}) ===\n${o.summary}`).join('\n'),
          ranAt: Date.now(),
        },
        snapshot,
      };
    }

    const result = await runSingle(suite);
    const snapshot = await this.getSnapshot();
    return { result, snapshot };
  }

  public formatReport(format: 'json' | 'csv' | 'html', snapshot: GeckoValidationSnapshot): string {
    if (format === 'json') {
      return JSON.stringify(snapshot, null, 2);
    }
    if (format === 'csv') {
      const lines = ['section,metric,backend_or_case,value,extra'];
      const kb = (snapshot.kernelBench as { benchmarks?: Array<Record<string, unknown>> } | null)?.benchmarks || [];
      for (const b of kb) {
        lines.push(`kernel_bench,${b.name},${b.backend},${b.median_ms}ms,${b.gflops} GFLOPS`);
      }
      const rb = (snapshot.realBench as { gecko_benchmarks?: Array<Record<string, unknown>> } | null)?.gecko_benchmarks || [];
      for (const r of rb) {
        const dec = (r.decode_tps as { median?: number } | undefined)?.median ?? 0;
        const pref = (r.prefill_tps as { median?: number } | undefined)?.median ?? 0;
        lines.push(`real_bench,${r.model},${r.device},${dec} tok/s decode,${pref} tok/s prefill`);
      }
      const sq = (snapshot.sqlEval as { cases?: Array<Record<string, unknown>> } | null)?.cases || [];
      for (const c of sq) {
        lines.push(`sql_eval,${c.id},${c.category},${c.execution_accuracy_match ? 'MATCH' : 'MISMATCH'},${c.latency_ms}ms`);
      }
      return lines.join('\n');
    }

    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    const kb = (snapshot.kernelBench as { benchmarks?: Array<Record<string, unknown>> } | null)?.benchmarks || [];
    const rb = (snapshot.realBench as { gecko_benchmarks?: Array<Record<string, unknown>> } | null)?.gecko_benchmarks || [];
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>gecko.cpp Engine Validation Report</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#F7F6F3;color:#141413;margin:32px;line-height:1.5}
h1,h2{margin:0 0 12px} .card{background:#fff;border:1px solid #E5E4DF;border-radius:10px;padding:16px;margin-bottom:16px}
table{width:100%;border-collapse:collapse;font-size:13px} th,td{text-align:left;padding:8px;border-bottom:1px solid #E5E4DF}
.ok{color:#107E57;font-weight:600} pre{background:#FAF9F6;padding:12px;border-radius:8px;overflow:auto;font-size:12px}</style></head>
<body>
<h1>gecko.cpp Inference Engine — Validation Report</h1>
<p>Generated by GeckoQL Desktop (Lofty Tech Labs) at ${esc(new Date(snapshot.generatedAt).toISOString())}</p>
<div class="card"><h2>Hardware & Build</h2><pre>${esc(snapshot.hardwareRaw)}</pre></div>
<div class="card"><h2>Kernel Benchmarks</h2><table><tr><th>Kernel</th><th>Backend</th><th>Median ms</th><th>p95 ms</th><th>GFLOPS</th></tr>
${kb.map((b) => `<tr><td>${esc(b.name)}</td><td>${esc(b.backend)}</td><td>${esc(b.median_ms)}</td><td>${esc(b.p95_ms)}</td><td class="ok">${esc(b.gflops)}</td></tr>`).join('')}
</table></div>
<div class="card"><h2>Real-Model Throughput</h2><table><tr><th>Model</th><th>Device</th><th>Decode Median tok/s</th><th>Prefill Median tok/s</th><th>RSS MB</th></tr>
${rb.map((r) => `<tr><td>${esc(r.model)}</td><td>${esc(r.device)}</td><td class="ok">${esc((r.decode_tps as Record<string, unknown>)?.median)}</td><td>${esc((r.prefill_tps as Record<string, unknown>)?.median)}</td><td>${esc(r.rss_mb)}</td></tr>`).join('')}
</table></div>
</body></html>`;
  }
}
