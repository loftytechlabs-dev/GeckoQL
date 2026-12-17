import React, { useState } from 'react';
import { LayoutGrid, Plus, Sliders, Sparkles, Trash2 } from 'lucide-react';
import {
  CHART_REGISTRY,
  PALETTES,
  getChartDefinition,
  type AggregationType,
  type ConditionalRule,
  type FieldMapping,
  type StatisticalOverlay,
  type VisualSpec,
} from '@geckoql/analytics-studio';
import type { DragFieldPayload } from './StudioDataExplorer';

interface StudioInspectorProps {
  spec: VisualSpec | null;
  availableColumns: string[];
  onChangeSpec: (next: VisualSpec) => void;
  onOpenGallery: () => void;
  onSaveBrandTheme: () => void;
}

const AGG_OPTIONS: Array<{ value: AggregationType; label: string }> = [
  { value: 'none', label: 'Raw (None)' },
  { value: 'sum', label: 'SUM' },
  { value: 'avg', label: 'AVG' },
  { value: 'count', label: 'COUNT' },
  { value: 'count_distinct', label: 'COUNT DISTINCT' },
  { value: 'min', label: 'MIN' },
  { value: 'max', label: 'MAX' },
  { value: 'median', label: 'MEDIAN' },
  { value: 'percentile_90', label: 'P90' },
  { value: 'percentile_95', label: 'P95' },
  { value: 'stddev', label: 'STDDEV' },
  { value: 'variance', label: 'VARIANCE' },
  { value: 'running_total', label: 'Running Total' },
  { value: 'moving_avg', label: 'Moving Avg' },
  { value: 'rank', label: 'Rank' },
  { value: 'pct_total', label: '% of Total' },
  { value: 'period_diff', label: 'Period Diff' },
];

