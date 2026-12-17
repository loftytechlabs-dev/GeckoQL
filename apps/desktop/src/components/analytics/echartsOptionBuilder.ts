import type * as echarts from 'echarts';
import {
  PALETTES,
  aggregateDatasetLocally,
  computeCorrelationMatrix,
  computeDescriptiveStats,
  computeLinearRegression,
  extractNumericColumn,
  holtLinearForecast,
  type VisualSpec,
} from '@geckoql/analytics-studio';

export interface BuiltEChartsResult {
  option: echarts.EChartsOption;
  renderedRows: number;
  sampled: boolean;
  sampleNote?: string;
}

function getSeriesColor(spec: VisualSpec, idx: number): string {
  const pal = spec.formatting.customColors?.length
    ? spec.formatting.customColors
    : PALETTES[spec.formatting.paletteId]?.colors || PALETTES['geckoql-editorial'].colors;
  return pal[idx % pal.length];
}

export function buildEChartsOption(
  spec: VisualSpec,
  rawRows: Array<Record<string, unknown>>,
  columns: string[],
  isDark = false,
  crossFilterSelection?: { field: string; values: Set<string> } | null
): BuiltEChartsResult {
  const aggregated = aggregateDatasetLocally(rawRows, spec);
  const maxRender = spec.dataSource.sampleLimit || 1500;
  const sampled = aggregated.length > maxRender;
  const rows = sampled ? aggregated.slice(0, maxRender) : aggregated;

  const xField = spec.encodings.x?.field || columns[0] || '';
  const yFields = (spec.encodings.y && spec.encodings.y.length > 0
    ? spec.encodings.y
    : columns[1]
      ? [{ field: columns[1], role: 'measure' as const }]
      : columns[0]
        ? [{ field: columns[0], role: 'measure' as const }]
        : []);
  const y2Fields = spec.encodings.y2 || [];
  const colorField = spec.encodings.color?.field;
  const sizeField = spec.encodings.size?.field;

  const primaryY = yFields[0]?.label || yFields[0]?.field || columns[1] || columns[0] || '';
  const textColor = isDark ? '#E5E4DF' : '#141413';
  const mutedColor = isDark ? '#8E8C84' : '#6E6D68';
  const gridColor = isDark ? '#252522' : '#EFECE6';

  const ct = spec.chartType;
  const xCats = rows.map((r) => String(r[xField] ?? 'NULL'));
  const isItemSelected = (val: string) =>
    !crossFilterSelection || crossFilterSelection.field !== xField || crossFilterSelection.values.has(val);

  const baseOption: echarts.EChartsOption = {
    backgroundColor: 'transparent',
    animation: true,
    animationDuration: 220,
    color: PALETTES[spec.formatting.paletteId]?.colors,
    tooltip: spec.formatting.showTooltip
      ? {
          trigger: ['pie', 'donut', 'nested_donut', 'rose', 'funnel', 'sankey', 'treemap', 'sunburst', 'gauge', 'network_graph'].includes(ct)
            ? 'item'
            : 'axis',
          backgroundColor: isDark ? '#181816' : '#FFFFFF',
          borderColor: gridColor,
          textStyle: { color: textColor, fontSize: 11 },
        }
      : undefined,
    legend: spec.formatting.showLegend
      ? {
          show: true,
          [spec.formatting.legendPosition]: 4,
          textStyle: { color: mutedColor, fontSize: 11 },
        }
      : { show: false },
    grid: { left: 52, right: y2Fields.length > 0 || ct === 'pareto' ? 52 : 20, top: 34, bottom: 38, containLabel: true },
  };

  // --- Composition Pies / Donuts / Rose / Sunburst / Treemap / Funnel ---
  if (ct === 'pie' || ct === 'donut' || ct === 'rose' || ct === 'nested_donut') {
    const data = rows.slice(0, 24).map((r, i) => ({
      name: String(r[xField] ?? `Item ${i + 1}`),
      value: Math.max(0, Number(r[primaryY]) || 0),
      itemStyle: {
        opacity: isItemSelected(String(r[xField] ?? '')) ? spec.formatting.opacity : 0.28,
        color: getSeriesColor(spec, i),
      },
    }));
    const series: echarts.SeriesOption[] = [
      {
        name: primaryY,
        type: 'pie',
        radius: ct === 'donut' ? ['44%', '74%'] : ct === 'nested_donut' ? ['50%', '78%'] : ct === 'rose' ? ['18%', '76%'] : '72%',
        roseType: ct === 'rose' ? 'radius' : undefined,
        label: { show: spec.formatting.showDataLabels, fontSize: 11, color: textColor },
        data,
      },
    ];
    if (ct === 'nested_donut' && yFields[1]) {
      const y2Name = yFields[1].label || yFields[1].field;
      series.unshift({
        name: y2Name,
        type: 'pie',
        radius: [0, '42%'],
        label: { position: 'inner', fontSize: 10 },
        data: rows.slice(0, 12).map((r, i) => ({
          name: String(r[xField] ?? ''),
          value: Math.max(0, Number(r[y2Name]) || 0),
          itemStyle: { color: getSeriesColor(spec, i + 2) },
        })),
      });
    }
    return { option: { ...baseOption, series }, renderedRows: rows.length, sampled };
  }

  if (ct === 'treemap' || ct === 'sunburst') {
    const treeData = colorField
      ? Array.from(
          rows.reduce((m, r) => {
            const parent = String(r[colorField] ?? 'Other');
            const list = m.get(parent) || [];
            list.push({ name: String(r[xField] ?? ''), value: Math.max(0, Number(r[primaryY]) || 0) });
            m.set(parent, list);
            return m;
          }, new Map<string, Array<{ name: string; value: number }>>())
        ).map(([name, children]) => ({ name, children }))
      : rows.slice(0, 60).map((r) => ({ name: String(r[xField] ?? ''), value: Math.max(0, Number(r[primaryY]) || 0) }));

    return {
      option: {
        ...baseOption,
        series: [
          ct === 'treemap'
            ? { type: 'treemap', data: treeData, breadcrumb: { show: true }, label: { show: true } }
            : { type: 'sunburst', data: treeData, radius: ['14%', '88%'], label: { rotate: 'radial', fontSize: 10 } },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'funnel') {
    return {
      option: {
        ...baseOption,
        series: [
          {
            type: 'funnel',
            left: '12%',
            width: '76%',
            sort: 'descending',
            label: { show: true, position: 'inside', color: '#fff', fontSize: 11 },
            data: rows.slice(0, 15).map((r, i) => ({
              name: String(r[xField] ?? ''),
              value: Math.max(0, Number(r[primaryY]) || 0),
              itemStyle: { color: getSeriesColor(spec, i) },
            })),
          },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'gauge') {
    const nums = extractNumericColumn(rows, primaryY);
    const total = nums[0] ?? 0;
    const maxVal = Math.max(100, ...nums, total * 1.25);
    return {
      option: {
        ...baseOption,
        series: [
          {
            type: 'gauge',
            max: Number(maxVal.toFixed(0)),
            progress: { show: true, width: 14, itemStyle: { color: getSeriesColor(spec, 0) } },
            axisLine: { lineStyle: { width: 14 } },
            detail: { valueAnimation: true, fontSize: 22, color: textColor, formatter: '{value}' },
            data: [{ value: Number(total.toFixed(2)), name: primaryY }],
          },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Relational Graphs (Sankey, Network, Hierarchical Tree) ---
  if (ct === 'sankey') {
    const srcCol = spec.encodings.source?.field || xField;
    const tgtCol = spec.encodings.target?.field || colorField || columns[1] || srcCol;
    const valCol = primaryY;
    const nodesSet = new Set<string>();
    const links: Array<{ source: string; target: string; value: number }> = [];
    for (const r of rows.slice(0, 80)) {
      const s = String(r[srcCol] ?? 'Source');
      const t = String(r[tgtCol] ?? 'Target') + (s === String(r[tgtCol]) ? ' (out)' : '');
      nodesSet.add(s);
      nodesSet.add(t);
      links.push({ source: s, target: t, value: Math.max(0.1, Number(r[valCol]) || 1) });
    }
    return {
      option: {
        ...baseOption,
        series: [{ type: 'sankey', data: [...nodesSet].map((name) => ({ name })), links, emphasis: { focus: 'adjacency' }, lineStyle: { color: 'gradient', curveness: 0.45 } }],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'network_graph' || ct === 'hierarchical_tree') {
    const srcCol = spec.encodings.source?.field || xField;
    const tgtCol = spec.encodings.target?.field || colorField || columns[1] || srcCol;
    if (ct === 'hierarchical_tree') {
      const rootChildren = Array.from(
        rows.slice(0, 80).reduce((m, r) => {
          const p = String(r[srcCol] ?? 'Root');
          const arr = m.get(p) || [];
          arr.push({ name: String(r[tgtCol] ?? r[primaryY] ?? 'Node') });
          m.set(p, arr);
          return m;
        }, new Map<string, Array<{ name: string }>>())
      ).map(([name, children]) => ({ name, children }));
      return {
        option: {
          ...baseOption,
          series: [{ type: 'tree', data: [{ name: spec.dataSource.tableName || 'Root', children: rootChildren }], top: '6%', left: '12%', bottom: '6%', right: '20%', label: { position: 'left', fontSize: 10 }, leaves: { label: { position: 'right' } } }],
        },
        renderedRows: rows.length,
        sampled,
      };
    }

    const nodeNames = new Set<string>();
    const links: Array<{ source: string; target: string; value: number }> = [];
    for (const r of rows.slice(0, 60)) {
      const s = String(r[srcCol] ?? 'A');
      const t = String(r[tgtCol] ?? 'B');
      nodeNames.add(s);
      nodeNames.add(t);
      if (s !== t) links.push({ source: s, target: t, value: Number(r[primaryY]) || 1 });
    }
    return {
      option: {
        ...baseOption,
        series: [
          {
            type: 'graph',
            layout: 'circular',
            roam: spec.interactions.zoomPan,
            label: { show: true, position: 'right', fontSize: 10, color: textColor },
            data: [...nodeNames].map((n, i) => ({ name: n, symbolSize: 16, itemStyle: { color: getSeriesColor(spec, i) } })),
            links,
            lineStyle: { opacity: 0.65, curveness: 0.2 },
          },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Radar & Polar & Radial Stacked Bar ---
  if (ct === 'radar') {
    const indicators = rows.slice(0, 10).map((r) => {
      const v = Number(r[primaryY]) || 0;
      return { name: String(r[xField] ?? ''), max: Math.max(10, v * 1.25) };
    });
    return {
      option: {
        ...baseOption,
        radar: { indicator: indicators.length ? indicators : [{ name: primaryY, max: 100 }] },
        series: [
          {
            type: 'radar',
            data: yFields.map((yf, idx) => ({
              name: yf.label || yf.field,
              value: rows.slice(0, 10).map((r) => Number(r[yf.label || yf.field]) || 0),
              areaStyle: { opacity: 0.16, color: getSeriesColor(spec, idx) },
              lineStyle: { color: getSeriesColor(spec, idx) },
              itemStyle: { color: getSeriesColor(spec, idx) },
            })),
          },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'polar' || ct === 'radial_stacked_bar') {
    return {
      option: {
        ...baseOption,
        polar: { radius: [22, '76%'] },
        angleAxis: { type: 'category', data: xCats.slice(0, 24) },
        radiusAxis: {},
        series: yFields.map((yf, i) => ({
          type: ct === 'radial_stacked_bar' ? 'bar' : 'line',
          coordinateSystem: 'polar',
          stack: ct === 'radial_stacked_bar' ? 'total' : undefined,
          data: rows.slice(0, 24).map((r) => Number(r[yf.label || yf.field]) || 0),
          itemStyle: { color: getSeriesColor(spec, i) },
        })),
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Parallel Coordinates ---
  if (ct === 'parallel_coordinates') {
    const dimCols = columns.filter((c) => extractNumericColumn(rows, c).length >= 2).slice(0, 6);
    const activeCols = dimCols.length >= 2 ? dimCols : columns.slice(0, 4);
    return {
      option: {
        ...baseOption,
        parallelAxis: activeCols.map((c, idx) => ({ dim: idx, name: c })),
        series: [
          {
            type: 'parallel',
            lineStyle: { width: 1.5, opacity: 0.55, color: getSeriesColor(spec, 0) },
            data: rows.slice(0, 120).map((r) => activeCols.map((c) => Number(r[c]) || 0)),
          },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Heatmaps, Correlation Matrix, Adjacency Matrix, Calendar Heatmap ---
  if (ct === 'correlation_matrix') {
    const corr = computeCorrelationMatrix(rows, columns.slice(0, 8));
    const heatData: Array<[number, number, number]> = [];
    corr.matrix.forEach((row, i) => row.forEach((v, j) => heatData.push([i, j, v])));
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: corr.columns, axisLabel: { color: mutedColor, fontSize: 10 } },
        yAxis: { type: 'category', data: corr.columns, axisLabel: { color: mutedColor, fontSize: 10 } },
        visualMap: { min: -1, max: 1, orient: 'horizontal', left: 'center', bottom: 0, inRange: { color: ['#9A3412', '#F7F6F3', '#107E57'] } },
        series: [{ type: 'heatmap', data: heatData, label: { show: true, fontSize: 10 } }],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'heatmap' || ct === 'matrix_relationship' || ct === 'calendar_heatmap') {
    const yDimCol = colorField || columns.find((c) => c !== xField && c !== primaryY) || primaryY;
    const xs = [...new Set(rows.map((r) => String(r[xField] ?? '')))].slice(0, 24);
    const ys = [...new Set(rows.map((r) => String(r[yDimCol] ?? primaryY)))].slice(0, 18);
    const heatData: Array<[number, number, number]> = [];
    let maxV = 1;
    for (const r of rows) {
      const xi = xs.indexOf(String(r[xField] ?? ''));
      const yi = ys.indexOf(String(r[yDimCol] ?? primaryY));
      if (xi >= 0 && yi >= 0) {
        const val = Number(r[primaryY]) || 0;
        maxV = Math.max(maxV, val);
        heatData.push([xi, yi, val]);
      }
    }
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: xs, axisLabel: { color: mutedColor, fontSize: 10 } },
        yAxis: { type: 'category', data: ys, axisLabel: { color: mutedColor, fontSize: 10 } },
        visualMap: { min: 0, max: maxV, orient: 'horizontal', left: 'center', bottom: 0, inRange: { color: ['#EEF7F3', '#107E57'] } },
        series: [{ type: 'heatmap', data: heatData, label: { show: xs.length <= 12 && ys.length <= 10, fontSize: 10 } }],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Histogram & Boxplot ---
  if (ct === 'histogram') {
    const nums = extractNumericColumn(rows, primaryY);
    const bins = Math.min(24, Math.max(5, spec.encodings.y?.[0]?.binCount || 10));
    if (nums.length === 0) return { option: baseOption, renderedRows: 0, sampled: false };
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const step = Math.max(1e-6, (max - min) / bins);
    const counts = Array(bins).fill(0);
    const labels = Array.from({ length: bins }, (_, i) => `${(min + i * step).toFixed(1)}`);
    for (const v of nums) counts[Math.min(bins - 1, Math.floor((v - min) / step))]++;
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: labels, axisLabel: { color: mutedColor, fontSize: 10 } },
        yAxis: { type: 'value', name: 'Count', splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series: [{ type: 'bar', data: counts, itemStyle: { color: getSeriesColor(spec, 0), borderRadius: [spec.formatting.borderRadius, spec.formatting.borderRadius, 0, 0] } }],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'boxplot') {
    const groups = new Map<string, number[]>();
    for (const r of rows) {
      const k = colorField ? String(r[colorField] ?? 'All') : xField !== primaryY ? String(r[xField] ?? 'All') : primaryY;
      const n = Number(r[primaryY]);
      if (Number.isFinite(n)) {
        const arr = groups.get(k) || [];
        arr.push(n);
        groups.set(k, arr);
      }
    }
    const cats = [...groups.keys()].slice(0, 16);
    const boxData = cats.map((k) => {
      const st = computeDescriptiveStats(groups.get(k) || []);
      return [st.min, st.q1, st.median, st.q3, st.max];
    });
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: cats, axisLabel: { color: mutedColor, fontSize: 11 } },
        yAxis: { type: 'value', scale: true, splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series: [{ type: 'boxplot', data: boxData, itemStyle: { borderColor: getSeriesColor(spec, 0) } }],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Scatter & Bubble ---
  if (ct === 'scatter' || ct === 'bubble') {
    const xNumeric = extractNumericColumn(rows, xField).length === rows.length;
    const sizes = sizeField ? extractNumericColumn(rows, sizeField) : [];
    const maxS = sizes.length ? Math.max(...sizes) || 1 : 1;
    const pts = rows.map((r) => {
      const xv = xNumeric ? Number(r[xField]) : String(r[xField] ?? '');
      const yv = Number(r[primaryY]) || 0;
      const sv = sizeField ? Math.max(6, Math.sqrt((Number(r[sizeField]) || 0) / maxS) * 34) : spec.formatting.pointSize + 3;
      return { value: [xv, yv, sizeField ? Number(r[sizeField]) || 0 : 0], symbolSize: sv };
    });
    const series: echarts.SeriesOption[] = [
      {
        name: primaryY,
        type: 'scatter',
        data: pts,
        itemStyle: { color: getSeriesColor(spec, 0), opacity: spec.formatting.opacity },
      },
    ];
    if (xNumeric && spec.statisticalOverlays.some((o) => o.enabled && o.type === 'linear_regression')) {
      const reg = computeLinearRegression(
        extractNumericColumn(rows, xField),
        extractNumericColumn(rows, primaryY)
      );
      if (reg.linePoints.length === 2) {
        series.push({ name: `OLS (R²=${reg.r2.toFixed(2)})`, type: 'line', data: reg.linePoints, symbol: 'none', lineStyle: { type: 'dashed', color: '#D97706', width: 2 } });
      }
    }
    return {
      option: {
        ...baseOption,
        xAxis: { type: xNumeric ? 'value' : 'category', scale: true, axisLabel: { color: mutedColor, fontSize: 11 } },
        yAxis: { type: 'value', scale: !spec.formatting.zeroBaseline, splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series,
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Candlestick ---
  if (ct === 'candlestick') {
    const oCol = yFields[0]?.field || columns[1] || primaryY;
    const cCol = yFields[1]?.field || columns[2] || oCol;
    const lCol = yFields[2]?.field || columns[3] || oCol;
    const hCol = yFields[3]?.field || columns[4] || cCol;
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: xCats },
        yAxis: { type: 'value', scale: true, splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series: [
          {
            type: 'candlestick',
            data: rows.map((r) => [Number(r[oCol]) || 0, Number(r[cCol]) || 0, Number(r[lCol]) || 0, Number(r[hCol]) || 0]),
            itemStyle: { color: '#107E57', color0: '#DC2626', borderColor: '#107E57', borderColor0: '#DC2626' },
          },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Waterfall & Financial Waterfall ---
  if (ct === 'waterfall' || ct === 'financial_waterfall') {
    const vals = rows.map((r) => Number(r[primaryY]) || 0);
    const help: number[] = [];
    const pos: Array<number | '-'> = [];
    const neg: Array<number | '-'> = [];
    let running = 0;
    for (const v of vals) {
      if (v >= 0) {
        help.push(running);
        pos.push(v);
        neg.push('-');
        running += v;
      } else {
        running += v;
        help.push(running);
        pos.push('-');
        neg.push(Math.abs(v));
      }
    }
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: xCats, axisLabel: { color: mutedColor, fontSize: 11 } },
        yAxis: { type: 'value', splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series: [
          { type: 'bar', stack: 'wf', itemStyle: { color: 'transparent' }, data: help, silent: true },
          { name: 'Increase', type: 'bar', stack: 'wf', itemStyle: { color: '#107E57' }, data: pos },
          { name: 'Decrease', type: 'bar', stack: 'wf', itemStyle: { color: '#DC2626' }, data: neg },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // --- Cartesian Standard Comparison & Time-series + Pareto + Forecast + Combo + Dual-Axis ---
  const isHorizontal = ['bar_horizontal', 'diverging_bar', 'tornado', 'population_pyramid', 'cleveland_dot', 'dumbbell'].includes(ct);
  const series: echarts.SeriesOption[] = [];

  if (ct === 'pareto') {
    const sorted = [...rows].sort((a, b) => (Number(b[primaryY]) || 0) - (Number(a[primaryY]) || 0));
    const total = sorted.reduce((acc, r) => acc + Math.max(0, Number(r[primaryY]) || 0), 0) || 1;
    let cum = 0;
    const cumPct = sorted.map((r) => {
      cum += Math.max(0, Number(r[primaryY]) || 0);
      return Number(((cum / total) * 100).toFixed(1));
    });
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: sorted.map((r) => String(r[xField] ?? '')), axisLabel: { color: mutedColor, fontSize: 11 } },
        yAxis: [
          { type: 'value', name: primaryY, splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
          { type: 'value', name: 'Cum %', min: 0, max: 100, axisLabel: { formatter: '{value}%' } },
        ],
        series: [
          { name: primaryY, type: 'bar', data: sorted.map((r) => Number(r[primaryY]) || 0), itemStyle: { color: getSeriesColor(spec, 0) } },
          { name: 'Cumulative %', type: 'line', yAxisIndex: 1, smooth: true, data: cumPct, itemStyle: { color: '#D97706' } },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  if (ct === 'forecast') {
    const vals = rows.map((r) => Number(r[primaryY]) || 0);
    const horizon = spec.statisticalOverlays.find((o) => o.type === 'forecast')?.horizon || 4;
    const fc = holtLinearForecast(vals, horizon);
    const labels = [...xCats, ...fc.forecast.map((f) => `+T${f.step}`)];
    const actualSeries: Array<number | null> = [...vals, ...Array(horizon).fill(null)];
    const fcSeries: Array<number | null> = [...Array(Math.max(0, vals.length - 1)).fill(null), vals[vals.length - 1] ?? null, ...fc.forecast.map((f) => Number(f.point.toFixed(2)))];
    return {
      option: {
        ...baseOption,
        xAxis: { type: 'category', data: labels, axisLabel: { color: mutedColor, fontSize: 11 } },
        yAxis: { type: 'value', splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series: [
          { name: primaryY, type: 'line', data: actualSeries, itemStyle: { color: getSeriesColor(spec, 0) }, lineStyle: { width: 2.2 } },
          { name: 'Holt Forecast', type: 'line', data: fcSeries, lineStyle: { type: 'dashed', width: 2, color: '#D97706' }, itemStyle: { color: '#D97706' } },
        ],
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // Group by colorField if present on a single measure
  if (colorField && yFields.length === 1 && !['bar_grouped', 'multi_line'].includes(ct)) {
    const uniqueColors = [...new Set(rows.map((r) => String(r[colorField] ?? 'Other')))].slice(0, 12);
    const uniqueXs = [...new Set(xCats)];
    const isStack = ['bar_stacked', 'bar_stacked_100', 'stacked_area', 'normalized_area'].includes(ct);
    const isLine = ['line', 'multi_line', 'step_line', 'spline', 'area', 'stacked_area', 'normalized_area'].includes(ct);
    const totalsByX = uniqueXs.map((x) =>
      uniqueColors.reduce((sum, c) => {
        const hit = rows.find((r) => String(r[xField] ?? '') === x && String(r[colorField] ?? 'Other') === c);
        return sum + Math.abs(Number(hit?.[primaryY]) || 0);
      }, 0) || 1
    );

    uniqueColors.forEach((cVal, cIdx) => {
      const data = uniqueXs.map((x, xIdx) => {
        const hit = rows.find((r) => String(r[xField] ?? '') === x && String(r[colorField] ?? 'Other') === cVal);
        const rawV = Number(hit?.[primaryY]) || 0;
        return ct === 'bar_stacked_100' || ct === 'normalized_area' ? Number(((rawV / totalsByX[xIdx]) * 100).toFixed(2)) : rawV;
      });
      series.push({
        name: cVal,
        type: isLine ? 'line' : 'bar',
        stack: isStack ? 'total' : undefined,
        step: ct === 'step_line' ? 'middle' : undefined,
        smooth: ct === 'spline' || ct === 'line' || ct === 'area',
        areaStyle: ct.includes('area') ? { opacity: 0.2 } : undefined,
        itemStyle: { color: getSeriesColor(spec, cIdx) },
        data,
      });
    });

    return {
      option: {
        ...baseOption,
        xAxis: { type: isHorizontal ? 'value' : 'category', data: isHorizontal ? undefined : uniqueXs, axisLabel: { color: mutedColor, fontSize: 11 } },
        yAxis: { type: isHorizontal ? 'category' : 'value', data: isHorizontal ? uniqueXs : undefined, max: ct === 'bar_stacked_100' || ct === 'normalized_area' ? 100 : undefined, splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } } },
        series,
      },
      renderedRows: rows.length,
      sampled,
    };
  }

  // Standard multi-measure or single-measure cartesian
  const isStack = ['bar_stacked', 'bar_stacked_100', 'stacked_area', 'normalized_area'].includes(ct);
  const allMeasures = [...yFields.map((y) => ({ y, axis: 0 as const })), ...y2Fields.map((y) => ({ y, axis: 1 as const }))];
  allMeasures.forEach(({ y, axis }, idx) => {
    const fName = y.label || y.field;
    const isLineSeries =
      axis === 1 ||
      (ct === 'combination' && idx > 0) ||
      ['line', 'multi_line', 'step_line', 'spline', 'area', 'stacked_area', 'normalized_area', 'dual_axis', 'range_area'].includes(ct);

    const vals = rows.map((r, rIdx) => {
      let v = Number(r[fName]) || 0;
      if (ct === 'population_pyramid' && idx === 0) v = -Math.abs(v);
      return {
        value: v,
        itemStyle: {
          color: spec.conditionalFormatting.find((rule) => rule.field === fName && v > rule.value)?.color || getSeriesColor(spec, idx),
          opacity: isItemSelected(xCats[rIdx]) ? spec.formatting.opacity : 0.28,
          borderRadius: spec.formatting.borderRadius,
        },
      };
    });

    if (ct === 'lollipop') {
      series.push({ name: fName, type: 'bar', barWidth: 2, data: vals, itemStyle: { color: getSeriesColor(spec, idx) } });
      series.push({ name: `${fName} Dot`, type: 'scatter', symbolSize: 10, data: vals.map((v) => v.value), itemStyle: { color: getSeriesColor(spec, idx) } });
    } else if (ct === 'cleveland_dot' || ct === 'dumbbell') {
      series.push({ name: fName, type: 'scatter', symbolSize: 10, data: vals.map((v) => v.value), itemStyle: { color: getSeriesColor(spec, idx) } });
    } else {
      series.push({
        name: fName,
        type: isLineSeries ? 'line' : 'bar',
        yAxisIndex: axis,
        stack: isStack ? 'total' : undefined,
        step: ct === 'step_line' ? 'middle' : undefined,
        smooth: ct === 'spline' || ct === 'area' || ct === 'line',
        lineStyle: isLineSeries ? { width: spec.formatting.lineThickness } : undefined,
        symbolSize: spec.formatting.pointSize,
        areaStyle: ct.includes('area') ? { opacity: 0.22 } : undefined,
        label: { show: spec.formatting.showDataLabels, fontSize: 10, color: textColor },
        barCategoryGap: `${spec.formatting.barGapPct}%`,
        data: vals,
      });
    }
  });

  // Statistical overlays on primary Y
  const primNums = rows.map((r) => Number(r[primaryY]) || 0);
  for (const ov of spec.statisticalOverlays) {
    if (!ov.enabled) continue;
    if (ov.type === 'mean' && primNums.length) {
      const m = computeDescriptiveStats(primNums).mean;
      series.push({ name: ov.label || `Mean (${m.toFixed(1)})`, type: 'line', symbol: 'none', data: primNums.map(() => Number(m.toFixed(2))), lineStyle: { type: 'dashed', color: ov.color || '#107E57' } });
    } else if (ov.type === 'median' && primNums.length) {
      const med = computeDescriptiveStats(primNums).median;
      series.push({ name: ov.label || `Median (${med.toFixed(1)})`, type: 'line', symbol: 'none', data: primNums.map(() => Number(med.toFixed(2))), lineStyle: { type: 'dotted', color: ov.color || '#D97706' } });
    } else if (ov.type === 'moving_average' && primNums.length >= 2) {
      const w = ov.windowSize || 3;
      const ma = primNums.map((_, i) => {
        const s = primNums.slice(Math.max(0, i - w + 1), i + 1);
        return Number((s.reduce((a, b) => a + b, 0) / s.length).toFixed(2));
      });
      series.push({ name: ov.label || `${w}-Pt MA`, type: 'line', smooth: true, symbol: 'none', data: ma, lineStyle: { width: 2, color: ov.color || '#D97706' } });
    } else if (ov.type === 'reference_line' && ov.value !== undefined) {
      series.push({ name: ov.label || `Ref (${ov.value})`, type: 'line', symbol: 'none', data: primNums.map(() => ov.value!), lineStyle: { type: 'dashed', color: ov.color || '#DC2626' } });
    }
  }

  return {
    option: {
      ...baseOption,
      dataZoom: spec.interactions.zoomPan && rows.length > 25 ? [{ type: 'inside' }] : undefined,
      xAxis: {
        type: isHorizontal ? 'value' : 'category',
        name: spec.formatting.xAxisTitle,
        data: isHorizontal ? undefined : xCats,
        axisLabel: { color: mutedColor, fontSize: 11, rotate: !isHorizontal && xCats.length > 10 ? 24 : 0 },
        axisLine: { lineStyle: { color: gridColor } },
      },
      yAxis:
        y2Fields.length > 0
          ? [
              { type: 'value', name: spec.formatting.yAxisTitle || primaryY, scale: !spec.formatting.zeroBaseline, splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } }, axisLabel: { color: mutedColor, fontSize: 11 } },
              { type: 'value', name: spec.formatting.y2AxisTitle || y2Fields[0]?.field, splitLine: { show: false }, axisLabel: { color: mutedColor, fontSize: 11 } },
            ]
          : {
              type: isHorizontal ? 'category' : 'value',
              name: isHorizontal ? undefined : spec.formatting.yAxisTitle,
              data: isHorizontal ? xCats : undefined,
              scale: !isHorizontal && !spec.formatting.zeroBaseline,
              splitLine: { show: spec.formatting.showGridlines, lineStyle: { color: gridColor } },
              axisLabel: { color: mutedColor, fontSize: 11 },
            },
      series,
    },
    renderedRows: rows.length,
    sampled,
  };
}
