import type { FieldDataType, MarkType, RendererEngine, VisualEncodings } from '../grammar/visualSpec.js';

export type ChartCategory =
  | 'comparison'
  | 'timeseries'
  | 'composition'
  | 'statistical'
  | 'relationship'
  | 'geospatial'
  | 'business_intelligence'
  | 'scientific';

export type GalleryFilterTag =
  | 'comparison'
  | 'trends'
  | 'composition'
  | 'distribution'
  | 'relationships'
  | 'geographic'
  | 'statistical'
  | 'financial'
  | 'scientific'
  | 'business_intelligence';

export interface ChartDefinition {
  id: string;
  name: string;
  category: ChartCategory;
  galleryTags: GalleryFilterTag[];
  renderer: RendererEngine;
  defaultMark: MarkType;
  description: string;
  minDimensions: number;
  minMeasures: number;
  supportsTemporal?: boolean;
  supportsGeospatial?: boolean;
  supportsGraph?: boolean;
  supportsMultiSeries?: boolean;
  supportsSecondaryAxis?: boolean;
  supportsStatsOverlays: boolean;
  supportsExport: Array<'png' | 'jpeg' | 'svg' | 'csv' | 'xlsx' | 'json' | 'html'>;
  glyph: 'bars' | 'hbars' | 'line' | 'area' | 'pie' | 'scatter' | 'box' | 'heat' | 'map' | 'kpi' | 'flow' | 'cube' | 'polar' | 'table';
}

const ALL_EXPORTS: ChartDefinition['supportsExport'] = ['png', 'jpeg', 'svg', 'csv', 'xlsx', 'json', 'html'];

function def(
  id: string,
  name: string,
  category: ChartCategory,
  galleryTags: GalleryFilterTag[],
  renderer: RendererEngine,
  defaultMark: MarkType,
  glyph: ChartDefinition['glyph'],
  description: string,
  opts: Partial<ChartDefinition> = {}
): ChartDefinition {
  return {
    id,
    name,
    category,
    galleryTags,
    renderer,
    defaultMark,
    glyph,
    description,
    minDimensions: opts.minDimensions ?? 1,
    minMeasures: opts.minMeasures ?? 1,
    supportsStatsOverlays: opts.supportsStatsOverlays ?? true,
    supportsExport: ALL_EXPORTS,
    ...opts,
  };
}