export const StudioInspector: React.FC<StudioInspectorProps> = ({
  spec,
  availableColumns,
  onChangeSpec,
  onOpenGallery,
  onSaveBrandTheme,
}) => {
  const [tab, setTab] = useState<'fields' | 'style'>('fields');

  if (!spec) {
    return (
      <aside className="h-full p-4 bg-[#FAF9F6] dark:bg-[#111110] text-xs text-[#6E6D68] flex items-center justify-center text-center">
        Select a chart widget on the canvas to configure encodings, aggregations, overlays, and styling.
      </aside>
    );
  }

  const def = getChartDefinition(spec.chartType);

  const handleDropWell = (
    e: React.DragEvent,
    well: 'x' | 'y' | 'y2' | 'color' | 'size' | 'group' | 'rowFacet' | 'colFacet' | 'filter'
  ) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/x-geckoql-field');
    if (!raw) return;
    const payload = JSON.parse(raw) as DragFieldPayload;
    const next = structuredClone(spec);
    if (payload.tableName && !next.dataSource.tableName) {
      next.dataSource.tableName = payload.tableName;
    }
    const mapping: FieldMapping = {
      field: payload.field,
      role: payload.role,
      dataType: payload.dataType,
      aggregation: payload.role === 'measure' ? 'sum' : 'none',
    };
    if (well === 'x') next.encodings.x = mapping;
    else if (well === 'color') next.encodings.color = mapping;
    else if (well === 'size') next.encodings.size = mapping;
    else if (well === 'group') next.encodings.group = mapping;
    else if (well === 'rowFacet') next.encodings.rowFacet = mapping;
    else if (well === 'colFacet') next.encodings.colFacet = mapping;
    else if (well === 'y') next.encodings.y = [...(next.encodings.y || []), mapping];
    else if (well === 'y2') next.encodings.y2 = [...(next.encodings.y2 || []), mapping];
    else if (well === 'filter') {
      next.filters.push({
        id: `flt_${Date.now()}`,
        field: payload.field,
        operator: 'not_null',
        enabled: true,
      });
    }
    onChangeSpec(next);
  };

  const allowDrop = (e: React.DragEvent) => e.preventDefault();

  return (
    <aside className="h-full flex flex-col bg-[#FAF9F6] dark:bg-[#111110] text-xs overflow-hidden">
      {/* Header + Subtabs */}
      <div className="p-3 border-b border-[#E5E4DF] dark:border-[#252522] space-y-2 shrink-0">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[11px] uppercase tracking-wider text-[#6E6D68]">
            <Sliders className="w-3.5 h-3.5 text-[#107E57]" /> Visual Inspector
          </div>
        </div>

        <div className="flex gap-1 bg-[#EFECE6] dark:bg-[#1B1B18] p-0.5 rounded-lg">
          {(['fields', 'style'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`flex-1 py-1 rounded-md text-[11px] font-medium capitalize cursor-pointer ${
                tab === t ? 'bg-white dark:bg-[#141413] shadow-xs' : 'text-[#6E6D68]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {tab === 'fields' && (
          <>
            {/* Chart Title & Type */}
            <div className="space-y-1.5">
              <label className="text-[10.5px] text-[#6E6D68]">Chart Title</label>
              <input
                value={spec.title}
                onChange={(e) => onChangeSpec({ ...spec, title: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#161614] outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[10.5px] text-[#6E6D68]">Chart Type ({def.renderer})</label>
                <button
                  type="button"
                  onClick={onOpenGallery}
                  className="text-[11px] text-[#107E57] font-medium inline-flex items-center gap-1 hover:underline cursor-pointer"
                >
                  <LayoutGrid className="w-3 h-3" /> All 120 Charts
                </button>
              </div>
              <select
                value={spec.chartType}
                onChange={(e) => {
                  const chosen = getChartDefinition(e.target.value);
                  onChangeSpec({ ...spec, chartType: chosen.id, marks: [chosen.defaultMark] });
                }}
                className="w-full px-2 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-white dark:bg-[#161614]"
              >
                {CHART_REGISTRY.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.category})
                  </option>
                ))}
              </select>
            </div>

            {/* X-Axis Encoding Well */}
            <div
              onDragOver={allowDrop}
              onDrop={(e) => handleDropWell(e, 'x')}
              className="p-2 rounded-lg border border-dashed border-[#D8D6CE] dark:border-[#2E2E2A] bg-white dark:bg-[#161614] space-y-1.5"
            >
              <div className="flex justify-between text-[10.5px] text-[#6E6D68]">
                <span>X-Axis / Category</span>
                {spec.encodings.x && (
                  <button
                    type="button"
                    onClick={() => onChangeSpec({ ...spec, encodings: { ...spec.encodings, x: undefined } })}
                    className="text-red-600 text-[10px] cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <select
                value={spec.encodings.x?.field || ''}
                onChange={(e) =>
                  onChangeSpec({
                    ...spec,
                    encodings: {
                      ...spec.encodings,
                      x: e.target.value ? { field: e.target.value, role: 'dimension' } : undefined,
                    },
                  })
                }
                className="w-full px-2 py-1 rounded border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#1A1A18] font-mono text-[11px]"
              >
                <option value="">Drop field or select...</option>
                {availableColumns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              {spec.encodings.x && (
                <select
                  value={spec.encodings.x.timeGrain || 'raw'}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      encodings: {
                        ...spec.encodings,
                        x: { ...spec.encodings.x!, timeGrain: e.target.value as FieldMapping['timeGrain'] },
                      },
                    })
                  }
                  className="w-full px-2 py-0.5 rounded border border-[#EFECE6] bg-white dark:bg-[#181816] text-[10.5px]"
                >
                  <option value="raw">Time Grain: Raw</option>
                  <option value="year">Year</option>
                  <option value="quarter">Quarter</option>
                  <option value="month">Month</option>
                  <option value="week">Week</option>
                  <option value="day">Day</option>
                </select>
              )}
            </div>

            {/* Y-Axis Measures & Aggregations */}
            <div
              onDragOver={allowDrop}
              onDrop={(e) => handleDropWell(e, 'y')}
              className="p-2 rounded-lg border border-dashed border-[#D8D6CE] dark:border-[#2E2E2A] bg-white dark:bg-[#161614] space-y-1.5"
            >
              <div className="flex items-center justify-between text-[10.5px] text-[#6E6D68]">
                <span>Y-Axis Measures</span>
                <button
                  type="button"
                  onClick={() => {
                    const fallback = availableColumns[1] || availableColumns[0] || '';
                    if (!fallback) return;
                    onChangeSpec({
                      ...spec,
                      encodings: {
                        ...spec.encodings,
                        y: [...(spec.encodings.y || []), { field: fallback, role: 'measure', aggregation: 'none' }],
                      },
                    });
                  }}
                  className="text-[#107E57] inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
              {(spec.encodings.y || []).map((ym, idx) => (
                <div key={`${ym.field}_${idx}`} className="flex gap-1 items-center">
                  <select
                    value={ym.field}
                    onChange={(e) => {
                      const nextY = [...(spec.encodings.y || [])];
                      nextY[idx] = { ...ym, field: e.target.value };
                      onChangeSpec({ ...spec, encodings: { ...spec.encodings, y: nextY } });
                    }}
                    className="flex-1 min-w-0 px-1.5 py-1 rounded border border-[#E5E4DF] bg-[#FAF9F6] dark:bg-[#1A1A18] font-mono text-[10.5px]"
                  >
                    {availableColumns.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <select
                    value={ym.aggregation || 'none'}
                    onChange={(e) => {
                      const nextY = [...(spec.encodings.y || [])];
                      nextY[idx] = { ...ym, aggregation: e.target.value as AggregationType };
                      onChangeSpec({ ...spec, encodings: { ...spec.encodings, y: nextY } });
                    }}
                    className="w-24 px-1 py-1 rounded border border-[#E5E4DF] bg-white dark:bg-[#181816] text-[10.5px]"
                  >
                    {AGG_OPTIONS.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const nextY = (spec.encodings.y || []).filter((_, i) => i !== idx);
                      onChangeSpec({ ...spec, encodings: { ...spec.encodings, y: nextY } });
                    }}
                    className="p-1 text-[#8C8B84] hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>

            {/* Color, Secondary Axis, Size, Sort & Filters */}
            <div className="grid grid-cols-2 gap-2">
              <div
                onDragOver={allowDrop}
                onDrop={(e) => handleDropWell(e, 'color')}
                className="p-2 rounded-lg border border-dashed border-[#D8D6CE] bg-white dark:bg-[#161614]"
              >
                <div className="text-[10px] text-[#6E6D68] mb-1">Color / Series</div>
                <select
                  value={spec.encodings.color?.field || ''}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      encodings: {
                        ...spec.encodings,
                        color: e.target.value ? { field: e.target.value, role: 'dimension' } : undefined,
                      },
                    })
                  }
                  className="w-full px-1.5 py-1 rounded border border-[#E5E4DF] bg-[#FAF9F6] font-mono text-[10.5px]"
                >
                  <option value="">None</option>
                  {availableColumns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div
                onDragOver={allowDrop}
                onDrop={(e) => handleDropWell(e, 'size')}
                className="p-2 rounded-lg border border-dashed border-[#D8D6CE] bg-white dark:bg-[#161614]"
              >
                <div className="text-[10px] text-[#6E6D68] mb-1">Size / Secondary</div>
                <select
                  value={spec.encodings.size?.field || ''}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      encodings: {
                        ...spec.encodings,
                        size: e.target.value ? { field: e.target.value, role: 'measure' } : undefined,
                      },
                    })
                  }
                  className="w-full px-1.5 py-1 rounded border border-[#E5E4DF] bg-[#FAF9F6] font-mono text-[10.5px]"
                >
                  <option value="">None</option>
                  {availableColumns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Sort & Top N */}
            <div className="p-2 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] space-y-1.5">
              <div className="text-[10.5px] text-[#6E6D68] font-medium">Sorting &amp; Top-N</div>
              <div className="flex gap-1.5">
                <select
                  value={spec.sort?.field || ''}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      sort: e.target.value
                        ? { field: e.target.value, direction: spec.sort?.direction || 'desc', topN: spec.sort?.topN }
                        : undefined,
                    })
                  }
                  className="flex-1 px-1.5 py-1 rounded border border-[#E5E4DF] bg-[#FAF9F6] font-mono text-[10.5px]"
                >
                  <option value="">Natural order</option>
                  {availableColumns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  value={spec.sort?.direction || 'desc'}
                  onChange={(e) =>
                    spec.sort &&
                    onChangeSpec({ ...spec, sort: { ...spec.sort, direction: e.target.value as 'asc' | 'desc' } })
                  }
                  className="w-16 px-1 py-1 rounded border border-[#E5E4DF] bg-white text-[10.5px]"
                >
                  <option value="desc">DESC</option>
                  <option value="asc">ASC</option>
                </select>
                <input
                  type="number"
                  min={1}
                  placeholder="Top N"
                  value={spec.sort?.topN ?? ''}
                  onChange={(e) => {
                    const n = e.target.value ? Number(e.target.value) : undefined;
                    const fld = spec.sort?.field || spec.encodings.y?.[0]?.field || availableColumns[0] || '';
                    if (!fld) return;
                    onChangeSpec({ ...spec, sort: { field: fld, direction: spec.sort?.direction || 'desc', topN: n } });
                  }}
                  className="w-16 px-1.5 py-1 rounded border border-[#E5E4DF] bg-white font-mono text-[10.5px]"
                />
              </div>
            </div>

            {/* Visual Filters */}
            <div
              onDragOver={allowDrop}
              onDrop={(e) => handleDropWell(e, 'filter')}
              className="p-2 rounded-lg border border-dashed border-[#D8D6CE] bg-white dark:bg-[#161614] space-y-1.5"
            >
              <div className="flex items-center justify-between text-[10.5px] text-[#6E6D68]">
                <span>Filters ({spec.filters.length})</span>
                <button
                  type="button"
                  onClick={() => {
                    if (!availableColumns[0]) return;
                    onChangeSpec({
                      ...spec,
                      filters: [
                        ...spec.filters,
                        { id: `f_${Date.now()}`, field: availableColumns[0], operator: 'not_null', enabled: true },
                      ],
                    });
                  }}
                  className="text-[#107E57] inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Filter
                </button>
              </div>
              {spec.filters.map((f, idx) => (
                <div key={f.id} className="flex gap-1 items-center">
                  <select
                    value={f.field}
                    onChange={(e) => {
                      const next = [...spec.filters];
                      next[idx] = { ...f, field: e.target.value };
                      onChangeSpec({ ...spec, filters: next });
                    }}
                    className="w-24 px-1 py-0.5 rounded border border-[#E5E4DF] font-mono text-[10px]"
                  >
                    {availableColumns.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <select
                    value={f.operator}
                    onChange={(e) => {
                      const next = [...spec.filters];
                      next[idx] = { ...f, operator: e.target.value as any };
                      onChangeSpec({ ...spec, filters: next });
                    }}
                    className="w-16 px-1 py-0.5 rounded border border-[#E5E4DF] text-[10px]"
                  >
                    <option value="not_null">!= null</option>
                    <option value="eq">=</option>
                    <option value="gt">&gt;</option>
                    <option value="lt">&lt;</option>
                    <option value="contains">~</option>
                  </select>
                  {f.operator !== 'not_null' && f.operator !== 'is_null' && (
                    <input
                      value={String(f.value ?? '')}
                      onChange={(e) => {
                        const next = [...spec.filters];
                        next[idx] = { ...f, value: e.target.value };
                        onChangeSpec({ ...spec, filters: next });
                      }}
                      className="flex-1 min-w-0 px-1.5 py-0.5 rounded border border-[#E5E4DF] text-[10px]"
                      placeholder="val"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSpec({ ...spec, filters: spec.filters.filter((x) => x.id !== f.id) })
                    }
                    className="text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        {tab === 'style' && (
          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex justify-between items-center">
                <label className="text-[10.5px] text-[#6E6D68]">Color Palette</label>
                <button type="button" onClick={onSaveBrandTheme} className="text-[10px] text-[#107E57] hover:underline cursor-pointer">
                  Save Brand Theme
                </button>
              </div>
              <select
                value={spec.formatting.paletteId}
                onChange={(e) =>
                  onChangeSpec({
                    ...spec,
                    formatting: { ...spec.formatting, paletteId: e.target.value as any },
                  })
                }
                className="w-full px-2 py-1.5 rounded-lg border border-[#E5E4DF] bg-white dark:bg-[#161614]"
              >
                {Object.entries(PALETTES).map(([id, p]) => (
                  <option key={id} value={id}>
                    {p.name} {p.colorblindSafe ? '(Colorblind-Safe)' : ''}
                  </option>
                ))}
              </select>
              <div className="flex gap-1 pt-1">
                {PALETTES[spec.formatting.paletteId].colors.map((c) => (
                  <span key={c} className="w-4 h-4 rounded-sm border border-black/10" style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {(
                [
                  ['showLegend', 'Show Legend'],
                  ['showDataLabels', 'Data Labels'],
                  ['showGridlines', 'Gridlines'],
                  ['zeroBaseline', 'Zero Baseline'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(spec.formatting[key])}
                    onChange={(e) =>
                      onChangeSpec({
                        ...spec,
                        formatting: { ...spec.formatting, [key]: e.target.checked },
                      })
                    }
                    className="accent-[#107E57]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10.5px] text-[#6E6D68]">
                Line Width ({spec.formatting.lineThickness}px)
                <input
                  type="range"
                  min={1}
                  max={6}
                  value={spec.formatting.lineThickness}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      formatting: { ...spec.formatting, lineThickness: Number(e.target.value) },
                    })
                  }
                  className="w-full accent-[#107E57]"
                />
              </label>
              <label className="text-[10.5px] text-[#6E6D68]">
                Opacity ({Math.round(spec.formatting.opacity * 100)}%)
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={Math.round(spec.formatting.opacity * 100)}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      formatting: { ...spec.formatting, opacity: Number(e.target.value) / 100 },
                    })
                  }
                  className="w-full accent-[#107E57]"
                />
              </label>
            </div>

            {/* Statistical Overlays */}
            <div className="p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-medium">
                <span className="flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-[#107E57]" /> Statistical Overlays
                </span>
              </div>
              <div className="flex flex-wrap gap-1">
                {(['mean', 'median', 'linear_regression', 'moving_average'] as const).map((ovType) => {
                  const active = spec.statisticalOverlays.some((o) => o.type === ovType && o.enabled);
                  return (
                    <button
                      key={ovType}
                      type="button"
                      onClick={() => {
                        const existing = spec.statisticalOverlays.find((o) => o.type === ovType);
                        const nextList: StatisticalOverlay[] = existing
                          ? spec.statisticalOverlays.map((o) =>
                              o.type === ovType ? { ...o, enabled: !o.enabled } : o
                            )
                          : [
                              ...spec.statisticalOverlays,
                              { id: `ov_${ovType}`, type: ovType, enabled: true, windowSize: 3 },
                            ];
                        onChangeSpec({ ...spec, statisticalOverlays: nextList });
                      }}
                      className={`px-2 py-0.5 rounded border text-[10.5px] cursor-pointer ${
                        active ? 'border-[#107E57] bg-[#107E57]/10 text-[#107E57]' : 'border-[#E5E4DF] text-[#6E6D68]'
                      }`}
                    >
                      {ovType.replace('_', ' ')}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conditional Formatting Threshold */}
            <div className="p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] space-y-1.5">
              <div className="flex justify-between items-center text-[10.5px]">
                <span className="font-medium">Conditional Color Rules</span>
                <button
                  type="button"
                  onClick={() => {
                    const fld = spec.encodings.y?.[0]?.field || availableColumns[0] || '';
                    if (!fld) return;
                    const nextRule: ConditionalRule = {
                      id: `cf_${Date.now()}`,
                      field: fld,
                      operator: 'gt',
                      value: 100,
                      color: '#DC2626',
                    };
                    onChangeSpec({ ...spec, conditionalFormatting: [...spec.conditionalFormatting, nextRule] });
                  }}
                  className="text-[#107E57] cursor-pointer"
                >
                  + Rule
                </button>
              </div>
              {spec.conditionalFormatting.map((r, idx) => (
                <div key={r.id} className="flex items-center gap-1 text-[10px]">
                  <span className="truncate font-mono">{r.field} &gt;</span>
                  <input
                    type="number"
                    value={r.value}
                    onChange={(e) => {
                      const next = [...spec.conditionalFormatting];
                      next[idx] = { ...r, value: Number(e.target.value) };
                      onChangeSpec({ ...spec, conditionalFormatting: next });
                    }}
                    className="w-16 px-1 py-0.5 rounded border border-[#E5E4DF]"
                  />
                  <input
                    type="color"
                    value={r.color}
                    onChange={(e) => {
                      const next = [...spec.conditionalFormatting];
                      next[idx] = { ...r, color: e.target.value };
                      onChangeSpec({ ...spec, conditionalFormatting: next });
                    }}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSpec({
                        ...spec,
                        conditionalFormatting: spec.conditionalFormatting.filter((x) => x.id !== r.id),
                      })
                    }
                    className="text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>

            {/* Interactions */}
            <div className="p-2.5 rounded-lg border border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#161614] space-y-1.5 text-[11px]">
              <div className="font-medium text-[10.5px] text-[#6E6D68]">Interactions</div>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={spec.interactions.crossFilter}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      interactions: { ...spec.interactions, crossFilter: e.target.checked },
                    })
                  }
                  className="accent-[#107E57]"
                />
                <span>Cross-filter sibling widgets on click</span>
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={spec.interactions.zoomPan}
                  onChange={(e) =>
                    onChangeSpec({
                      ...spec,
                      interactions: { ...spec.interactions, zoomPan: e.target.checked },
                    })
                  }
                  className="accent-[#107E57]"
                />
                <span>Enable zoom &amp; pan</span>
              </label>
            </div>
          </div>
        )}

      </div>
    </aside>
  );
};
