import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow } from 'electron';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  computeDescriptiveStats,
  createDefaultVisualSpec,
  detectOutliersIqrAndZ,
  extractNumericColumn,
  getChartDefinition,
  type VisualSpec,
} from '@geckoql/analytics-studio';
import type { SqlConnectionConfig, SqlQueryResult } from '@geckoql/shared';
import type { InferenceService } from '@geckoql/inference';
import type { SqlCompilerPipeline } from '@geckoql/compiler';
import type { DatabaseManager } from '@geckoql/db-adapters';
import { evaluateSqlSecurity } from '@geckoql/security';

const execFileAsync = promisify(execFile);

export async function importAnalyticalDatasetFile(filePath: string): Promise<{
  id: string;
  name: string;
  sourceType: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
}> {
  const ext = path.extname(filePath).toLowerCase();
  const baseName = path.basename(filePath, ext);
  const id = `ds_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

  if (ext === '.parquet') {
    try {
      const escaped = filePath.replace(/'/g, "''");
      const { stdout } = await execFileAsync(
        'duckdb',
        ['-json', '-c', `SELECT * FROM read_parquet('${escaped}') LIMIT 15000;`],
        { maxBuffer: 32 * 1024 * 1024, timeout: 30_000 }
      );
      const rows = JSON.parse(stdout || '[]') as Array<Record<string, unknown>>;
      const columns = rows[0] ? Object.keys(rows[0]) : [];
      return { id, name: baseName, sourceType: 'parquet', columns, rows, rowCount: rows.length };
    } catch (err) {
      throw new Error(
        `Parquet import requires local DuckDB CLI on PATH. Details: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  if (ext === '.json') {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const rows = (Array.isArray(parsed) ? parsed : [parsed]).slice(0, 15000);
    const columns = rows[0] ? Object.keys(rows[0]) : [];
    return { id, name: baseName, sourceType: 'json', columns, rows, rowCount: rows.length };
  }

  if (ext === '.xlsx' || ext === '.xls') {
    const buf = await fs.readFile(filePath);
    const wb = XLSX.read(buf, { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const rows = (ws ? XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null }) : []).slice(0, 15000);
    const columns = rows[0] ? Object.keys(rows[0]) : [];
    return { id, name: baseName, sourceType: 'xlsx', columns, rows, rowCount: rows.length };
  }

  const text = await fs.readFile(filePath, 'utf8');
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    skipEmptyLines: true,
    dynamicTyping: true,
  });
  const rows = parsed.data.slice(0, 15000);
  const columns = parsed.meta.fields || (rows[0] ? Object.keys(rows[0]) : []);
  return { id, name: baseName, sourceType: 'csv', columns, rows, rowCount: rows.length };
}

