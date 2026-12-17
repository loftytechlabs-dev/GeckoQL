export interface DescriptiveStats {
  count: number;
  missingCount: number;
  uniqueCount: number;
  min: number;
  q1: number;
  median: number;
  mean: number;
  q3: number;
  p90: number;
  p95: number;
  max: number;
  variance: number;
  stdDev: number;
  iqr: number;
  skewness: number;
}

export interface LinearRegressionResult {
  slope: number;
  intercept: number;
  r2: number;
  pearsonR: number;
  residuals: number[];
  linePoints: Array<[number, number]>;
}

export interface HoltForecastResult {
  fitted: number[];
  forecast: Array<{ step: number; point: number; lower95: number; upper95: number }>;
  alpha: number;
  beta: number;
  rmse: number;
}

export interface AnalyticalInsight {
  id: string;
  severity: 'info' | 'warning' | 'highlight';
  category: 'axis_integrity' | 'missing_values' | 'outliers' | 'correlation' | 'seasonality' | 'aggregation' | 'skew';
  title: string;
  detail: string;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const frac = pos - lo;
  return sorted[lo + 1] !== undefined ? sorted[lo] + frac * (sorted[lo + 1] - sorted[lo]) : sorted[lo];
}

export function extractNumericColumn(rows: Array<Record<string, unknown>>, field: string): number[] {
  const short = field.split('.').pop() || field;
  const vals: number[] = [];
  for (const r of rows) {
    const raw = r[field] ?? r[short];
    if (raw === null || raw === undefined || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) vals.push(n);
  }
  return vals;
}

export function computeDescriptiveStats(rawValues: unknown[]): DescriptiveStats {
  const valid: number[] = [];
  let missingCount = 0;
  const uniq = new Set<string>();
  for (const raw of rawValues) {
    if (raw === null || raw === undefined || raw === '') {
      missingCount++;
      continue;
    }
    uniq.add(String(raw));
    const n = Number(raw);
    if (Number.isFinite(n)) valid.push(n);
  }
  if (valid.length === 0) {
    return {
      count: 0,
      missingCount,
      uniqueCount: uniq.size,
      min: 0,
      q1: 0,
      median: 0,
      mean: 0,
      q3: 0,
      p90: 0,
      p95: 0,
      max: 0,
      variance: 0,
      stdDev: 0,
      iqr: 0,
      skewness: 0,
    };
  }
  const sorted = [...valid].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const variance = n > 1 ? sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const q1 = quantile(sorted, 0.25);
  const median = quantile(sorted, 0.5);
  const q3 = quantile(sorted, 0.75);
  const m3 = stdDev > 0 ? sorted.reduce((s, v) => s + ((v - mean) / stdDev) ** 3, 0) / n : 0;

  return {
    count: n,
    missingCount,
    uniqueCount: uniq.size,
    min: sorted[0],
    q1,
    median,
    mean,
    q3,
    p90: quantile(sorted, 0.9),
    p95: quantile(sorted, 0.95),
    max: sorted[n - 1],
    variance,
    stdDev,
    iqr: q3 - q1,
    skewness: m3,
  };
}

export function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i];
    sy += ys[i];
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const vx = xs[i] - mx;
    const vy = ys[i] - my;
    num += vx * vy;
    dx += vx * vx;
    dy += vy * vy;
  }
  const denom = Math.sqrt(dx * dy);
  return denom > 0 ? num / denom : 0;
}

export function computeCorrelationMatrix(
  rows: Array<Record<string, unknown>>,
  columns: string[]
): { columns: string[]; matrix: number[][] } {
  const cols = columns.filter((col) => extractNumericColumn(rows, col).length >= 2);
  const nCols = cols.length;
  const matrix: number[][] = Array.from({ length: nCols }, () => Array(nCols).fill(0));
  for (let i = 0; i < nCols; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < nCols; j++) {
      const pairs: Array<[number, number]> = [];
      for (const r of rows) {
        const a = Number(r[cols[i]]);
        const b = Number(r[cols[j]]);
        if (Number.isFinite(a) && Number.isFinite(b)) pairs.push([a, b]);
      }
      const rVal = pearsonCorrelation(pairs.map((p) => p[0]), pairs.map((p) => p[1]));
      matrix[i][j] = Number(rVal.toFixed(4));
      matrix[j][i] = Number(rVal.toFixed(4));
    }
  }
  return { columns: cols, matrix };
}

