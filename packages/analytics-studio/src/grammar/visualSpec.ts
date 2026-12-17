import { z } from 'zod';
import type { SavedChartConfig, SqlEngineType } from '@geckoql/shared';

export type FieldDataType = 'string' | 'number' | 'date' | 'boolean' | 'geo' | 'unknown';
export type FieldRole = 'dimension' | 'measure';

export type AggregationType =
  | 'none'
  | 'sum'
  | 'avg'
  | 'count'
  | 'count_distinct'
  | 'min'
  | 'max'
  | 'median'
  | 'percentile_90'
  | 'percentile_95'
  | 'stddev'
  | 'variance'
  | 'running_total'
  | 'moving_avg'
  | 'rank'
  | 'pct_total'
  | 'period_diff';

export type MarkType =
  | 'bar'
  | 'line'
  | 'area'
  | 'point'
  | 'rect'
  | 'arc'
  | 'text'
  | 'rule'
  | 'boxplot'
  | 'violin'
  | 'heatmap'
  | 'map'
  | 'graph'
  | 'surface3d'
  | 'kpi';

export type RendererEngine =
  | 'echarts'
  | 'd3-svg'
  | 'd3-canvas'
  | 'webgl-3d'
  | 'geo-canvas'
  | 'bi-widget';

export type ScaleType = 'linear' | 'log' | 'sqrt' | 'time' | 'band' | 'point' | 'sequential' | 'diverging';

export interface FieldMapping {
  field: string;
  label?: string;
  dataType?: FieldDataType;
  role?: FieldRole;
  aggregation?: AggregationType;
  binCount?: number;
  timeGrain?: 'year' | 'quarter' | 'month' | 'week' | 'day' | 'hour' | 'raw';
  format?: 'number' | 'currency' | 'percent' | 'compact' | 'date' | 'raw';
  currencyCode?: string;
  decimals?: number;
  formulaId?: string;
}

export interface VisualFilter {
  id: string;
  field: string;
  operator:
    | 'eq'
    | 'neq'
    | 'gt'
    | 'gte'
    | 'lt'
    | 'lte'
    | 'in'
    | 'not_in'
    | 'contains'
    | 'between'
    | 'is_null'
    | 'not_null';
  value?: unknown;
  valueTo?: unknown;
  values?: unknown[];
  enabled: boolean;
}

export interface VisualLayer {
  id: string;
  mark: MarkType;
  yField?: FieldMapping;
  color?: string;
  opacity?: number;
  lineWidth?: number;
  pointSize?: number;
  yAxisIndex?: 0 | 1;
}

export interface StatisticalOverlay {
  id: string;
  type: 'mean' | 'median' | 'linear_regression' | 'moving_average' | 'confidence_band' | 'control_limits' | 'forecast' | 'reference_line' | 'reference_band';
  enabled: boolean;
  label?: string;
  value?: number;
  valueTo?: number;
  windowSize?: number;
  horizon?: number;
  color?: string;
}

export interface ConditionalRule {
  id: string;
  field: string;
  operator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'between';
  value: number;
  valueTo?: number;
  color: string;
  backgroundColor?: string;
  label?: string;
}

export interface VisualAnnotation {
  id: string;
  text: string;
  xValue?: string | number;
  yValue?: number;
  color?: string;
}

export interface VisualTransformStep {
  id: string;
  type:
    | 'filter'
    | 'sort'
    | 'limit'
    | 'rename'
    | 'cast'
    | 'fill_null'
    | 'deduplicate'
    | 'aggregate'
    | 'pivot'
    | 'unpivot'
    | 'date_extract'
    | 'string_op'
    | 'numeric_op'
    | 'custom_calc';
  enabled: boolean;
  params: Record<string, unknown>;
}

export interface VisualEncodings {
  x?: FieldMapping;
  y?: FieldMapping[];
  y2?: FieldMapping[];
  color?: FieldMapping;
  size?: FieldMapping;
  shape?: FieldMapping;
  group?: FieldMapping;
  tooltip?: FieldMapping[];
  detail?: FieldMapping[];
  rowFacet?: FieldMapping;
  colFacet?: FieldMapping;
  animation?: FieldMapping;
  source?: FieldMapping;
  target?: FieldMapping;
  lat?: FieldMapping;
  lon?: FieldMapping;
}

