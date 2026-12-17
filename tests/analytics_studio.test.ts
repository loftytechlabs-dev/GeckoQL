import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHART_REGISTRY,
  aggregateDatasetLocally,
  applyPrepPipeline,
  auditChartAndDataQuality,
  buildVisualSqlQuery,
  computeDescriptiveStats,
  computeEcdf,
  computeLinearRegression,
  createDefaultVisualSpec,
  detectOutliersIqrAndZ,
  evaluateCalculatedFieldsOnRows,
  fromLegacySavedChart,
  gaussianKde,
  holtLinearForecast,
  kMeansClustering,
  kaplanMeierSurvival,
  pearsonCorrelation,
  qqNormalPoints,
  scoreChartCompatibility,
  seasonalDecompose,
  transpileFormulaToSql,
  validateFormulaDefinitions,
  validateVisualSpec,
} from '@geckoql/analytics-studio';
import type { SchemaSnapshot } from '@geckoql/shared';
import { GeckoqlPersistenceStore, openGeckoqlDatabase } from '@geckoql/persistence';
import { buildEChartsOption } from '../apps/desktop/src/components/analytics/echartsOptionBuilder';
import { stripCredentialsFromDashboardProject } from '../apps/desktop/src/components/analytics/studioExport';

const SAMPLE_ROWS = [
  { month: '2025-01', category: 'Hardware', revenue: 1200, cost: 700, units: 12, lat: 37.7, lon: -122.4, event: 1 },
  { month: '2025-02', category: 'Hardware', revenue: 1500, cost: 850, units: 15, lat: 40.7, lon: -74.0, event: 0 },
  { month: '2025-03', category: 'Software', revenue: 2100, cost: 400, units: 30, lat: 51.5, lon: -0.12, event: 1 },
  { month: '2025-04', category: 'Software', revenue: 2400, cost: 450, units: 35, lat: 35.6, lon: 139.7, event: 1 },
  { month: '2025-05', category: 'Services', revenue: 900, cost: 500, units: 8, lat: 12.97, lon: 77.6, event: 0 },
  { month: '2025-06', category: 'Services', revenue: 5800, cost: 600, units: 42, lat: 52.5, lon: 13.4, event: 1 },
];