export function computeLinearRegression(xs: number[], ys: number[]): LinearRegressionResult {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) {
    return { slope: 0, intercept: ys[0] ?? 0, r2: 0, pearsonR: 0, residuals: [], linePoints: [] };
  }
  const mx = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const my = ys.slice(0, n).reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  const slope = den > 0 ? num / den : 0;
  const intercept = my - slope * mx;
  const residuals = Array.from({ length: n }, (_, i) => ys[i] - (slope * xs[i] + intercept));
  const r = pearsonCorrelation(xs, ys);
  const minX = Math.min(...xs.slice(0, n));
  const maxX = Math.max(...xs.slice(0, n));
  return {
    slope,
    intercept,
    r2: r * r,
    pearsonR: r,
    residuals,
    linePoints: [
      [minX, slope * minX + intercept],
      [maxX, slope * maxX + intercept],
    ],
  };
}

export function gaussianKde(values: number[], steps = 40): Array<{ x: number; density: number }> {
  if (values.length === 0) return [];
  const stats = computeDescriptiveStats(values);
  const bandwidth = Math.max(1e-6, 1.06 * (stats.stdDev || 1) * Math.pow(values.length, -0.2));
  const min = stats.min - bandwidth;
  const max = stats.max + bandwidth;
  const out: Array<{ x: number; density: number }> = [];
  for (let i = 0; i < steps; i++) {
    const x = min + ((max - min) * i) / (steps - 1);
    let sum = 0;
    for (const v of values) {
      const z = (x - v) / bandwidth;
      sum += Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    }
    out.push({ x, density: sum / (values.length * bandwidth) });
  }
  return out;
}

// Inverse standard normal CDF (Beasley-Springer-Moro rational approx) for Q-Q plots
export function normInvCdf(p: number): number {
  const clamped = Math.max(1e-9, Math.min(1 - 1e-9, p));
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969, 138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887, 66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184, -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143, 3.75440866190742];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

export function qqNormalPoints(values: number[]): Array<{ theoretical: number; sample: number }> {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return sorted.map((v, i) => ({
    theoretical: normInvCdf((i + 0.5) / n),
    sample: v,
  }));
}

export function computeEcdf(values: number[]): Array<{ x: number; y: number }> {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.map((v, i) => ({ x: v, y: (i + 1) / sorted.length }));
}

export function holtLinearForecast(
  series: number[],
  horizon = 4,
  alpha = 0.35,
  beta = 0.15
): HoltForecastResult {
  if (series.length < 2) {
    const val = series[0] ?? 0;
    return {
      fitted: [...series],
      forecast: Array.from({ length: horizon }, (_, k) => ({ step: k + 1, point: val, lower95: val, upper95: val })),
      alpha,
      beta,
      rmse: 0,
    };
  }
  let level = series[0];
  let trend = series[1] - series[0];
  const fitted: number[] = [series[0]];
  let sqErr = 0;

  for (let i = 1; i < series.length; i++) {
    const pred = level + trend;
    fitted.push(pred);
    sqErr += (series[i] - pred) ** 2;
    const prevLevel = level;
    level = alpha * series[i] + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }
  const rmse = Math.sqrt(sqErr / Math.max(1, series.length - 1));
  const forecast = Array.from({ length: horizon }, (_, idx) => {
    const h = idx + 1;
    const pt = level + h * trend;
    const band = 1.96 * rmse * Math.sqrt(h);
    return { step: h, point: pt, lower95: pt - band, upper95: pt + band };
  });
  return { fitted, forecast, alpha, beta, rmse };
}