export interface VisualFormatting {
  paletteId:
    | 'geckoql-editorial'
    | 'graphite-neutral'
    | 'ocean-sequential'
    | 'amber-diverging'
    | 'colorblind-okabe-ito'
    | 'viridis-scientific';
  customColors?: string[];
  fontFamily?: string;
  titleSize?: number;
  showLegend: boolean;
  legendPosition: 'top' | 'bottom' | 'left' | 'right';
  showDataLabels: boolean;
  showGridlines: boolean;
  showTooltip: boolean;
  barGapPct: number;
  lineThickness: number;
  pointSize: number;
  opacity: number;
  borderRadius: number;
  zeroBaseline: boolean;
  xScale?: ScaleType;
  yScale?: ScaleType;
  xAxisTitle?: string;
  yAxisTitle?: string;
  y2AxisTitle?: string;
  backgroundColor?: string;
  borderColor?: string;
}

export interface VisualInteractions {
  crossFilter: boolean;
  crossHighlight: boolean;
  drillHierarchy?: string[];
  brushMode: 'none' | 'x' | 'xy' | 'lasso';
  zoomPan: boolean;
  linkedWidgetIds?: string[];
}

export interface VisualDataSource {
  mode: 'direct_sql' | 'table' | 'dataset' | 'cached_extract' | 'duckdb';
  connectionId?: string;
  engine?: SqlEngineType;
  tableName?: string;
  sql?: string;
  datasetId?: string;
  datasetName?: string;
  refreshIntervalSec?: number;
  sampleLimit?: number;
}

export interface VisualSpec {
  version: '2.0';
  id: string;
  title: string;
  subtitle?: string;
  chartType: string;
  marks: MarkType[];
  dataSource: VisualDataSource;
  encodings: VisualEncodings;
  filters: VisualFilter[];
  transforms: VisualTransformStep[];
  layers: VisualLayer[];
  sort?: { field: string; direction: 'asc' | 'desc'; topN?: number };
  statisticalOverlays: StatisticalOverlay[];
  conditionalFormatting: ConditionalRule[];
  annotations: VisualAnnotation[];
  formatting: VisualFormatting;
  interactions: VisualInteractions;
  lineage?: {
    origin: 'studio' | 'compiler' | 'gallery' | 'drag_drop' | 'ai_gecko';
    naturalLanguagePrompt?: string;
    generatedSql?: string;
    createdAt: number;
    updatedAt: number;
  };
}

export interface CanvasWidgetItem {
  id: string;
  kind: 'chart' | 'kpi_block' | 'text' | 'filter_control' | 'date_range' | 'shape' | 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  zIndex: number;
  groupId?: string;
  locked?: boolean;
  hidden?: boolean;
  spec?: VisualSpec;
  widgetConfig?: {
    textContent?: string;
    fontSize?: number;
    filterField?: string;
    imageDataUrl?: string;
    shapeKind?: 'rect' | 'divider' | 'badge';
    backgroundColor?: string;
  };
}

export interface DashboardPage {
  id: string;
  name: string;
  layoutMode: 'freeform' | 'grid';
  width: number;
  height: number;
  gridCols: number;
  snapToGrid: boolean;
  gridSize: number;
  widgets: CanvasWidgetItem[];
}

export interface DashboardBookmark {
  id: string;
  name: string;
  pageId: string;
  activeFilters: Record<string, unknown[]>;
  parameters: Record<string, string | number>;
  createdAt: number;
}

export interface BrandTheme {
  id: string;
  name: string;
  background: string;
  surface: string;
  textPrimary: string;
  textMuted: string;
  border: string;
  accent: string;
  palette: string[];
  fontFamily: string;
}

export interface DashboardProject {
  version: '2.0';
  id: string;
  name: string;
  description?: string;
  pages: DashboardPage[];
  activePageId: string;
  bookmarks: DashboardBookmark[];
  themeId: string;
  parameters: Array<{ name: string; label: string; type: 'number' | 'string' | 'date'; value: string | number }>;
  preserveFiltersAcrossPages: boolean;
  createdAt: number;
  updatedAt: number;
}

export const FieldMappingSchema = z.object({
  field: z.string().min(1),
  label: z.string().optional(),
  dataType: z.enum(['string', 'number', 'date', 'boolean', 'geo', 'unknown']).optional(),
  role: z.enum(['dimension', 'measure']).optional(),
  aggregation: z
    .enum([
      'none',
      'sum',
      'avg',
      'count',
      'count_distinct',
      'min',
      'max',
      'median',
      'percentile_90',
      'percentile_95',
      'stddev',
      'variance',
      'running_total',
      'moving_avg',
      'rank',
      'pct_total',
      'period_diff',
    ])
    .optional(),
  binCount: z.number().int().min(2).max(200).optional(),
  timeGrain: z.enum(['year', 'quarter', 'month', 'week', 'day', 'hour', 'raw']).optional(),
  format: z.enum(['number', 'currency', 'percent', 'compact', 'date', 'raw']).optional(),
  currencyCode: z.string().optional(),
  decimals: z.number().int().min(0).max(8).optional(),
  formulaId: z.string().optional(),
});

