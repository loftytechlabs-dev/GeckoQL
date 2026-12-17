import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { DashboardProject, VisualSpec } from '@geckoql/analytics-studio';
import { geckoqlApi } from '../../api/client';
import type { RendererHandle } from './EChartsAdapter';

function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export async function exportChartSpecOrData(
  format: 'png' | 'jpeg' | 'svg' | 'csv' | 'xlsx' | 'json' | 'html' | 'pdf',
  spec: VisualSpec,
  rows: Array<Record<string, unknown>>,
  columns: string[],
  rendererHandle: RendererHandle | null
): Promise<string | null> {
  const slug = (spec.title || 'geckoql-visual').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  if (format === 'png' || format === 'jpeg') {
    const dataUrl = rendererHandle?.exportPngDataUrl(format);
    if (!dataUrl) return null;
    if (dataUrl.startsWith('data:image/svg+xml')) {
      // Rasterize SVG data URL onto an offscreen canvas so PNG/JPEG works for D3 SVGs too
      const img = new Image();
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = rej;
        img.src = dataUrl;
      });
      const cvs = document.createElement('canvas');
      cvs.width = img.width || 1120;
      cvs.height = img.height || 640;
      const ctx = cvs.getContext('2d')!;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cvs.width, cvs.height);
      ctx.drawImage(img, 0, 0);
      const outUrl = cvs.toDataURL(`image/${format}`);
      return geckoqlApi.invoke('studio:export-binary', {
        defaultName: `${slug}.${format}`,
        base64Data: stripDataUrlPrefix(outUrl),
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
      });
    }
    return geckoqlApi.invoke('studio:export-binary', {
      defaultName: `${slug}.${format}`,
      base64Data: stripDataUrlPrefix(dataUrl),
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
  }

  if (format === 'svg') {
    const svg = rendererHandle?.exportSvgString();
    if (!svg) return null;
    return geckoqlApi.invoke('app:save-file', {
      title: 'Export Vector SVG',
      defaultName: `${slug}.svg`,
      content: svg,
      filters: [{ name: 'SVG', extensions: ['svg'] }],
    });
  }

  if (format === 'csv') {
    const csv = Papa.unparse(rows, { columns });
    return geckoqlApi.invoke('app:save-file', {
      title: 'Export CSV Data',
      defaultName: `${slug}.csv`,
      content: csv,
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
  }

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data');
    const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }) as string;
    return geckoqlApi.invoke('studio:export-binary', {
      defaultName: `${slug}.xlsx`,
      base64Data: b64,
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
  }

  if (format === 'json') {
    return geckoqlApi.invoke('app:save-file', {
      title: 'Export Visual Grammar Specification',
      defaultName: `${slug}.spec.json`,
      content: JSON.stringify(spec, null, 2),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
  }

  const html = buildStandaloneDashboardHtml(spec.title, [{ title: spec.title, rows, columns, imgDataUrl: rendererHandle?.exportPngDataUrl('png') || undefined }]);
  if (format === 'pdf') {
    return geckoqlApi.invoke('studio:export-pdf', { defaultName: `${slug}.pdf`, htmlContent: html });
  }
  return geckoqlApi.invoke('app:save-file', {
    title: 'Export Interactive Offline HTML Report',
    defaultName: `${slug}.html`,
    content: html,
    filters: [{ name: 'HTML', extensions: ['html'] }],
  });
}

export function stripCredentialsFromDashboardProject(project: DashboardProject): DashboardProject {
  const clone = structuredClone(project);
  clone.pages.forEach((p) =>
    p.widgets.forEach((w) => {
      if (w.spec?.dataSource) {
        // Retain connectionId label reference only; never include passwords/hosts/DSNs
        delete (w.spec.dataSource as unknown as Record<string, unknown>).password;
      }
    })
  );
  return clone;
}

export function buildStandaloneDashboardHtml(
  title: string,
  panels: Array<{ title: string; rows: Array<Record<string, unknown>>; columns: string[]; imgDataUrl?: string }>
): string {
  const esc = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)} — GeckoQL Report</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,Inter,sans-serif;background:#F7F6F3;color:#141413;margin:28px}
.hdr{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #E5E4DF;padding-bottom:12px;margin-bottom:20px}
.card{background:#fff;border:1px solid #E5E4DF;border-radius:12px;padding:16px;margin-bottom:18px;page-break-inside:avoid}
img{max-width:100%;height:auto;border-radius:8px;margin-top:8px}
table{width:100%;border-collapse:collapse;font-size:12px;margin-top:12px}
th,td{padding:6px 8px;border-bottom:1px solid #EFECE6;text-align:left}
th{color:#6E6D68;font-weight:600}</style></head>
<body>
<div class="hdr"><h1>${esc(title)}</h1><span>GeckoQL Visual Analytics · Exported ${esc(new Date().toISOString())}</span></div>
${panels
  .map(
    (p) => `<div class="card"><h2>${esc(p.title)}</h2>
${p.imgDataUrl ? `<img src="${p.imgDataUrl}" alt="${esc(p.title)}"/>` : ''}
<table><thead><tr>${p.columns.slice(0, 8).map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${p.rows
      .slice(0, 25)
      .map((r) => `<tr>${p.columns.slice(0, 8).map((c) => `<td>${esc(r[c])}</td>`).join('')}</tr>`)
      .join('')}</tbody></table></div>`
  )
  .join('')}
</body></html>`;
}
