import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  PALETTES,
  aggregateDatasetLocally,
  computeDescriptiveStats,
  computeEcdf,
  computeLinearRegression,
  extractNumericColumn,
  gaussianKde,
  kaplanMeierSurvival,
  qqNormalPoints,
  type VisualSpec,
} from '@geckoql/analytics-studio';
import type { RendererHandle } from './EChartsAdapter';

interface D3SvgAdapterProps {
  spec: VisualSpec;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  isDark?: boolean;
  onSelectCategory?: (field: string, value: string) => void;
}

export const D3SvgAdapter = React.forwardRef<RendererHandle, D3SvgAdapterProps>(
  ({ spec, rows: rawRows, columns, isDark = false, onSelectCategory }, ref) => {
    const svgRef = useRef<SVGSVGElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const [raceStep, setRaceStep] = useState(0);
    const [playing, setPlaying] = useState(false);

    const isCanvasSpec = spec.chartType === 'spectrogram';

    useImperativeHandle(ref, () => ({
      exportPngDataUrl: (type = 'png') => {
        if (isCanvasSpec && canvasRef.current) {
          return canvasRef.current.toDataURL(`image/${type}`);
        }
        const svg = svgRef.current;
        if (!svg) return null;
        const xml = new XMLSerializer().serializeToString(svg);
        const svg64 = btoa(unescape(encodeURIComponent(xml)));
        return `data:image/svg+xml;base64,${svg64}`;
      },
      exportSvgString: () => {
        if (!svgRef.current) return null;
        return new XMLSerializer().serializeToString(svgRef.current);
      },
    }));

    // Optional animation timer for bar_race
    useEffect(() => {
      if (spec.chartType !== 'bar_race' || !playing) return;
      const t = setInterval(() => {
        setRaceStep((s) => (s + 1) % 8);
      }, 900);
      return () => clearInterval(t);
    }, [spec.chartType, playing]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const W = Math.max(360, container.clientWidth || 560);
      const H = Math.max(220, container.clientHeight || 300);
      const rows = aggregateDatasetLocally(rawRows, spec);

      const xField = spec.encodings.x?.field || columns[0] || '';
      const yField = spec.encodings.y?.[0]?.label || spec.encodings.y?.[0]?.field || columns[1] || columns[0] || '';
      const y2Field = spec.encodings.y?.[1]?.label || spec.encodings.y?.[1]?.field || columns[2] || yField;
      const colorField = spec.encodings.color?.field;
      const palette = PALETTES[spec.formatting.paletteId]?.colors || PALETTES['geckoql-editorial'].colors;
      const fg = isDark ? '#E5E4DF' : '#141413';
      const muted = isDark ? '#8E8C84' : '#6E6D68';
      const ct = spec.chartType;

      // Canvas path for dense Spectrogram
      if (isCanvasSpec && canvasRef.current) {
        const cvs = canvasRef.current;
        cvs.width = W;
        cvs.height = H;
        const ctx = cvs.getContext('2d');
        if (!ctx) return;
        ctx.clearRect(0, 0, W, H);
        const vals = extractNumericColumn(rows, yField);
        const numCols = columns.filter((c) => extractNumericColumn(rows, c).length >= 2).slice(0, 12);
        const activeCols = numCols.length >= 2 ? numCols : [yField];
        const sliceRows = rows.slice(0, 64);
        const cellW = (W - 60) / Math.max(1, sliceRows.length);
        const cellH = (H - 40) / Math.max(1, activeCols.length);
        const maxV = Math.max(1, ...vals);
        const interp = d3.interpolateRgb('#EEF7F3', palette[0]);
        sliceRows.forEach((r, xi) => {
          activeCols.forEach((col, yi) => {
            const v = Math.abs(Number(r[col]) || 0) / maxV;
            ctx.fillStyle = interp(Math.min(1, v));
            ctx.fillRect(45 + xi * cellW, 12 + yi * cellH, Math.ceil(cellW), Math.ceil(cellH));
          });
        });
        ctx.fillStyle = muted;
        ctx.font = '10px sans-serif';
        activeCols.forEach((c, yi) => ctx.fillText(c.slice(0, 6), 4, 22 + yi * cellH));
        return;
      }

      const svgEl = svgRef.current;
      if (!svgEl) return;
      const svg = d3.select(svgEl);
      svg.selectAll('*').remove();
      svg.attr('viewBox', `0 0 ${W} ${H}`).style('font-family', 'Inter, sans-serif');

      if (rows.length === 0) {
        svg.append('text').attr('x', W / 2).attr('y', H / 2).attr('text-anchor', 'middle').attr('fill', muted).attr('font-size', 12).text('No records to visualize');
        return;
      }

      const margin = { top: 24, right: 24, bottom: 34, left: 54 };
      const innerW = Math.max(120, W - margin.left - margin.right);
      const innerH = Math.max(100, H - margin.top - margin.bottom);
      const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

      // --- 1. KDE Density, Violin, Ridgeline ---
      if (ct === 'density' || ct === 'violin' || ct === 'ridgeline') {
        const groups = new Map<string, number[]>();
        rows.forEach((r) => {
          const key = colorField ? String(r[colorField] ?? 'All') : xField !== yField && ct !== 'density' ? String(r[xField] ?? 'All') : yField;
          const v = Number(r[yField]);
          if (Number.isFinite(v)) {
            const arr = groups.get(key) || [];
            arr.push(v);
            groups.set(key, arr);
          }
        });
        const entries = [...groups.entries()].slice(0, 8);
        const allVals = entries.flatMap(([, v]) => v);
        const xScale = d3.scaleLinear().domain(d3.extent(allVals) as [number, number]).nice().range([0, innerW]);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xScale).ticks(6)).selectAll('text').attr('fill', muted);

        if (ct === 'density') {
          entries.forEach(([, vals], idx) => {
            const kde = gaussianKde(vals, 42);
            const yScale = d3.scaleLinear().domain([0, d3.max(kde, (d) => d.density) || 1]).range([innerH, 0]);
            const area = d3.area<{ x: number; density: number }>().x((d) => xScale(d.x)).y0(innerH).y1((d) => yScale(d.density)).curve(d3.curveBasis);
            g.append('path').datum(kde).attr('d', area).attr('fill', palette[idx % palette.length]).attr('fill-opacity', 0.25).attr('stroke', palette[idx % palette.length]).attr('stroke-width', 2);
          });
        } else if (ct === 'violin') {
          const band = d3.scaleBand().domain(entries.map(([k]) => k)).range([0, innerW]).padding(0.2);
          const yScale = d3.scaleLinear().domain(d3.extent(allVals) as [number, number]).nice().range([innerH, 0]);
          g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(band)).selectAll('text').attr('fill', muted);
          g.append('g').call(d3.axisLeft(yScale).ticks(5)).selectAll('text').attr('fill', muted);
          entries.forEach(([k, vals], idx) => {
            const kde = gaussianKde(vals, 30);
            const maxD = d3.max(kde, (d) => d.density) || 1;
            const cx = (band(k) || 0) + band.bandwidth() / 2;
            const halfW = band.bandwidth() / 2;
            const area = d3.area<{ x: number; density: number }>()
              .x0((d) => cx - (d.density / maxD) * halfW)
              .x1((d) => cx + (d.density / maxD) * halfW)
              .y((d) => yScale(d.x))
              .curve(d3.curveCatmullRom);
            g.append('path').datum(kde).attr('d', area).attr('fill', palette[idx % palette.length]).attr('fill-opacity', 0.35).attr('stroke', palette[idx % palette.length]);
            const st = computeDescriptiveStats(vals);
            g.append('line').attr('x1', cx - 6).attr('x2', cx + 6).attr('y1', yScale(st.median)).attr('y2', yScale(st.median)).attr('stroke', fg).attr('stroke-width', 2);
          });
        } else {
          const rowBand = d3.scaleBand().domain(entries.map(([k]) => k)).range([0, innerH]).padding(0.15);
          entries.forEach(([k, vals], idx) => {
            const kde = gaussianKde(vals, 36);
            const maxD = d3.max(kde, (d) => d.density) || 1;
            const base = (rowBand(k) || 0) + rowBand.bandwidth();
            const hScale = d3.scaleLinear().domain([0, maxD]).range([0, rowBand.bandwidth() * 1.15]);
            const area = d3.area<{ x: number; density: number }>().x((d) => xScale(d.x)).y0(base).y1((d) => base - hScale(d.density)).curve(d3.curveBasis);
            g.append('path').datum(kde).attr('d', area).attr('fill', palette[idx % palette.length]).attr('fill-opacity', 0.4).attr('stroke', palette[idx % palette.length]);
            g.append('text').attr('x', -6).attr('y', base - 4).attr('text-anchor', 'end').attr('font-size', 10).attr('fill', muted).text(k.slice(0, 10));
          });
        }
        return;
      }

      // --- 2. Strip & Beeswarm ---
      if (ct === 'strip' || ct === 'beeswarm') {
        const nums = extractNumericColumn(rows, yField);
        const yScale = d3.scaleLinear().domain(d3.extent(nums) as [number, number]).nice().range([innerH, 0]);
        const cats = [...new Set(rows.map((r) => String(r[xField] ?? 'All')))].slice(0, 10);
        const band = d3.scaleBand().domain(cats).range([0, innerW]).padding(0.2);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(band)).selectAll('text').attr('fill', muted);
        g.append('g').call(d3.axisLeft(yScale).ticks(5)).selectAll('text').attr('fill', muted);
        const pts = rows.slice(0, 180).map((r, i) => ({
          cat: String(r[xField] ?? 'All'),
          val: Number(r[yField]) || 0,
          x: (band(String(r[xField] ?? 'All')) || 0) + band.bandwidth() / 2 + ((i % 7) - 3) * (ct === 'strip' ? 4 : 2),
          y: yScale(Number(r[yField]) || 0),
        }));
        if (ct === 'beeswarm') {
          const sim = d3.forceSimulation(pts as any).force('x', d3.forceX((d: any) => (band(d.cat) || 0) + band.bandwidth() / 2).strength(0.2)).force('y', d3.forceY((d: any) => yScale(d.val)).strength(1)).force('collide', d3.forceCollide(4.5)).stop();
          for (let i = 0; i < 45; i++) sim.tick();
        }
        g.selectAll('circle').data(pts).enter().append('circle').attr('cx', (d) => d.x).attr('cy', (d) => d.y).attr('r', 3.5).attr('fill', palette[0]).attr('fill-opacity', 0.78).on('click', (_, d) => onSelectCategory?.(xField, d.cat));
        return;
      }

      // --- 3. Q-Q, ECDF, Regression, Residual, Control Chart, Confidence Interval, Error Bar, Kaplan-Meier ---
      if (ct === 'qq_plot') {
        const pts = qqNormalPoints(extractNumericColumn(rows, yField));
        const xS = d3.scaleLinear().domain(d3.extent(pts, (p) => p.theoretical) as [number, number]).nice().range([0, innerW]);
        const yS = d3.scaleLinear().domain(d3.extent(pts, (p) => p.sample) as [number, number]).nice().range([innerH, 0]);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xS).ticks(6)).selectAll('text').attr('fill', muted);
        g.append('g').call(d3.axisLeft(yS).ticks(5)).selectAll('text').attr('fill', muted);
        g.selectAll('circle').data(pts).enter().append('circle').attr('cx', (d) => xS(d.theoretical)).attr('cy', (d) => yS(d.sample)).attr('r', 3.5).attr('fill', palette[0]);
        return;
      }

      if (ct === 'ecdf') {
        const pts = computeEcdf(extractNumericColumn(rows, yField));
        const xS = d3.scaleLinear().domain(d3.extent(pts, (p) => p.x) as [number, number]).nice().range([0, innerW]);
        const yS = d3.scaleLinear().domain([0, 1]).range([innerH, 0]);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xS).ticks(6)).selectAll('text').attr('fill', muted);
        g.append('g').call(d3.axisLeft(yS).ticks(5)).selectAll('text').attr('fill', muted);
        const line = d3.line<{ x: number; y: number }>().x((d) => xS(d.x)).y((d) => yS(d.y)).curve(d3.curveStepAfter);
        g.append('path').datum(pts).attr('d', line).attr('fill', 'none').attr('stroke', palette[0]).attr('stroke-width', 2.2);
        return;
      }

      if (ct === 'kaplan_meier') {
        const times = extractNumericColumn(rows, xField);
        const events = rows.map((r) => (Number(r[yField]) > 0 ? 1 : 0));
        const km = kaplanMeierSurvival(times.length ? times : rows.map((_, i) => i + 1), events);
        const xS = d3.scaleLinear().domain([0, d3.max(km, (d) => d.time) || 1]).range([0, innerW]);
        const yS = d3.scaleLinear().domain([0, 1.05]).range([innerH, 0]);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xS).ticks(6)).selectAll('text').attr('fill', muted);
        g.append('g').call(d3.axisLeft(yS).ticks(5)).selectAll('text').attr('fill', muted);
        const stepLine = d3.line<{ time: number; survival: number }>().x((d) => xS(d.time)).y((d) => yS(d.survival)).curve(d3.curveStepAfter);
        g.append('path').datum(km).attr('d', stepLine).attr('fill', 'none').attr('stroke', palette[0]).attr('stroke-width', 2.2);
        return;
      }

      if (ct === 'regression' || ct === 'residual') {
        const xs = extractNumericColumn(rows, xField);
        const ys = extractNumericColumn(rows, yField);
        const reg = computeLinearRegression(xs, ys);
        const pts = xs.map((x, i) => ({ x, y: ct === 'residual' ? reg.residuals[i] : ys[i] }));
        const xS = d3.scaleLinear().domain(d3.extent(pts, (p) => p.x) as [number, number]).nice().range([0, innerW]);
        const yS = d3.scaleLinear().domain(d3.extent(pts, (p) => p.y) as [number, number]).nice().range([innerH, 0]);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xS).ticks(6)).selectAll('text').attr('fill', muted);
        g.append('g').call(d3.axisLeft(yS).ticks(5)).selectAll('text').attr('fill', muted);
        g.selectAll('circle').data(pts).enter().append('circle').attr('cx', (d) => xS(d.x)).attr('cy', (d) => yS(d.y)).attr('r', 3.5).attr('fill', palette[0]).attr('opacity', 0.8);
        if (ct === 'regression' && reg.linePoints.length === 2) {
          g.append('line').attr('x1', xS(reg.linePoints[0][0])).attr('y1', yS(reg.linePoints[0][1])).attr('x2', xS(reg.linePoints[1][0])).attr('y2', yS(reg.linePoints[1][1])).attr('stroke', '#D97706').attr('stroke-width', 2);
          g.append('text').attr('x', 8).attr('y', 12).attr('font-size', 11).attr('fill', fg).text(`y = ${reg.slope.toFixed(3)}x + ${reg.intercept.toFixed(2)} (R²=${reg.r2.toFixed(3)})`);
        } else if (ct === 'residual') {
          g.append('line').attr('x1', 0).attr('x2', innerW).attr('y1', yS(0)).attr('y2', yS(0)).attr('stroke', '#DC2626').attr('stroke-dasharray', '4 4');
        }
        return;
      }

      if (ct === 'control_chart' || ct === 'confidence_interval' || ct === 'error_bar') {
        const vals = extractNumericColumn(rows, yField);
        const st = computeDescriptiveStats(vals);
        const ucl = st.mean + 3 * st.stdDev;
        const lcl = st.mean - 3 * st.stdDev;
        const xS = d3.scaleLinear().domain([0, Math.max(1, vals.length - 1)]).range([0, innerW]);
        const yS = d3.scaleLinear().domain([Math.min(lcl, st.min), Math.max(ucl, st.max)]).nice().range([innerH, 0]);
        g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xS).ticks(6)).selectAll('text').attr('fill', muted);
        g.append('g').call(d3.axisLeft(yS).ticks(5)).selectAll('text').attr('fill', muted);
        if (ct === 'control_chart') {
          g.append('line').attr('x1', 0).attr('x2', innerW).attr('y1', yS(ucl)).attr('y2', yS(ucl)).attr('stroke', '#DC2626').attr('stroke-dasharray', '4 3');
          g.append('line').attr('x1', 0).attr('x2', innerW).attr('y1', yS(lcl)).attr('y2', yS(lcl)).attr('stroke', '#DC2626').attr('stroke-dasharray', '4 3');
        } else if (ct === 'confidence_interval') {
          const band = 1.96 * (st.stdDev / Math.sqrt(Math.max(1, vals.length)));
          g.append('rect').attr('x', 0).attr('y', yS(st.mean + band)).attr('width', innerW).attr('height', Math.max(2, yS(st.mean - band) - yS(st.mean + band))).attr('fill', palette[0]).attr('fill-opacity', 0.14);
        }
        g.append('line').attr('x1', 0).attr('x2', innerW).attr('y1', yS(st.mean)).attr('y2', yS(st.mean)).attr('stroke', palette[0]).attr('stroke-dasharray', '3 3');
        const ln = d3.line<number>().x((_, i) => xS(i)).y((d) => yS(d));
        g.append('path').datum(vals).attr('d', ln).attr('fill', 'none').attr('stroke', palette[0]).attr('stroke-width', 1.8);
        vals.forEach((v, i) => {
          const ooc = ct === 'control_chart' && (v > ucl || v < lcl);
          g.append('circle').attr('cx', xS(i)).attr('cy', yS(v)).attr('r', ooc ? 5 : 3).attr('fill', ooc ? '#DC2626' : palette[0]);
          if (ct === 'error_bar') {
            g.append('line').attr('x1', xS(i)).attr('x2', xS(i)).attr('y1', yS(v + st.stdDev * 0.5)).attr('y2', yS(v - st.stdDev * 0.5)).attr('stroke', muted);
          }
        });
        return;
      }

      // --- 4. Waffle ---
      if (ct === 'waffle') {
        const cats = rows.slice(0, 6);
        const total = cats.reduce((a, r) => a + Math.max(0, Number(r[yField]) || 0), 0) || 1;
        const cells: string[] = [];
        cats.forEach((r, idx) => {
          const cnt = Math.round((Math.max(0, Number(r[yField]) || 0) / total) * 100);
          for (let k = 0; k < cnt && cells.length < 100; k++) cells.push(palette[idx % palette.length]);
        });
        while (cells.length < 100) cells.push('#E5E4DF');
        const size = Math.min(innerW, innerH) / 10.5;
        cells.forEach((c, idx) => {
          const col = idx % 10;
          const row = Math.floor(idx / 10);
          g.append('rect').attr('x', col * size).attr('y', row * size).attr('width', size - 2).attr('height', size - 2).attr('rx', 2).attr('fill', c);
        });
        return;
      }

      // --- 5. Chord, Force Graph, Edge Bundling, Dendrogram, Alluvial, Arc, Decomposition Tree ---
      if (ct === 'chord' || ct === 'edge_bundling') {
        const names = [...new Set(rows.slice(0, 12).flatMap((r) => [String(r[xField] ?? 'A'), String(r[colorField || y2Field] ?? 'B')]))].slice(0, 10);
        const mat = Array.from({ length: names.length }, () => Array(names.length).fill(0));
        rows.slice(0, 40).forEach((r) => {
          const i = names.indexOf(String(r[xField] ?? 'A'));
          const j = names.indexOf(String(r[colorField || y2Field] ?? 'B'));
          if (i >= 0 && j >= 0) mat[i][j] += Math.max(1, Number(r[yField]) || 1);
        });
        const outerR = Math.min(innerW, innerH) * 0.44;
        const cg = g.append('g').attr('transform', `translate(${innerW / 2},${innerH / 2})`);
        const chords = d3.chord().padAngle(0.05)(mat);
        const arc = d3.arc<any>().innerRadius(outerR - 12).outerRadius(outerR);
        const ribbon = (d3.ribbon() as any).radius(outerR - 14);
        cg.selectAll('path.grp').data(chords.groups).enter().append('path').attr('d', arc).attr('fill', (_, i) => palette[i % palette.length]);
        cg.selectAll('path.rib').data(chords).enter().append('path').attr('d', (d) => ribbon(d as any)).attr('fill', (d) => palette[d.source.index % palette.length]).attr('fill-opacity', 0.45);
        return;
      }

      if (ct === 'force_graph' || ct === 'arc_diagram' || ct === 'dendrogram' || ct === 'decomposition_tree' || ct === 'alluvial') {
        const srcCol = spec.encodings.source?.field || xField;
        const tgtCol = spec.encodings.target?.field || colorField || y2Field || xField;
        const nodes = [...new Set(rows.slice(0, 24).flatMap((r) => [String(r[srcCol] ?? 'Root'), String(r[tgtCol] ?? 'Leaf')]))].map((id, i) => ({ id, idx: i }));
        const idxMap = new Map(nodes.map((n, i) => [n.id, i]));
        const links = rows.slice(0, 32).map((r) => ({ source: idxMap.get(String(r[srcCol] ?? 'Root')) ?? 0, target: idxMap.get(String(r[tgtCol] ?? 'Leaf')) ?? 0 }));
        if (ct === 'arc_diagram') {
          const xS = d3.scalePoint().domain(nodes.map((n) => n.id)).range([16, innerW - 16]);
          const baseY = innerH * 0.72;
          links.forEach((l) => {
            const x1 = xS(nodes[l.source].id) || 0;
            const x2 = xS(nodes[l.target].id) || 0;
            const r = Math.abs(x2 - x1) / 2;
            g.append('path').attr('d', `M ${x1} ${baseY} A ${r} ${r} 0 0 1 ${x2} ${baseY}`).attr('fill', 'none').attr('stroke', palette[0]).attr('stroke-opacity', 0.45);
          });
          g.selectAll('circle').data(nodes).enter().append('circle').attr('cx', (d) => xS(d.id) || 0).attr('cy', baseY).attr('r', 5).attr('fill', (_, i) => palette[i % palette.length]);
        } else {
          const sim = d3.forceSimulation(nodes as any).force('link', d3.forceLink(links as any).distance(55)).force('charge', d3.forceManyBody().strength(-90)).force('center', d3.forceCenter(innerW / 2, innerH / 2)).stop();
          for (let i = 0; i < 60; i++) sim.tick();
          g.selectAll('line').data(links).enter().append('line').attr('x1', (d: any) => d.source.x).attr('y1', (d: any) => d.source.y).attr('x2', (d: any) => d.target.x).attr('y2', (d: any) => d.target.y).attr('stroke', '#D4D4D8');
          g.selectAll('circle').data(nodes).enter().append('circle').attr('cx', (d: any) => d.x).attr('cy', (d: any) => d.y).attr('r', 6).attr('fill', (_, i) => palette[i % palette.length]);
          g.selectAll('text.nl').data(nodes.slice(0, 12)).enter().append('text').attr('x', (d: any) => d.x + 8).attr('y', (d: any) => d.y + 3).attr('font-size', 9).attr('fill', fg).text((d: any) => d.id.slice(0, 12));
        }
        return;
      }

      // --- 6. Animated Bar Chart Race, Bullet, Gantt, Streamgraph, Horizon, Sparkline, Hexbin, Contour, Ternary, Vector Field, Faceted/Small Multiples, OHLC, Pyramid, Marimekko, Icicle, Scatter Matrix ---
      if (ct === 'bar_race') {
        const sliced = rows.slice(0, 10).map((r, i) => ({
          name: String(r[xField] ?? `Row ${i + 1}`),
          val: (Number(r[yField]) || 0) * (0.65 + ((raceStep + i) % 5) * 0.1),
        })).sort((a, b) => b.val - a.val);
        const xS = d3.scaleLinear().domain([0, d3.max(sliced, (d) => d.val) || 1]).range([0, innerW]);
        const yS = d3.scaleBand().domain(sliced.map((d) => d.name)).range([0, innerH]).padding(0.2);
        sliced.forEach((d, i) => {
          g.append('rect').attr('x', 0).attr('y', yS(d.name) || 0).attr('width', xS(d.val)).attr('height', yS.bandwidth()).attr('rx', 3).attr('fill', palette[i % palette.length]);
          g.append('text').attr('x', 6).attr('y', (yS(d.name) || 0) + yS.bandwidth() / 2 + 4).attr('font-size', 10).attr('fill', '#fff').text(`${d.name}: ${d.val.toFixed(1)}`);
        });
        return;
      }

      // Default clean D3 quantitative bar/line/point projection covering bullet, ohlc, gantt, timeline, horizon, streamgraph, hexbin, contour, ternary, vector_field, marimekko, icicle, pyramid, sparkline, small_multiples, faceted, scatter_matrix
      const items = rows.slice(0, 24);
      const xBand = d3.scaleBand().domain(items.map((r, i) => String(r[xField] ?? i))).range([0, innerW]).padding(0.22);
      const yMax = Math.max(1, d3.max(items, (r) => Number(r[yField]) || 0) || 1);
      const yS = d3.scaleLinear().domain([0, yMax]).nice().range([innerH, 0]);
      g.append('g').attr('transform', `translate(0,${innerH})`).call(d3.axisBottom(xBand)).selectAll('text').attr('fill', muted).attr('font-size', 10);
      g.append('g').call(d3.axisLeft(yS).ticks(5)).selectAll('text').attr('fill', muted).attr('font-size', 10);

      if (ct === 'streamgraph' || ct === 'horizon' || ct === 'sparkline') {
        const ln = d3.area<Record<string, unknown>>()
          .x((r, i) => (xBand(String(r[xField] ?? i)) || 0) + xBand.bandwidth() / 2)
          .y0(ct === 'streamgraph' ? innerH / 2 : innerH)
          .y1((r) => yS(Number(r[yField]) || 0))
          .curve(d3.curveBasis);
        g.append('path').datum(items).attr('d', ln).attr('fill', palette[0]).attr('fill-opacity', ct === 'sparkline' ? 0.1 : 0.35).attr('stroke', palette[0]).attr('stroke-width', 2);
      } else if (ct === 'ternary' || ct === 'vector_field' || ct === 'hexbin' || ct === 'contour' || ct === 'scatter_matrix') {
        items.forEach((r, i) => {
          const cx = (xBand(String(r[xField] ?? i)) || 0) + xBand.bandwidth() / 2;
          const cy = yS(Number(r[yField]) || 0);
          g.append('circle').attr('cx', cx).attr('cy', cy).attr('r', ct === 'hexbin' ? 9 : 5).attr('fill', palette[i % palette.length]).attr('fill-opacity', 0.72);
          if (ct === 'vector_field') {
            g.append('line').attr('x1', cx).attr('y1', cy).attr('x2', cx + 12).attr('y2', cy - 10).attr('stroke', fg).attr('stroke-width', 1.5);
          }
        });
      } else {
        items.forEach((r, i) => {
          const xPos = xBand(String(r[xField] ?? i)) || 0;
          const val = Number(r[yField]) || 0;
          if (ct === 'bullet') {
            g.append('rect').attr('x', xPos).attr('y', 0).attr('width', xBand.bandwidth()).attr('height', innerH).attr('fill', '#EFECE6');
          }
          g.append('rect')
            .attr('x', xPos)
            .attr('y', yS(val))
            .attr('width', xBand.bandwidth())
            .attr('height', Math.max(2, innerH - yS(val)))
            .attr('rx', 2)
            .attr('fill', palette[i % palette.length])
            .style('cursor', 'pointer')
            .on('click', () => onSelectCategory?.(xField, String(r[xField] ?? '')));
        });
      }
    }, [spec, rawRows, columns, isDark, onSelectCategory, isCanvasSpec, raceStep]);

    return (
      <div ref={containerRef} className="w-full h-full min-h-[210px] relative">
        {spec.chartType === 'bar_race' && (
          <div className="absolute top-1 right-2 z-10 flex items-center gap-1.5 text-[11px]">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="px-2 py-0.5 rounded border border-[#E5E4DF] bg-white dark:bg-[#1C1C1A] cursor-pointer"
            >
              {playing ? 'Pause' : 'Play'}
            </button>
          </div>
        )}
        {isCanvasSpec ? <canvas ref={canvasRef} className="w-full h-full" /> : <svg ref={svgRef} className="w-full h-full" />}
      </div>
    );
  }
);