export const VisualSpecSchema = z.object({
  version: z.literal('2.0'),
  id: z.string().min(1),
  title: z.string(),
  subtitle: z.string().optional(),
  chartType: z.string().min(1),
  marks: z.array(z.string()).min(1),
  dataSource: z.object({
    mode: z.enum(['direct_sql', 'table', 'dataset', 'cached_extract', 'duckdb']),
    connectionId: z.string().optional(),
    engine: z.string().optional(),
    tableName: z.string().optional(),
    sql: z.string().optional(),
    datasetId: z.string().optional(),
    datasetName: z.string().optional(),
    refreshIntervalSec: z.number().int().min(0).optional(),
    sampleLimit: z.number().int().min(1).max(200000).optional(),
  }),
  encodings: z.object({
    x: FieldMappingSchema.optional(),
    y: z.array(FieldMappingSchema).optional(),
    y2: z.array(FieldMappingSchema).optional(),
    color: FieldMappingSchema.optional(),
    size: FieldMappingSchema.optional(),
    shape: FieldMappingSchema.optional(),
    group: FieldMappingSchema.optional(),
    tooltip: z.array(FieldMappingSchema).optional(),
    detail: z.array(FieldMappingSchema).optional(),
    rowFacet: FieldMappingSchema.optional(),
    colFacet: FieldMappingSchema.optional(),
    animation: FieldMappingSchema.optional(),
    source: FieldMappingSchema.optional(),
    target: FieldMappingSchema.optional(),
    lat: FieldMappingSchema.optional(),
    lon: FieldMappingSchema.optional(),
  }),
  filters: z.array(z.any()),
  transforms: z.array(z.any()),
  layers: z.array(z.any()),
  sort: z
    .object({
      field: z.string(),
      direction: z.enum(['asc', 'desc']),
      topN: z.number().int().positive().optional(),
    })
    .optional(),
  statisticalOverlays: z.array(z.any()),
  conditionalFormatting: z.array(z.any()),
  annotations: z.array(z.any()),
  formatting: z.object({
    paletteId: z.enum([
      'geckoql-editorial',
      'graphite-neutral',
      'ocean-sequential',
      'amber-diverging',
      'colorblind-okabe-ito',
      'viridis-scientific',
    ]),
    customColors: z.array(z.string()).optional(),
    fontFamily: z.string().optional(),
    titleSize: z.number().optional(),
    showLegend: z.boolean(),
    legendPosition: z.enum(['top', 'bottom', 'left', 'right']),
    showDataLabels: z.boolean(),
    showGridlines: z.boolean(),
    showTooltip: z.boolean(),
    barGapPct: z.number(),
    lineThickness: z.number(),
    pointSize: z.number(),
    opacity: z.number(),
    borderRadius: z.number(),
    zeroBaseline: z.boolean(),
    xScale: z.string().optional(),
    yScale: z.string().optional(),
    xAxisTitle: z.string().optional(),
    yAxisTitle: z.string().optional(),
    y2AxisTitle: z.string().optional(),
    backgroundColor: z.string().optional(),
    borderColor: z.string().optional(),
  }),
  interactions: z.object({
    crossFilter: z.boolean(),
    crossHighlight: z.boolean(),
    drillHierarchy: z.array(z.string()).optional(),
    brushMode: z.enum(['none', 'x', 'xy', 'lasso']),
    zoomPan: z.boolean(),
    linkedWidgetIds: z.array(z.string()).optional(),
  }),
  lineage: z.any().optional(),
});

export const PALETTES: Record<VisualFormatting['paletteId'], { name: string; colors: string[]; colorblindSafe: boolean }> = {
  'geckoql-editorial': {
    name: 'GeckoQL Graphite & Emerald',
    colors: ['#107E57', '#262624', '#4B5563', '#0D9488', '#D97706', '#6B7280', '#059669', '#9CA3AF'],
    colorblindSafe: false,
  },
  'graphite-neutral': {
    name: 'Monochrome Precision',
    colors: ['#141413', '#3F3F46', '#71717A', '#A1A1AA', '#107E57', '#52525B', '#D4D4D8'],
    colorblindSafe: true,
  },
  'ocean-sequential': {
    name: 'Sequential Teal Slate',
    colors: ['#0F4C5C', '#1D6A7B', '#2A8899', '#4CA7B4', '#79C4CE', '#AEE0E6'],
    colorblindSafe: true,
  },
  'amber-diverging': {
    name: 'Diverging Emerald–Amber',
    colors: ['#107E57', '#34A87F', '#86CBB1', '#D6D3CD', '#F3B76B', '#D97706', '#9A3412'],
    colorblindSafe: true,
  },
  'colorblind-okabe-ito': {
    name: 'Okabe–Ito Accessible',
    colors: ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#56B4E9', '#CC79A7', '#F0E442', '#141413'],
    colorblindSafe: true,
  },
  'viridis-scientific': {
    name: 'Scientific Sequential',
    colors: ['#0B3954', '#087E8B', '#2FA87E', '#7BC96F', '#C7DF55', '#F4E842'],
    colorblindSafe: true,
  },
};