function applyDeterministicChartFollowUp(prompt: string, spec: VisualSpec, cols: string[]): VisualSpec {
  const low = prompt.toLowerCase();
  const next = structuredClone(spec);

  const chartKeywords: Array<[RegExp, string]> = [
    [/stacked\s+area/, 'stacked_area'],
    [/normalized\s+area/, 'normalized_area'],
    [/stacked\s+bar/, 'bar_stacked'],
    [/100%\s+stacked/, 'bar_stacked_100'],
    [/grouped\s+bar/, 'bar_grouped'],
    [/horizontal\s+bar/, 'bar_horizontal'],
    [/waterfall/, 'waterfall'],
    [/forecast|predict|next quarter/, 'forecast'],
    [/scatter|relationship|correlation/, 'scatter'],
    [/bubble/, 'bubble'],
    [/heatmap/, 'heatmap'],
    [/donut/, 'donut'],
    [/pie/, 'pie'],
    [/treemap/, 'treemap'],
    [/sunburst/, 'sunburst'],
    [/funnel/, 'funnel'],
    [/box\s*plot|outlier/, 'boxplot'],
    [/violin/, 'violin'],
    [/histogram|distribution/, 'histogram'],
    [/sankey/, 'sankey'],
    [/radar/, 'radar'],
    [/cohort|retention/, 'retention_matrix'],
    [/pareto/, 'pareto'],
    [/line|trend|monthly|quarter/, 'line'],
    [/area/, 'area'],
    [/kpi|total\s+revenue/, 'kpi'],
  ];
  for (const [rx, chartId] of chartKeywords) {
    if (rx.test(low)) {
      next.chartType = chartId;
      next.marks = [getChartDefinition(chartId).defaultMark];
      break;
    }
  }

  if (/by\s+quarter|quarterly/.test(low) && next.encodings.x) {
    next.encodings.x.timeGrain = 'quarter';
  } else if (/monthly|by\s+month/.test(low) && next.encodings.x) {
    next.encodings.x.timeGrain = 'month';
  } else if (/yearly|by\s+year|annual/.test(low) && next.encodings.x) {
    next.encodings.x.timeGrain = 'year';
  }

  const topMatch = low.match(/top\s+(\d+|five|ten|three)/);
  if (topMatch) {
    const wordMap: Record<string, number> = { three: 3, five: 5, ten: 10 };
    const n = wordMap[topMatch[1]] || Number(topMatch[1]) || 5;
    const sortCol = next.encodings.y?.[0]?.field || cols[1] || cols[0];
    if (sortCol) next.sort = { field: sortCol, direction: 'desc', topN: n };
  }

  if (/moving\s+average|rolling/.test(low)) {
    const hasMa = next.statisticalOverlays.some((o) => o.type === 'moving_average');
    if (!hasMa) {
      next.statisticalOverlays.push({ id: `ov_${Date.now()}`, type: 'moving_average', enabled: true, windowSize: 3, label: '3-Period MA' });
    }
  }
  if (/regression|trend\s*line/.test(low)) {
    const hasReg = next.statisticalOverlays.some((o) => o.type === 'linear_regression');
    if (!hasReg) {
      next.statisticalOverlays.push({ id: `ov_${Date.now()}`, type: 'linear_regression', enabled: true, label: 'OLS Trend' });
    }
  }

  if (!next.encodings.x && cols[0]) {
    next.encodings.x = { field: cols[0], role: 'dimension' };
  }
  if ((!next.encodings.y || next.encodings.y.length === 0) && cols.length > 0) {
    const numCol = cols[1] || cols[0];
    next.encodings.y = [{ field: numCol, role: 'measure', aggregation: 'none' }];
  }
  return next;
}

