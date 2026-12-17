import React, { useImperativeHandle, useMemo } from 'react';
import {
  PALETTES,
  aggregateDatasetLocally,
  computeDescriptiveStats,
  extractNumericColumn,
  type VisualSpec,
} from '@geckoql/analytics-studio';
import type { RendererHandle } from './EChartsAdapter';

interface BiWidgetAdapterProps {
  spec: VisualSpec;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  onSelectCategory?: (field: string, value: string) => void;
}

export const BiWidgetAdapter = React.forwardRef<RendererHandle, BiWidgetAdapterProps>(
  ({ spec, rows: rawRows, columns, onSelectCategory }, ref) => {
    useImperativeHandle(ref, () => ({
      exportPngDataUrl: () => null,
      exportSvgString: () => null,
    }));

    const rows = useMemo(() => aggregateDatasetLocally(rawRows, spec), [rawRows, spec]);
    const xField = spec.encodings.x?.field || columns[0] || '';
    const yField = spec.encodings.y?.[0]?.label || spec.encodings.y?.[0]?.field || columns[1] || columns[0] || '';
    const palette = PALETTES[spec.formatting.paletteId]?.colors || PALETTES['geckoql-editorial'].colors;
    const accent = palette[0];
    const ct = spec.chartType;

    if (rows.length === 0) {
      return <div className="h-full flex items-center justify-center text-xs text-[#6E6D68]">No query records available.</div>;
    }

    if (ct === 'kpi' || ct === 'multi_kpi') {
      const yList = (spec.encodings.y?.length ? spec.encodings.y : [{ field: yField }]).slice(0, ct === 'kpi' ? 1 : 4);
      return (
        <div className="h-full flex items-center justify-center p-3">
          <div className={`grid gap-4 w-full ${yList.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {yList.map((yf) => {
              const fname = yf.label || yf.field;
              const nums = extractNumericColumn(rows, fname);
              const stats = computeDescriptiveStats(nums);
              const val = nums.length === 1 ? nums[0] : nums.reduce((a, b) => a + b, 0);
              return (
                <div key={fname} className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-[#1A1A18] border border-[#E5E4DF] dark:border-[#262623]">
                  <div className="text-[11px] font-mono text-[#6E6D68]">{fname}</div>
                  <div className="text-3xl font-semibold tracking-tight mt-1" style={{ color: accent }}>
                    {val.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </div>
                  <div className="text-[10px] text-[#6E6D68] mt-1 font-mono">
                    n={stats.count} · med={stats.median.toFixed(1)} · avg={stats.mean.toFixed(1)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    if (ct === 'progress' || ct === 'target_actual' || ct === 'variance_analysis' || ct === 'conversion_funnel') {
      const vals = rows.slice(0, 12).map((r) => Number(r[yField]) || 0);
      const maxV = Math.max(1, ...vals);
      const firstVal = Math.max(1, vals[0] || 1);
      return (
        <div className="h-full overflow-auto p-2 space-y-2 text-xs">
          {rows.slice(0, 12).map((r, i) => {
            const label = String(r[xField] ?? `Stage ${i + 1}`);
            const v = Number(r[yField]) || 0;
            const pct = ct === 'conversion_funnel' ? (v / firstVal) * 100 : (v / maxV) * 100;
            return (
              <div
                key={label + i}
                onClick={() => onSelectCategory?.(xField, label)}
                className="space-y-1 cursor-pointer"
              >
                <div className="flex justify-between">
                  <span className="font-medium truncate">{label}</span>
                  <span className="font-mono text-[#55544F]">
                    {v.toLocaleString()} ({pct.toFixed(1)}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#EFECE6] dark:bg-[#232320] overflow-hidden">
                  <div className="h-full rounded-full transition-all" style={{ width: `${Math.min(100, Math.max(3, pct))}%`, backgroundColor: accent }} />
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    // Pivot Table, Conditional Table, Scorecard, Cohort Analysis, Retention Matrix, RFM Segmentation, Interactive Matrix
    const displayCols = columns.slice(0, 10);
    const colMax: Record<string, number> = {};
    displayCols.forEach((c) => {
      const ns = extractNumericColumn(rows, c);
      if (ns.length) colMax[c] = Math.max(1, ...ns.map(Math.abs));
    });

    return (
      <div className="h-full overflow-auto text-xs border border-[#EFECE6] dark:border-[#242420] rounded-lg">
        <table className="w-full text-left border-collapse">
          <thead className="sticky top-0 bg-[#FAF9F6] dark:bg-[#181816] border-b border-[#E5E4DF] dark:border-[#262623]">
            <tr>
              {displayCols.map((c) => (
                <th key={c} className="py-1.5 px-2.5 font-medium text-[#6E6D68] font-mono text-[11px] whitespace-nowrap">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFECE6] dark:divide-[#20201D]">
            {rows.slice(0, 150).map((r, rIdx) => (
              <tr
                key={rIdx}
                onClick={() => onSelectCategory?.(xField, String(r[xField] ?? ''))}
                className="hover:bg-[#FAF9F6] dark:hover:bg-[#1C1C1A] cursor-pointer"
              >
                {displayCols.map((c) => {
                  const v = r[c];
                  const num = Number(v);
                  const isNum = v !== null && v !== '' && Number.isFinite(num);
                  const ratio = isNum && colMax[c] ? Math.min(1, Math.abs(num) / colMax[c]) : 0;
                  const heatBg =
                    (ct === 'cohort_analysis' || ct === 'retention_matrix' || ct === 'rfm_segmentation' || ct === 'conditional_table') && isNum
                      ? `rgba(16, 126, 87, ${(0.08 + ratio * 0.35).toFixed(2)})`
                      : undefined;
                  return (
                    <td
                      key={c}
                      style={{ backgroundColor: heatBg }}
                      className={`py-1.5 px-2.5 whitespace-nowrap ${isNum ? 'font-mono text-right' : ''}`}
                    >
                      {v === null || v === undefined ? <span className="italic text-[#8C8B84]">NULL</span> : String(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
);