export const BRAND_THEMES: BrandTheme[] = [
  {
    id: 'geckoql-white',
    name: 'GeckoQL Crisp White',
    background: '#F7F6F3',
    surface: '#FFFFFF',
    textPrimary: '#141413',
    textMuted: '#6E6D68',
    border: '#E5E4DF',
    accent: '#107E57',
    palette: PALETTES['geckoql-editorial'].colors,
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    id: 'editorial-paper',
    name: 'Warm Ivory Report',
    background: '#FAF8F4',
    surface: '#FFFDF9',
    textPrimary: '#1C1B18',
    textMuted: '#727067',
    border: '#E6E2D8',
    accent: '#0F766E',
    palette: PALETTES['ocean-sequential'].colors,
    fontFamily: 'Georgia, Cambria, serif',
  },
  {
    id: 'executive-slate',
    name: 'Executive Graphite',
    background: '#111211',
    surface: '#181917',
    textPrimary: '#F4F4F2',
    textMuted: '#A1A19A',
    border: '#2B2B27',
    accent: '#10B981',
    palette: PALETTES['colorblind-okabe-ito'].colors,
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
  },
];

export function createDefaultFormatting(): VisualFormatting {
  return {
    paletteId: 'geckoql-editorial',
    showLegend: true,
    legendPosition: 'top',
    showDataLabels: false,
    showGridlines: true,
    showTooltip: true,
    barGapPct: 24,
    lineThickness: 2,
    pointSize: 6,
    opacity: 0.9,
    borderRadius: 4,
    zeroBaseline: true,
  };
}

export function createDefaultVisualSpec(overrides: Partial<VisualSpec> = {}): VisualSpec {
  const now = Date.now();
  return {
    version: '2.0',
    id: overrides.id || `spec_${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: overrides.title || 'Untitled Visualization',
    subtitle: overrides.subtitle,
    chartType: overrides.chartType || 'bar_vertical',
    marks: overrides.marks || ['bar'],
    dataSource: overrides.dataSource || { mode: 'direct_sql', sql: '' },
    encodings: overrides.encodings || {},
    filters: overrides.filters || [],
    transforms: overrides.transforms || [],
    layers: overrides.layers || [],
    sort: overrides.sort,
    statisticalOverlays: overrides.statisticalOverlays || [],
    conditionalFormatting: overrides.conditionalFormatting || [],
    annotations: overrides.annotations || [],
    formatting: overrides.formatting || createDefaultFormatting(),
    interactions: overrides.interactions || {
      crossFilter: true,
      crossHighlight: true,
      brushMode: 'none',
      zoomPan: true,
    },
    lineage: overrides.lineage || {
      origin: 'studio',
      createdAt: now,
      updatedAt: now,
    },
  };
}

export function validateVisualSpec(raw: unknown): { valid: boolean; spec?: VisualSpec; errors: string[] } {
  const res = VisualSpecSchema.safeParse(raw);
  if (res.success) {
    return { valid: true, spec: res.data as VisualSpec, errors: [] };
  }
  return {
    valid: false,
    errors: res.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
  };
}

export function fromLegacySavedChart(legacy: SavedChartConfig): VisualSpec {
  const mapType: Record<SavedChartConfig['chartType'], string> = {
    bar: 'bar_vertical',
    line: 'line',
    area: 'area',
    scatter: 'scatter',
    histogram: 'histogram',
    pie: 'pie',
    donut: 'donut',
    heatmap: 'heatmap',
    kpi: 'kpi',
    pivot: 'pivot_table',
  };
  return createDefaultVisualSpec({
    id: legacy.id,
    title: legacy.title,
    chartType: mapType[legacy.chartType] || 'bar_vertical',
    dataSource: {
      mode: 'direct_sql',
      connectionId: legacy.connectionId,
      sql: legacy.sql,
    },
    encodings: {
      x: legacy.xColumn ? { field: legacy.xColumn, role: 'dimension' } : undefined,
      y: (legacy.yColumns || []).map((f) => ({
        field: f,
        role: 'measure',
        aggregation: legacy.aggregation || 'none',
      })),
    },
    lineage: {
      origin: 'studio',
      generatedSql: legacy.sql,
      createdAt: legacy.createdAt,
      updatedAt: legacy.updatedAt,
    },
  });
}