export async function runStudioAiAnalyze(deps: {
  prompt: string;
  config?: SqlConnectionConfig;
  currentSpec?: VisualSpec;
  datasetColumns?: string[];
  datasetSampleRows?: Array<Record<string, unknown>>;
  providerId?: string;
  modelOverride?: string;
  compiler: SqlCompilerPipeline;
  dbManager: DatabaseManager;
  inferenceService: InferenceService;
  resolveEffectiveConfig: (c: SqlConnectionConfig) => SqlConnectionConfig;
}) {
  const { prompt, config, currentSpec, datasetColumns, datasetSampleRows, providerId, modelOverride, compiler, dbManager, inferenceService, resolveEffectiveConfig } = deps;

  let sql: string | undefined = currentSpec?.dataSource.sql;
  let result: SqlQueryResult | undefined;
  let rows = datasetSampleRows || [];
  let cols = datasetColumns || (rows[0] ? Object.keys(rows[0]) : []);

  const isFollowUp = Boolean(
    currentSpec &&
      /^(change|switch|make|group|highlight|only|top|add|compare|filter|sort|convert)/i.test(prompt.trim())
  );

  if (config && (!isFollowUp || /group|compare|year|quarter|month|drop|top|revenue|sales|retention/i.test(prompt))) {
    const effective = resolveEffectiveConfig(config);
    const compiled = await compiler.compile({
      naturalLanguage: prompt,
      config: effective,
      readOnly: true,
      autoExecute: true,
      modelOverride,
      providerId,
      previousSql: currentSpec?.dataSource.sql,
    });
    sql = compiled.sql;
    result = compiled.result;
    if (result?.success && result.rows.length > 0) {
      rows = result.rows;
      cols = result.columns;
    }
  } else if (config && isFollowUp && sql) {
    const effective = resolveEffectiveConfig(config);
    const verdict = evaluateSqlSecurity(sql, effective.engine, { readOnly: true });
    if (!verdict.allowed) {
      throw new Error(`Read-only policy blocked execution: ${verdict.reason || 'blocked'}`);
    }
    result = await dbManager.execute({ ...effective, readOnlyDefault: true }, sql);
    if (result.success) {
      rows = result.rows;
      cols = result.columns;
    }
  }

  const baseSpec =
    currentSpec ||
    createDefaultVisualSpec({
      title: prompt.slice(0, 60),
      dataSource: {
        mode: config ? 'direct_sql' : 'dataset',
        connectionId: config?.id,
        engine: config?.engine,
        sql,
      },
    });

  const recommendedSpec = applyDeterministicChartFollowUp(prompt, baseSpec, cols);
  if (sql) {
    recommendedSpec.dataSource.sql = sql;
  }
  recommendedSpec.lineage = {
    origin: 'ai_gecko',
    naturalLanguagePrompt: prompt,
    generatedSql: sql,
    createdAt: baseSpec.lineage?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };

  // Build grounded explanation strictly from verified statistics (never fabricate)
  let explanation = '';
  if (rows.length === 0) {
    explanation = config
      ? 'Query executed cleanly with 0 matching rows, so no numerical trends are reported.'
      : 'No database connection or dataset rows are loaded yet. Connect a database or import a dataset to compute real findings.';
  } else {
    const yField = recommendedSpec.encodings.y?.[0]?.field || cols[1] || cols[0];
    const xField = recommendedSpec.encodings.x?.field || cols[0];
    const nums = yField ? extractNumericColumn(rows, yField) : [];
    const stats = computeDescriptiveStats(nums);
    const outliers = nums.length >= 4 ? detectOutliersIqrAndZ(nums) : { outlierIndices: [] };

    const factSummary =
      `Rows=${rows.length}, X=${xField}, Y=${yField}` +
      (stats.count > 0
        ? `, min=${stats.min.toFixed(2)}, median=${stats.median.toFixed(2)}, mean=${stats.mean.toFixed(2)}, max=${stats.max.toFixed(2)}, outliers=${outliers.outlierIndices.length}`
        : '');

    try {
      const provider = inferenceService.getProvider(providerId);
      const chatRes = await inferenceService.chat({
        providerId: provider.id,
        containsSchemaContext: false,
        request: {
          model: modelOverride || provider.modelName || 'default',
          messages: [
            {
              role: 'system',
              content:
                'Summarize the actual verified database query results concisely in 2 sentences using ONLY the supplied statistics. Never invent numbers.',
            },
            { role: 'user', content: `Prompt: ${prompt}\nVerified statistics: ${factSummary}` },
          ],
          temperature: 0.1,
          max_tokens: 140,
        },
      });
      explanation = chatRes.choices[0]?.message?.content?.trim() || factSummary;
    } catch {
      explanation = `Computed on ${rows.length} real records (${factSummary}). Recommended view: ${getChartDefinition(recommendedSpec.chartType).name}.`;
    }
  }

  return {
    sql,
    result,
    recommendedSpec,
    explanation,
    followUpSuggestions: [
      'Change this to a stacked area chart',
      'Highlight the top 5 categories',
      'Add a moving average',
      'Switch to a scatter plot',
    ],
  };
}

export async function exportHtmlToPdfFile(htmlContent: string, outputPath: string): Promise<void> {
  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`);
    const pdfBuf = await win.webContents.printToPDF({
      printBackground: true,
      landscape: true,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    });
    await fs.writeFile(outputPath, pdfBuf);
  } finally {
    win.destroy();
  }
}