export const CHART_REGISTRY: ChartDefinition[] = [
  // 1. Comparison charts (14)
  def('bar_vertical', 'Vertical Bar Chart', 'comparison', ['comparison'], 'echarts', 'bar', 'bars', 'Compare discrete categories vertically along an aligned quantitative scale.', { supportsMultiSeries: true }),
  def('bar_horizontal', 'Horizontal Bar Chart', 'comparison', ['comparison'], 'echarts', 'bar', 'hbars', 'Compare categories horizontally with generous space for long labels.', { supportsMultiSeries: true }),
  def('bar_grouped', 'Grouped Bar Chart', 'comparison', ['comparison'], 'echarts', 'bar', 'bars', 'Cluster multiple series side-by-side per category.', { supportsMultiSeries: true }),
  def('bar_stacked', 'Stacked Bar Chart', 'comparison', ['comparison', 'composition'], 'echarts', 'bar', 'bars', 'Show total magnitude and part breakdown across categories.', { supportsMultiSeries: true }),
  def('bar_stacked_100', '100% Stacked Bar Chart', 'comparison', ['comparison', 'composition'], 'echarts', 'bar', 'bars', 'Normalize each bar to 100% to emphasize relative shares.', { supportsMultiSeries: true }),
  def('diverging_bar', 'Diverging Bar Chart', 'comparison', ['comparison'], 'echarts', 'bar', 'hbars', 'Split positive and negative deviations cleanly from a central baseline.'),
  def('lollipop', 'Lollipop Chart', 'comparison', ['comparison'], 'echarts', 'point', 'bars', 'Minimal stem-and-dot visual reducing ink density for large ranked lists.'),
  def('dumbbell', 'Dumbbell Chart', 'comparison', ['comparison'], 'echarts', 'point', 'hbars', 'Compare before/after or low/high gaps between two measures per category.', { minMeasures: 2 }),
  def('bullet', 'Bullet Chart', 'comparison', ['comparison', 'business_intelligence'], 'd3-svg', 'bar', 'hbars', 'Compare actual value against qualitative thresholds and target marker.'),
  def('pareto', 'Pareto Chart', 'comparison', ['comparison', 'business_intelligence'], 'echarts', 'bar', 'bars', 'Combine descending category bars with a cumulative percentage curve.', { supportsSecondaryAxis: true }),
  def('population_pyramid', 'Population Pyramid', 'comparison', ['comparison', 'distribution'], 'echarts', 'bar', 'hbars', 'Opposing back-to-back horizontal distributions across cohorts.', { minMeasures: 2 }),
  def('tornado', 'Tornado Chart', 'comparison', ['comparison'], 'echarts', 'bar', 'hbars', 'Sensitivity impact comparison sorted widest to narrowest.'),
  def('cleveland_dot', 'Cleveland Dot Plot', 'comparison', ['comparison'], 'echarts', 'point', 'hbars', 'Precise quantitative dot alignment without zero-baseline bar clutter.'),
  def('waterfall', 'Waterfall Chart', 'comparison', ['comparison', 'financial'], 'echarts', 'bar', 'bars', 'Track cumulative sequential increases and decreases to final total.'),

  // 2. Time-series charts (17)
  def('line', 'Line Chart', 'timeseries', ['trends'], 'echarts', 'line', 'line', 'Track metric evolution over ordered time or continuous intervals.', { supportsTemporal: true }),
  def('multi_line', 'Multi-Series Line Chart', 'timeseries', ['trends', 'comparison'], 'echarts', 'line', 'line', 'Compare multiple temporal trajectories simultaneously.', { supportsTemporal: true, supportsMultiSeries: true }),
  def('step_line', 'Step Line Chart', 'timeseries', ['trends'], 'echarts', 'line', 'line', 'Display abrupt discrete state changes (pricing, inventory, rate tiers).', { supportsTemporal: true }),
  def('spline', 'Spline Chart', 'timeseries', ['trends'], 'echarts', 'line', 'line', 'Smooth continuous curve interpolation across temporal observations.', { supportsTemporal: true }),
  def('area', 'Area Chart', 'timeseries', ['trends'], 'echarts', 'area', 'area', 'Emphasize cumulative magnitude beneath a continuous trend.', { supportsTemporal: true }),
  def('stacked_area', 'Stacked Area Chart', 'timeseries', ['trends', 'composition'], 'echarts', 'area', 'area', 'Track cumulative part-to-whole totals over time.', { supportsTemporal: true, supportsMultiSeries: true }),
  def('normalized_area', 'Normalized Area Chart', 'timeseries', ['trends', 'composition'], 'echarts', 'area', 'area', 'Show percentage composition shifting across time periods.', { supportsTemporal: true, supportsMultiSeries: true }),
  def('streamgraph', 'Streamgraph', 'timeseries', ['trends', 'composition'], 'd3-svg', 'area', 'area', 'Centered organic flowing silhouettes for multi-category temporal trends.', { supportsTemporal: true, supportsMultiSeries: true }),
  def('sparkline', 'Sparkline Grid', 'timeseries', ['trends', 'business_intelligence'], 'd3-svg', 'line', 'line', 'High-density micro trend lines per series or category.', { supportsTemporal: true }),
  def('horizon', 'Horizon Chart', 'timeseries', ['trends', 'scientific'], 'd3-svg', 'area', 'area', 'Folded color bands maximizing vertical dynamic range in compact rows.', { supportsTemporal: true }),
  def('candlestick', 'Candlestick Chart', 'timeseries', ['trends', 'financial'], 'echarts', 'rect', 'bars', 'Financial open/high/low/close price action intervals.', { supportsTemporal: true, minMeasures: 1 }),
  def('ohlc', 'OHLC Bar Chart', 'timeseries', ['trends', 'financial'], 'd3-svg', 'rule', 'bars', 'Traditional open/high/low/close tick marks over trading intervals.', { supportsTemporal: true, minMeasures: 1 }),
  def('range_area', 'Range Area Chart', 'timeseries', ['trends', 'statistical'], 'echarts', 'area', 'area', 'Display min-max envelopes or upper/lower bands along time.', { supportsTemporal: true }),
  def('gantt', 'Gantt Chart', 'timeseries', ['trends', 'business_intelligence'], 'd3-svg', 'bar', 'hbars', 'Schedule tasks, start/end intervals, and duration spans.', { supportsTemporal: true }),
  def('timeline', 'Event Timeline Chart', 'timeseries', ['trends'], 'd3-svg', 'point', 'line', 'Chronological milestone markers aligned with metric values.', { supportsTemporal: true }),
  def('calendar_heatmap', 'Calendar Heatmap', 'timeseries', ['trends', 'distribution'], 'echarts', 'heatmap', 'heat', 'Daily calendar matrix highlighting temporal intensity patterns.', { supportsTemporal: true }),
  def('forecast', 'Forecast Chart', 'timeseries', ['trends', 'statistical'], 'echarts', 'line', 'line', 'Observed history extended with deterministic Holt linear forecast and CI bands.', { supportsTemporal: true }),

  // 3. Composition charts (12)
  def('pie', 'Pie Chart', 'composition', ['composition'], 'echarts', 'arc', 'pie', 'Show proportional shares of a single whole across few categories.', { supportsStatsOverlays: false }),
  def('donut', 'Donut Chart', 'composition', ['composition'], 'echarts', 'arc', 'pie', 'Ring composition with clear inner total callout.', { supportsStatsOverlays: false }),
  def('nested_donut', 'Nested Donut Chart', 'composition', ['composition'], 'echarts', 'arc', 'pie', 'Concentric inner/outer rings comparing two hierarchy levels.', { supportsStatsOverlays: false }),
  def('rose', 'Nightingale Rose Chart', 'composition', ['composition'], 'echarts', 'arc', 'polar', 'Polar radial area slices encoding values by radius.', { supportsStatsOverlays: false }),
  def('treemap', 'Treemap', 'composition', ['composition'], 'echarts', 'rect', 'heat', 'Nested area-proportional rectangles for hierarchical totals.', { supportsStatsOverlays: false }),
  def('sunburst', 'Sunburst Chart', 'composition', ['composition'], 'echarts', 'arc', 'pie', 'Multi-ring radial hierarchy showing parent-to-child shares.', { supportsStatsOverlays: false }),
  def('waffle', 'Waffle Chart', 'composition', ['composition'], 'd3-svg', 'rect', 'heat', '10x10 unit grid visualizing crisp percentage proportions.', { supportsStatsOverlays: false }),
  def('funnel', 'Funnel Chart', 'composition', ['composition', 'business_intelligence'], 'echarts', 'arc', 'bars', 'Progressive stage volumes illustrating stage-to-stage drop-off.', { supportsStatsOverlays: false }),
  def('pyramid', 'Pyramid Chart', 'composition', ['composition'], 'd3-svg', 'arc', 'bars', 'Proportional triangular hierarchy ordered from apex to base.', { supportsStatsOverlays: false }),
  def('marimekko', 'Marimekko Chart', 'composition', ['composition', 'comparison'], 'd3-svg', 'rect', 'bars', 'Variable-width stacked columns encoding both segment width and height.', { supportsMultiSeries: true }),
  def('icicle', 'Icicle Chart', 'composition', ['composition'], 'd3-svg', 'rect', 'hbars', 'Horizontal/vertical partition tree laying out hierarchical weights.'),
  def('radial_stacked_bar', 'Radial Stacked Bar Chart', 'composition', ['composition', 'comparison'], 'echarts', 'bar', 'polar', 'Circular stacked segments around radial axes.', { supportsMultiSeries: true }),

  // 4. Statistical charts (17)
  def('histogram', 'Histogram', 'statistical', ['statistical', 'distribution'], 'echarts', 'bar', 'bars', 'Frequency distribution across computed numeric bins.', { minDimensions: 0, minMeasures: 1 }),
  def('density', 'Density Plot (KDE)', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'area', 'area', 'Gaussian kernel density estimation over continuous numeric values.', { minDimensions: 0, minMeasures: 1 }),
  def('boxplot', 'Box Plot', 'statistical', ['statistical', 'distribution'], 'echarts', 'boxplot', 'box', 'Five-number summary (min, Q1, median, Q3, max) and IQR outliers.', { minDimensions: 0, minMeasures: 1 }),
  def('violin', 'Violin Plot', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'violin', 'box', 'Symmetric KDE distribution combined with median and quartile markers.', { minDimensions: 0, minMeasures: 1 }),
  def('strip', 'Strip Plot', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'point', 'scatter', 'Individual raw observations plotted with subtle jitter by category.', { minDimensions: 0, minMeasures: 1 }),
  def('beeswarm', 'Beeswarm Plot', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'point', 'scatter', 'Non-overlapping collision-resolved points exposing distribution shape.', { minDimensions: 0, minMeasures: 1 }),
  def('ridgeline', 'Ridgeline Plot', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'area', 'area', 'Vertically offset overlapping KDE curves across categories.', { minDimensions: 1, minMeasures: 1 }),
  def('qq_plot', 'Q-Q Normal Plot', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'point', 'scatter', 'Compare sample quantiles against theoretical normal distribution quantiles.', { minDimensions: 0, minMeasures: 1 }),
  def('ecdf', 'ECDF Chart', 'statistical', ['statistical', 'distribution'], 'd3-svg', 'line', 'line', 'Exact empirical cumulative distribution step function without binning artifacts.', { minDimensions: 0, minMeasures: 1 }),
  def('error_bar', 'Error Bar Chart', 'statistical', ['statistical', 'comparison'], 'd3-svg', 'point', 'box', 'Category means with standard error or 95% confidence interval whiskers.'),
  def('control_chart', 'Control Chart (SPC)', 'statistical', ['statistical', 'trends'], 'd3-svg', 'line', 'line', 'Process control sequence with mean, +3sigma UCL, and -3sigma LCL bounds.'),
  def('confidence_interval', 'Confidence Interval Chart', 'statistical', ['statistical', 'trends'], 'd3-svg', 'area', 'line', 'Grouped mean estimates surrounded by computed 95% confidence envelopes.'),
  def('regression', 'Regression Plot', 'statistical', ['statistical', 'relationships'], 'd3-svg', 'point', 'scatter', 'OLS linear regression fit with R^2 equation and scatter observations.', { minDimensions: 0, minMeasures: 2 }),
  def('residual', 'Residual Plot', 'statistical', ['statistical'], 'd3-svg', 'point', 'scatter', 'OLS regression residuals plotted against fitted values around zero.', { minDimensions: 0, minMeasures: 2 }),
  def('scatter_matrix', 'Scatter Matrix (SPLOM)', 'statistical', ['statistical', 'relationships'], 'd3-svg', 'point', 'scatter', 'Pairwise scatter grid across multiple numeric measures.', { minDimensions: 0, minMeasures: 2 }),
  def('correlation_matrix', 'Correlation Matrix', 'statistical', ['statistical', 'relationships'], 'echarts', 'heatmap', 'heat', 'Pearson correlation heatmap across numeric columns.', { minDimensions: 0, minMeasures: 2 }),
  def('kaplan_meier', 'Kaplan–Meier Survival Curve', 'statistical', ['statistical', 'scientific'], 'd3-svg', 'line', 'line', 'Stepwise survival probability estimator S(t) over time/status.', { minDimensions: 0, minMeasures: 1 }),

  // 5. Relationship charts (16)
  def('scatter', 'Scatter Plot', 'relationship', ['relationships', 'distribution'], 'echarts', 'point', 'scatter', 'Explore bivariate covariance and clusters between two continuous metrics.', { minDimensions: 0, minMeasures: 2 }),
  def('bubble', 'Bubble Chart', 'relationship', ['relationships'], 'echarts', 'point', 'scatter', 'Encode a third quantitative variable via proportional point radius.', { minDimensions: 0, minMeasures: 2 }),
  def('hexbin', 'Hexbin Chart', 'relationship', ['relationships', 'distribution'], 'd3-svg', 'rect', 'heat', 'Hexagonal density binning for high-volume 2D scatter datasets.', { minDimensions: 0, minMeasures: 2 }),
  def('contour', 'Contour Density Plot', 'relationship', ['relationships', 'distribution'], 'd3-svg', 'area', 'heat', 'Isoline density contours summarizing 2D point concentrations.', { minDimensions: 0, minMeasures: 2 }),
  def('heatmap', 'Heatmap', 'relationship', ['relationships', 'comparison'], 'echarts', 'heatmap', 'heat', 'Two-dimensional matrix using perceptual color luminance for intensity.', { minDimensions: 1, minMeasures: 1 }),
  def('parallel_coordinates', 'Parallel Coordinates', 'relationship', ['relationships', 'scientific'], 'echarts', 'line', 'line', 'Compare high-dimensional numeric profiles across vertical axes.', { minDimensions: 0, minMeasures: 2 }),
  def('radar', 'Radar Chart', 'relationship', ['relationships', 'comparison'], 'echarts', 'line', 'polar', 'Compare multivariate profiles across radial equi-angular axes.', { supportsMultiSeries: true }),
  def('sankey', 'Sankey Diagram', 'relationship', ['relationships', 'composition'], 'echarts', 'graph', 'flow', 'Weighted directed flow between source and target nodes.', { supportsGraph: true }),
  def('alluvial', 'Alluvial Diagram', 'relationship', ['relationships'], 'd3-svg', 'graph', 'flow', 'Multi-stage categorical flow ribbons revealing pathway volumes.', { supportsGraph: true }),
  def('chord', 'Chord Diagram', 'relationship', ['relationships'], 'd3-svg', 'arc', 'polar', 'Circular bidirectional flow relationships among discrete groups.', { supportsGraph: true }),
  def('network_graph', 'Network Graph', 'relationship', ['relationships'], 'echarts', 'graph', 'flow', 'Node-link topology rendered cleanly in circular or structured coordinates.', { supportsGraph: true }),
  def('force_graph', 'Force-Directed Graph', 'relationship', ['relationships', 'scientific'], 'd3-svg', 'graph', 'flow', 'Physics force-simulation revealing clusters and hubs in relational data.', { supportsGraph: true }),
  def('arc_diagram', 'Arc Diagram', 'relationship', ['relationships'], 'd3-svg', 'graph', 'flow', '1D linear node arrangement linked by weighted semicircular arcs.', { supportsGraph: true }),
  def('hierarchical_tree', 'Hierarchical Tree', 'relationship', ['relationships'], 'echarts', 'graph', 'flow', 'Structured parent-child tree topology for organizational or taxonomic data.'),
  def('dendrogram', 'Dendrogram', 'relationship', ['relationships', 'scientific'], 'd3-svg', 'graph', 'flow', 'Agglomerative hierarchical clustering tree across records or groups.'),
  def('matrix_relationship', 'Adjacency Matrix', 'relationship', ['relationships'], 'echarts', 'heatmap', 'heat', 'Matrix grid representation of pairwise edge weights without link overlap.', { supportsGraph: true }),

  // 6. Geospatial charts (12)
  def('choropleth_map', 'Choropleth Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Color geographic regions using aggregated metric intensity.', { supportsGeospatial: true }),
  def('bubble_map', 'Proportional Bubble Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Scale geographic markers proportionally over world/regional projection.', { supportsGeospatial: true }),
  def('point_map', 'Geographic Point Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Plot individual latitude/longitude or named locations accurately.', { supportsGeospatial: true }),
  def('geo_heatmap', 'Geographic Heatmap', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Smooth spatial intensity field aggregated across coordinates.', { supportsGeospatial: true }),
  def('hex_map', 'Hexagonal Bin Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Aggregate spatial coordinates into uniform geographic hex bins.', { supportsGeospatial: true }),
  def('geo_density', 'Geographic Density Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Kernel-weighted spatial density contours across coordinates.', { supportsGeospatial: true }),
  def('flow_map', 'Origin-Destination Flow Map', 'geospatial', ['geographic', 'relationships'], 'geo-canvas', 'map', 'map', 'Curved flow arcs linking origin and destination geographic entities.', { supportsGeospatial: true }),
  def('route_map', 'Geographic Route Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Sequential connected path trajectories across ordered waypoints.', { supportsGeospatial: true }),
  def('geo_cluster', 'Geographic Cluster Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Spatial proximity clustering aggregating nearby coordinates with counts.', { supportsGeospatial: true }),
  def('symbol_map', 'Geographic Symbol Map', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Encode category shape and color across mapped locations.', { supportsGeospatial: true }),
  def('geojson_custom', 'Custom GeoJSON Layer', 'geospatial', ['geographic'], 'geo-canvas', 'map', 'map', 'Bind tabular rows directly to custom uploaded GeoJSON polygon features.', { supportsGeospatial: true }),
  def('geo_3d', '3D Extruded Geo View', 'geospatial', ['geographic', 'scientific'], 'geo-canvas', 'map', 'cube', 'Perspective tilted geographic projection with extruded 3D value pillars.', { supportsGeospatial: true }),

  // 7. Business intelligence visuals (16)
  def('kpi', 'KPI Indicator', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'kpi', 'kpi', 'Single high-clarity metric readout with aggregate summary and delta.', { minDimensions: 0, minMeasures: 1 }),
  def('multi_kpi', 'Multi-Metric KPI Strip', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'kpi', 'kpi', 'Compare multiple numeric KPIs side-by-side with Spark/Stat readouts.', { minDimensions: 0, minMeasures: 1 }),
  def('scorecard', 'Executive Scorecard', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'kpi', 'table', 'Row-wise category performance scorecard with inline status thresholds.'),
  def('gauge', 'Gauge Chart', 'business_intelligence', ['business_intelligence'], 'echarts', 'arc', 'polar', 'Radial progress meter against minimum/maximum targets.', { minDimensions: 0, minMeasures: 1 }),
  def('progress', 'Progress Indicator', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'bar', 'hbars', 'Clean horizontal progress meters against computed quota.', { minDimensions: 0, minMeasures: 1 }),
  def('target_actual', 'Target vs Actual', 'business_intelligence', ['business_intelligence', 'comparison'], 'bi-widget', 'bar', 'hbars', 'Compare realized values directly against target thresholds and attainment %.', { minMeasures: 1 }),
  def('decomposition_tree', 'Decomposition Tree', 'business_intelligence', ['business_intelligence', 'relationships'], 'd3-svg', 'graph', 'flow', 'Root-to-leaf metric breakdown across categorical dimensions.', { minDimensions: 1, minMeasures: 1 }),
  def('cohort_analysis', 'Cohort Analysis Grid', 'business_intelligence', ['business_intelligence', 'trends'], 'bi-widget', 'heatmap', 'heat', 'Group records by cohort dimension and track period progression.'),
  def('retention_matrix', 'Retention Matrix', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'heatmap', 'heat', 'Triangular retention percentage grid colored by retention intensity.'),
  def('rfm_segmentation', 'RFM Segmentation Matrix', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'rect', 'heat', 'Quantile-based customer/account value segmentation matrix.'),
  def('financial_waterfall', 'Financial P&L Waterfall', 'business_intelligence', ['business_intelligence', 'financial'], 'echarts', 'bar', 'bars', 'Revenue-to-net bridge highlighting positive and negative variances.', { supportsStatsOverlays: false }),
  def('pivot_table', 'Pivot Table', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'text', 'table', 'Cross-tabulated rows, columns, subtotals, and grand totals.'),
  def('interactive_matrix', 'Interactive Matrix', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'text', 'table', 'Expandable hierarchical dimension matrix with inline value bars.'),
  def('conditional_table', 'Conditional Formatting Table', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'text', 'table', 'Sortable table with threshold rules, heat cells, and null pills.'),
  def('variance_analysis', 'Variance Analysis', 'business_intelligence', ['business_intelligence', 'financial'], 'bi-widget', 'bar', 'hbars', 'Absolute and percentage variance bridge across categories.'),
  def('conversion_funnel', 'Conversion Funnel', 'business_intelligence', ['business_intelligence'], 'bi-widget', 'bar', 'bars', 'Stage-by-stage conversion volume, step retention, and overall rate.'),

  // 8. Scientific and advanced visuals (16)
  def('scatter_3d', '3D Scatter Plot', 'scientific', ['scientific', 'relationships'], 'webgl-3d', 'surface3d', 'cube', 'Interactive orbitable 3D scatter projection across X, Y, Z coordinates.', { minDimensions: 0, minMeasures: 2 }),
  def('surface_3d', '3D Surface Plot', 'scientific', ['scientific'], 'webgl-3d', 'surface3d', 'cube', 'Interpolated continuous 3D surface mesh colored by Z elevation.', { minDimensions: 0, minMeasures: 2 }),
  def('bar_3d', '3D Bar Chart', 'scientific', ['scientific', 'comparison'], 'webgl-3d', 'surface3d', 'cube', 'Isometric 3D extruded matrix bars for 2-dimension quantitative grids.'),
  def('wireframe_3d', '3D Wireframe Plot', 'scientific', ['scientific'], 'webgl-3d', 'surface3d', 'cube', '3D gridded wireframe mesh revealing curvature without occlusion.'),
  def('polar', 'Polar Coordinate Plot', 'scientific', ['scientific'], 'echarts', 'line', 'polar', 'Angular/radial quantitative projection for cyclical or directional data.'),
  def('ternary', 'Ternary Composition Plot', 'scientific', ['scientific', 'composition'], 'd3-svg', 'point', 'polar', 'Simplex triangle projecting three normalized shares summing to 100%.', { minDimensions: 0, minMeasures: 2 }),
  def('vector_field', 'Vector Field Visualization', 'scientific', ['scientific'], 'd3-svg', 'rule', 'scatter', 'Directional arrows scaled by local gradient or Delta magnitudes.', { minDimensions: 0, minMeasures: 2 }),
  def('spectrogram', 'Spectrogram Matrix', 'scientific', ['scientific'], 'd3-canvas', 'heatmap', 'heat', 'High-density time-frequency magnitude matrix rendered on Canvas.'),
  def('contour_surface', 'Topographic Contour Surface', 'scientific', ['scientific'], 'webgl-3d', 'surface3d', 'cube', '3D surface elevation paired with projected contour iso-bands.'),
  def('edge_bundling', 'Hierarchical Edge Bundling', 'scientific', ['scientific', 'relationships'], 'd3-svg', 'graph', 'polar', 'Circular radial hierarchy with bundled smooth adjacency curves.', { supportsGraph: true }),
  def('bar_race', 'Animated Bar Chart Race', 'scientific', ['scientific', 'comparison', 'trends'], 'd3-svg', 'bar', 'hbars', 'Playable temporal rank transition across ordered frames.'),
  def('small_multiples', 'Small Multiples Grid', 'scientific', ['scientific', 'comparison'], 'd3-svg', 'line', 'bars', 'Uniformly scaled trellis mini-charts partitioned by dimension.', { supportsMultiSeries: true }),
  def('faceted', 'Faceted Trellis Charts', 'scientific', ['scientific', 'comparison'], 'd3-svg', 'bar', 'bars', 'Row-and-column faceted panels comparing distributions per subgroup.', { supportsMultiSeries: true }),
  def('combination', 'Combination Chart', 'scientific', ['scientific', 'comparison'], 'echarts', 'bar', 'bars', 'Layer primary bar magnitudes with secondary line trend curves.', { supportsMultiSeries: true, supportsSecondaryAxis: true }),
  def('dual_axis', 'Dual-Axis Chart', 'scientific', ['scientific', 'trends'], 'echarts', 'line', 'line', 'Compare two metrics with different scales on left and right Y axes.', { supportsMultiSeries: true, supportsSecondaryAxis: true, minMeasures: 2 }),
  def('custom_layered', 'Custom Layered Grammar View', 'scientific', ['scientific'], 'echarts', 'bar', 'bars', 'Multi-mark custom specification combining Spec Layers & Overlays.', { supportsMultiSeries: true, supportsSecondaryAxis: true }),
];

export const CHART_BY_ID: Record<string, ChartDefinition> = Object.fromEntries(
  CHART_REGISTRY.map((c) => [c.id, c])
);

export function getChartDefinition(id: string): ChartDefinition {
  return CHART_REGISTRY.find((c) => c.id === id) || CHART_REGISTRY[0];
}

export function scoreChartCompatibility(
  chart: ChartDefinition,
  encodings: VisualEncodings,
  availableTypes: Record<string, FieldDataType>
): { compatible: boolean; score: number; reason: string } {
  const dims = [encodings.x, encodings.color, encodings.group, encodings.rowFacet].filter(
    (f) =>
      f &&
      (f.role === 'dimension' ||
        f.dataType === 'string' ||
        f.dataType === 'date' ||
        f.dataType === 'geo' ||
        f.dataType === 'boolean' ||
        availableTypes[f.field] === 'string' ||
        availableTypes[f.field] === 'date' ||
        availableTypes[f.field] === 'geo' ||
        availableTypes[f.field] === 'boolean')
  ).length;
  const meas = (encodings.y?.length || 0) + (encodings.y2?.length || 0) + (encodings.size ? 1 : 0);
  const hasTemporal =
    (encodings.x && (encodings.x.dataType === 'date' || availableTypes[encodings.x.field] === 'date')) ||
    (encodings.animation !== undefined);
  const hasGeo =
    Boolean(encodings.lat && encodings.lon) ||
    Boolean(encodings.x && (encodings.x.dataType === 'geo' || /country|state|city|region|lat|lon|geo/i.test(encodings.x.field)));

  if (chart.supportsGeospatial && !hasGeo) {
    return { compatible: false, score: 10, reason: 'Needs geographic region or lat/lon field' };
  }
  if (meas < chart.minMeasures && dims < chart.minDimensions) {
    return { compatible: false, score: 15, reason: `Needs ${chart.minDimensions} dim & ${chart.minMeasures} measure` };
  }

  let score = 55;
  if (dims >= chart.minDimensions && meas >= chart.minMeasures) score += 25;
  if (chart.supportsTemporal && hasTemporal) score += 15;
  if (chart.supportsGeospatial && hasGeo) score += 25;
  if (chart.supportsSecondaryAxis && (encodings.y2?.length || 0) > 0) score += 20;
  if (chart.supportsMultiSeries && (encodings.color || (encodings.y?.length || 0) > 1)) score += 10;

  return {
    compatible: dims >= chart.minDimensions && meas >= chart.minMeasures,
    score: Math.min(100, score),
    reason: dims >= chart.minDimensions && meas >= chart.minMeasures ? 'Compatible with selected fields' : 'Partial match',
  };
}