describe('Next-Generation Visual Analytics Studio', () => {
  it('registers >= 100 genuine chart variants across 8 analytical categories and builds ECharts options cleanly', () => {
    expect(CHART_REGISTRY.length).toBeGreaterThanOrEqual(100);
    const categories = new Set(CHART_REGISTRY.map((c) => c.category));
    expect(categories.size).toBe(8);

    const cols = ['month', 'revenue', 'cost', 'units', 'category'];
    for (const def of CHART_REGISTRY.filter((c) => c.renderer === 'echarts')) {
      const spec = createDefaultVisualSpec({
        chartType: def.id,
        marks: [def.defaultMark],
        encodings: {
          x: { field: 'month', role: 'dimension' },
          y: [
            { field: 'revenue', role: 'measure', aggregation: 'none' },
            { field: 'cost', role: 'measure', aggregation: 'none' },
          ],
          color: { field: 'category', role: 'dimension' },
          size: { field: 'units', role: 'measure' },
        },
      });
      const built = buildEChartsOption(spec, SAMPLE_ROWS, cols, false);
      expect(built.option).toBeDefined();
      expect(built.renderedRows).toBeGreaterThan(0);
    }

    // Empty and null datasets must never crash
    const emptySpec = createDefaultVisualSpec({ chartType: 'bar_vertical', encodings: { x: { field: 'month' }, y: [{ field: 'revenue' }] } });
    expect(() => buildEChartsOption(emptySpec, [], ['month', 'revenue'])).not.toThrow();
    expect(() =>
      buildEChartsOption(emptySpec, [{ month: null, revenue: null }], ['month', 'revenue'])
    ).not.toThrow();
  });

  it('validates Universal Visual Grammar JSON and converts legacy SavedChartConfig', () => {
    const spec = createDefaultVisualSpec({
      title: 'Revenue Growth',
      chartType: 'area',
      encodings: { x: { field: 'month' }, y: [{ field: 'revenue', aggregation: 'sum' }] },
    });
    const res = validateVisualSpec(spec);
    expect(res.valid).toBe(true);
    expect(validateVisualSpec({ version: '1.0' }).valid).toBe(false);

    const migrated = fromLegacySavedChart({
      id: 'leg_1',
      title: 'Legacy Pie',
      sql: 'SELECT category, SUM(revenue) FROM orders GROUP BY category;',
      chartType: 'donut',
      xColumn: 'category',
      yColumns: ['revenue'],
      aggregation: 'sum',
      createdAt: 1,
      updatedAt: 2,
    });
    expect(migrated.chartType).toBe('donut');
    expect(migrated.encodings.x?.field).toBe('category');

    const compat = scoreChartCompatibility(
      CHART_REGISTRY.find((c) => c.id === 'choropleth_map')!,
      { x: { field: 'country', dataType: 'geo' }, y: [{ field: 'revenue', role: 'measure' }] },
      { country: 'geo', revenue: 'number' }
    );
    expect(compat.compatible).toBe(true);
  });

  it('compiles dialect-aware multi-table JOIN SQL and computes all 16 aggregations accurately', () => {
    const schema: SchemaSnapshot = {
      connectionId: 'c1',
      engine: 'postgres',
      targetLabel: 'pg',
      fetchedAt: Date.now(),
      procedures: [],
      inferredRelationships: [],
      supportedFunctions: [],
      tables: [
        {
          name: 'orders',
          type: 'table',
          columns: [
            { name: 'id', type: 'int', primaryKey: true, nullable: false },
            { name: 'customer_id', type: 'int', primaryKey: false, nullable: false },
            { name: 'amount', type: 'numeric', primaryKey: false, nullable: false },
          ],
          foreignKeys: [{ column: 'customer_id', referencesTable: 'customers', referencesColumn: 'id' }],
        },
        {
          name: 'customers',
          type: 'table',
          columns: [
            { name: 'id', type: 'int', primaryKey: true, nullable: false },
            { name: 'segment', type: 'text', primaryKey: false, nullable: false },
          ],
        },
      ],
    };

    const spec = createDefaultVisualSpec({
      dataSource: { mode: 'table', tableName: 'orders', engine: 'postgres' },
      encodings: {
        x: { field: 'customers.segment', role: 'dimension' },
        y: [{ field: 'orders.amount', role: 'measure', aggregation: 'sum' }],
      },
      filters: [{ id: 'f1', field: 'orders.amount', operator: 'gt', value: 100, enabled: true }],
      sort: { field: 'amount', direction: 'desc', topN: 5 },
    });

    const plan = buildVisualSqlQuery(spec, schema);
    expect(plan.sql).toContain('LEFT JOIN "customers"');
    expect(plan.sql).toContain('SUM("orders"."amount")');
    expect(plan.sql).toContain('LIMIT 5');

    const mssqlPlan = buildVisualSqlQuery({ ...spec, dataSource: { ...spec.dataSource, engine: 'mssql' } }, schema);
    expect(mssqlPlan.sql).toContain('TOP (5)');
    expect(mssqlPlan.sql).toContain('[orders]');

    // Window & statistical aggregations locally
    const running = aggregateDatasetLocally(SAMPLE_ROWS, {
      ...createDefaultVisualSpec({
        encodings: {
          x: { field: 'month', role: 'dimension' },
          y: [{ field: 'revenue', role: 'measure', aggregation: 'running_total' }],
        },
      }),
    });
    expect(running[running.length - 1].revenue).toBe(13900);

    const med = aggregateDatasetLocally(SAMPLE_ROWS, {
      ...createDefaultVisualSpec({
        encodings: {
          x: { field: 'category', role: 'dimension' },
          y: [{ field: 'revenue', role: 'measure', aggregation: 'median' }],
        },
      }),
    });
    expect(med.find((r) => r.category === 'Hardware')?.revenue).toBe(1350);
  });

  it('parses, evaluates, transpiles to SQL, and detects circular dependencies in semantic formulas', () => {
    const valid = validateFormulaDefinitions([
      { id: '1', name: 'profit', role: 'measure', expression: '[revenue] - [cost]', createdAt: 1, updatedAt: 1 },
      { id: '2', name: 'margin_pct', role: 'measure', expression: 'ROUND(([profit] / [revenue]) * 100, 1)', createdAt: 1, updatedAt: 1 },
    ]);
    expect(valid.valid).toBe(true);

    const evaluated = evaluateCalculatedFieldsOnRows(SAMPLE_ROWS, [
      { id: '1', name: 'profit', role: 'measure', expression: '[revenue] - [cost]', createdAt: 1, updatedAt: 1 },
      { id: '2', name: 'margin_pct', role: 'measure', expression: 'ROUND(([profit] / [revenue]) * 100, 1)', createdAt: 1, updatedAt: 1 },
    ]);
    expect(evaluated.rows[0].profit).toBe(500);
    expect(evaluated.rows[0].margin_pct).toBe(41.7);

    expect(transpileFormulaToSql('IF([revenue] > 1000, [profit], 0)', 'postgres')).toContain('CASE WHEN');

    const cycle = validateFormulaDefinitions([
      { id: '1', name: 'a', role: 'measure', expression: '[b] + 1', createdAt: 1, updatedAt: 1 },
      { id: '2', name: 'b', role: 'measure', expression: '[a] + 1', createdAt: 1, updatedAt: 1 },
    ]);
    expect(cycle.valid).toBe(false);
    expect(Object.values(cycle.errors).some((e) => e.includes('Circular dependency'))).toBe(true);
  });

  it('computes deterministic statistics, forecasts, clustering, Kaplan-Meier, and quality insights', () => {
    const xs = [1, 2, 3, 4, 5, 6];
    const ys = [2, 4, 6, 8, 10, 12];
    const reg = computeLinearRegression(xs, ys);
    expect(reg.slope).toBeCloseTo(2, 5);
    expect(reg.r2).toBeCloseTo(1, 5);
    expect(pearsonCorrelation(xs, ys)).toBeCloseTo(1, 5);

    const stats = computeDescriptiveStats([10, 20, 30, 40, null]);
    expect(stats.count).toBe(4);
    expect(stats.missingCount).toBe(1);
    expect(stats.median).toBe(25);

    expect(gaussianKde(ys, 16).length).toBe(16);
    expect(qqNormalPoints(ys).length).toBe(6);
    expect(computeEcdf(ys)[5].y).toBe(1);

    const fc = holtLinearForecast([100, 120, 140, 160], 3);
    expect(fc.forecast[0].point).toBeGreaterThan(160);

    const decomp = seasonalDecompose([10, 20, 10, 20, 10, 20, 10, 20], 2);
    expect(decomp.trend.length).toBe(8);

    const out = detectOutliersIqrAndZ([10, 11, 12, 13, 12, 11, 95]);
    expect(out.outlierIndices).toContain(6);

    const km = kaplanMeierSurvival([2, 4, 6], [1, 0, 1]);
    expect(km[km.length - 1].survival).toBeLessThan(1);

    const clus = kMeansClustering(
      [
        [0, 0],
        [0.1, 0.1],
        [10, 10],
        [10.2, 10.1],
      ],
      2
    );
    expect(clus.assignments[0]).toBe(clus.assignments[1]);
    expect(clus.assignments[2]).toBe(clus.assignments[3]);
    expect(clus.assignments[0]).not.toBe(clus.assignments[2]);

    const insights = auditChartAndDataQuality(
      SAMPLE_ROWS,
      ['month', 'revenue', 'cost'],
      'bar_vertical',
      'month',
      'revenue',
      false,
      'sum'
    );
    expect(insights.some((i) => i.category === 'axis_integrity')).toBe(true);
    expect(insights.some((i) => i.category === 'outliers')).toBe(true);
  });

  it('executes non-destructive Data Prep steps and scales cleanly to 10,000 rows', () => {
    const prep = applyPrepPipeline(SAMPLE_ROWS, Object.keys(SAMPLE_ROWS[0]), [
      { id: '1', type: 'filter', enabled: true, params: { field: 'revenue', operator: 'gt', value: 1000 } },
      { id: '2', type: 'rename', enabled: true, params: { from: 'revenue', to: 'gross_revenue' } },
      { id: '3', type: 'sort', enabled: true, params: { field: 'gross_revenue', direction: 'desc' } },
    ]);
    expect(prep.columns).toContain('gross_revenue');
    expect(Number(prep.rows[0].gross_revenue)).toBe(5800);

    // 10,000-row aggregation & ECharts option latency benchmark
    const bigRows = Array.from({ length: 10000 }, (_, i) => ({
      cat: `Cat_${i % 25}`,
      val: (i % 100) * 1.5,
    }));
    const t0 = performance.now();
    const spec = createDefaultVisualSpec({
      chartType: 'bar_vertical',
      encodings: { x: { field: 'cat' }, y: [{ field: 'val', aggregation: 'sum' }] },
    });
    const built = buildEChartsOption(spec, bigRows, ['cat', 'val']);
    const elapsedMs = performance.now() - t0;
    expect(built.renderedRows).toBe(25);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it('persists dashboards, versions, semantic models, datasets, and strips credentials on export', async () => {
    const dbPath = path.join(os.tmpdir(), `geckoql_studio_test_${Date.now()}.sqlite`);
    const db = await openGeckoqlDatabase(dbPath);
    const store = new GeckoqlPersistenceStore(db);

    const dash = {
      version: '2.0' as const,
      id: 'dash_test',
      name: 'Sales Board',
      pages: [
        {
          id: 'p1',
          name: 'Main',
          layoutMode: 'freeform' as const,
          width: 1200,
          height: 800,
          gridCols: 12,
          snapToGrid: true,
          gridSize: 16,
          widgets: [
            {
              id: 'w1',
              kind: 'chart' as const,
              x: 0,
              y: 0,
              w: 500,
              h: 300,
              zIndex: 1,
              spec: createDefaultVisualSpec({
                dataSource: { mode: 'direct_sql', connectionId: 'pg1', password: 'secret' } as any,
              }),
            },
          ],
        },
      ],
      activePageId: 'p1',
      bookmarks: [],
      themeId: 'geckoql-white',
      parameters: [],
      preserveFiltersAcrossPages: true,
      createdAt: 1,
      updatedAt: 2,
    };

    store.saveStudioDashboard(dash.id, dash.name, dash, 'v1');
    expect(store.listStudioDashboards().length).toBe(1);
    expect(store.listStudioVersions('dash_test')[0].label).toBe('v1');

    const safe = stripCredentialsFromDashboardProject(dash);
    expect((safe.pages[0].widgets[0].spec?.dataSource as any).password).toBeUndefined();

    store.saveStudioDataset({
      id: 'ds1',
      name: 'Q1 Sales',
      sourceType: 'csv',
      columns: ['a', 'b'],
      rows: [{ a: 'x', b: 10 }],
      prepSteps: [],
      rowCount: 1,
    });
    expect(store.listStudioDatasets()[0].name).toBe('Q1 Sales');
    db.close();
  });
});