export function seasonalDecompose(series: number[], period = 4): {
  observed: number[];
  trend: number[];
  seasonal: number[];
  residual: number[];
} {
  const n = series.length;
  const p = Math.max(2, Math.min(period, Math.floor(n / 2) || 2));
  const trend: number[] = series.map((_, i) => {
    const lo = Math.max(0, i - Math.floor(p / 2));
    const hi = Math.min(n, i + Math.ceil(p / 2));
    const slice = series.slice(lo, hi);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
  const detrended = series.map((v, i) => v - trend[i]);
  const phaseAvg = Array(p).fill(0);
  const phaseCnt = Array(p).fill(0);
  detrended.forEach((v, i) => {
    phaseAvg[i % p] += v;
    phaseCnt[i % p]++;
  });
  const seasonalPattern = phaseAvg.map((s, idx) => s / Math.max(1, phaseCnt[idx]));
  const seasonal = series.map((_, i) => seasonalPattern[i % p]);
  const residual = series.map((v, i) => v - trend[i] - seasonal[i]);
  return { observed: series, trend, seasonal, residual };
}

export function detectOutliersIqrAndZ(values: number[]): { outlierIndices: number[]; lowerFence: number; upperFence: number } {
  if (values.length < 4) return { outlierIndices: [], lowerFence: 0, upperFence: 0 };
  const s = computeDescriptiveStats(values);
  const lowerFence = s.q1 - 1.5 * s.iqr;
  const upperFence = s.q3 + 1.5 * s.iqr;
  const outlierIndices: number[] = [];
  values.forEach((v, idx) => {
    const z = s.stdDev > 0 ? Math.abs(v - s.mean) / s.stdDev : 0;
    if (v < lowerFence || v > upperFence || z > 3.0) outlierIndices.push(idx);
  });
  return { outlierIndices, lowerFence, upperFence };
}

export function kMeansClustering(
  points: Array<[number, number]>,
  k = 3,
  maxIter = 20
): { assignments: number[]; centroids: Array<[number, number]> } {
  if (points.length === 0) return { assignments: [], centroids: [] };
  const clusters = Math.max(1, Math.min(k, points.length));
  // Deterministic evenly-spaced centroid initialization (zero randomness)
  const step = Math.max(1, Math.floor(points.length / clusters));
  const centroids: Array<[number, number]> = Array.from({ length: clusters }, (_, i) => [
    ...points[Math.min(points.length - 1, i * step)],
  ]);
  let assignments = Array(points.length).fill(0);

  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    assignments = points.map((p, idx) => {
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < clusters; c++) {
        const d = (p[0] - centroids[c][0]) ** 2 + (p[1] - centroids[c][1]) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      if (best !== assignments[idx]) changed = true;
      return best;
    });
    if (!changed) break;

    for (let c = 0; c < clusters; c++) {
      const members = points.filter((_, idx) => assignments[idx] === c);
      if (members.length > 0) {
        centroids[c] = [
          members.reduce((a, m) => a + m[0], 0) / members.length,
          members.reduce((a, m) => a + m[1], 0) / members.length,
        ];
      }
    }
  }
  return { assignments, centroids };
}

export function kaplanMeierSurvival(
  times: number[],
  events: number[] // 1 = event occurred, 0 = censored
): Array<{ time: number; survival: number; atRisk: number }> {
  const paired = times
    .map((t, i) => ({ time: t, event: events[i] ?? 1 }))
    .filter((p) => Number.isFinite(p.time))
    .sort((a, b) => a.time - b.time);

  let atRisk = paired.length;
  let survival = 1.0;
  const curve: Array<{ time: number; survival: number; atRisk: number }> = [{ time: 0, survival: 1.0, atRisk }];

  let i = 0;
  while (i < paired.length) {
    const t = paired[i].time;
    let d = 0;
    let totalAtT = 0;
    while (i < paired.length && paired[i].time === t) {
      totalAtT++;
      if (paired[i].event === 1) d++;
      i++;
    }
    if (d > 0 && atRisk > 0) {
      survival = survival * (1 - d / atRisk);
    }
    curve.push({ time: t, survival: Number(survival.toFixed(6)), atRisk });
    atRisk -= totalAtT;
  }
  return curve;
}

export function auditChartAndDataQuality(
  rows: Array<Record<string, unknown>>,
  columns: string[],
  chartType: string,
  xField?: string,
  yField?: string,
  zeroBaseline = true,
  aggregation?: string
): AnalyticalInsight[] {
  const insights: AnalyticalInsight[] = [];
  if (rows.length === 0) return insights;

  // 1. Misleading zero baseline warning for bar charts
  if (chartType.includes('bar') && !zeroBaseline) {
    insights.push({
      id: 'axis-baseline',
      severity: 'warning',
      category: 'axis_integrity',
      title: 'Non-zero bar baseline detected',
      detail: 'Bar heights encode magnitude from zero; truncated Y-axes exaggerate relative visual differences.',
    });
  }

  // 2. Unsuitable aggregation heuristic (e.g. SUM on IDs or percentages/rates)
  if (yField && aggregation === 'sum' && /(_id$|^id$|rate|ratio|pct|percent|score|avg)/i.test(yField)) {
    insights.push({
      id: 'agg-mismatch',
      severity: 'warning',
      category: 'aggregation',
      title: `SUM aggregation on '${yField}' may distort meaning`,
      detail: `Field '${yField}' looks like an identifier, rate, or average; consider AVG, MEDIAN, or COUNT DISTINCT.`,
    });
  }

  // 3. Missing values & outliers across primary measure
  if (yField) {
    const raw = rows.map((r) => r[yField]);
    const stats = computeDescriptiveStats(raw);
    if (stats.missingCount > 0) {
      const pct = ((stats.missingCount / rows.length) * 100).toFixed(1);
      insights.push({
        id: 'missing-vals',
        severity: Number(pct) >= 10 ? 'warning' : 'info',
        category: 'missing_values',
        title: `${stats.missingCount} null/missing values (${pct}%) in ${yField}`,
        detail: 'Missing values are excluded from statistical summaries; use Data Prep to impute or filter explicitly.',
      });
    }
    const vals = extractNumericColumn(rows, yField);
    const out = detectOutliersIqrAndZ(vals);
    if (out.outlierIndices.length > 0) {
      insights.push({
        id: 'outliers',
        severity: 'highlight',
        category: 'outliers',
        title: `${out.outlierIndices.length} statistical outlier(s) detected in ${yField}`,
        detail: `Values outside IQR fences [${out.lowerFence.toFixed(2)}, ${out.upperFence.toFixed(2)}] or |Z| > 3.0.`,
      });
    }
    if (Math.abs(stats.skewness) > 1.2) {
      insights.push({
        id: 'skew',
        severity: 'info',
        category: 'skew',
        title: `${yField} distribution is strongly skewed (skew=${stats.skewness.toFixed(2)})`,
        detail: 'Median and IQR may represent typical values better than arithmetic mean.',
      });
    }
  }

  // 4. Strongest numeric correlation discovery
  const numCols = columns.filter((c) => extractNumericColumn(rows, c).length >= 3);
  if (numCols.length >= 2) {
    const { columns: cols, matrix } = computeCorrelationMatrix(rows, numCols.slice(0, 8));
    let bestR = 0;
    let pair: [string, string] | null = null;
    for (let i = 0; i < cols.length; i++) {
      for (let j = i + 1; j < cols.length; j++) {
        if (Math.abs(matrix[i][j]) > Math.abs(bestR)) {
          bestR = matrix[i][j];
          pair = [cols[i], cols[j]];
        }
      }
    }
    if (pair && Math.abs(bestR) >= 0.65) {
      insights.push({
        id: 'strong-corr',
        severity: 'highlight',
        category: 'correlation',
        title: `Strong correlation (${bestR.toFixed(2)}) between ${pair[0]} and ${pair[1]}`,
        detail: `Consider a Scatter Plot or Regression Plot comparing ${pair[0]} vs ${pair[1]}.`,
      });
    }
  }

  // 5. Temporal seasonality hint
  if (xField && yField && /date|month|week|day|time|quarter/i.test(xField)) {
    const vals = extractNumericColumn(rows, yField);
    if (vals.length >= 8) {
      const dec = seasonalDecompose(vals, 4);
      const seasonMag = Math.max(...dec.seasonal) - Math.min(...dec.seasonal);
      const valRange = (Math.max(...vals) - Math.min(...vals)) || 1;
      if (seasonMag / valRange > 0.12) {
        insights.push({
          id: 'seasonality',
          severity: 'highlight',
          category: 'seasonality',
          title: `Cyclical variation detected in ${yField} (~${Math.round((seasonMag / valRange) * 100)}% amplitude)`,
          detail: 'Use a Forecast Chart or Moving Average overlay to separate trend from recurring cycles.',
        });
      }
    }
  }

  return insights;
}
