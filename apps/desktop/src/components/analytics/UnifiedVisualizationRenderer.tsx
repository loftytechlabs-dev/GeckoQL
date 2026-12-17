import React, { useImperativeHandle, useMemo, useRef } from 'react';
import { applyPrepPipeline, getChartDefinition, type VisualSpec } from '@geckoql/analytics-studio';
import { EChartsAdapter, type RendererHandle } from './EChartsAdapter';
import { D3SvgAdapter } from './D3SvgAdapter';
import { WebGL3DAdapter } from './WebGL3DAdapter';
import { GeoMapAdapter } from './GeoMapAdapter';
import { BiWidgetAdapter } from './BiWidgetAdapter';

interface UnifiedVisualizationRendererProps {
  spec: VisualSpec;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  isDark?: boolean;
  crossFilterSelection?: { field: string; values: Set<string> } | null;
  onSelectCategory?: (field: string, value: string) => void;
}

export const UnifiedVisualizationRenderer = React.forwardRef<RendererHandle, UnifiedVisualizationRendererProps>(
  ({ spec, rows, columns, isDark = false, crossFilterSelection, onSelectCategory }, ref) => {
    const innerRef = useRef<RendererHandle>(null);

    useImperativeHandle(ref, () => ({
      exportPngDataUrl: (type = 'png') => innerRef.current?.exportPngDataUrl(type) ?? null,
      exportSvgString: () => innerRef.current?.exportSvgString() ?? null,
    }));

    const prepared = useMemo(() => {
      if (!spec.transforms || spec.transforms.length === 0) {
        return { rows, columns };
      }
      return applyPrepPipeline(rows, columns, spec.transforms);
    }, [rows, columns, spec.transforms]);

    const def = getChartDefinition(spec.chartType);

    if (def.renderer === 'bi-widget') {
      return (
        <BiWidgetAdapter
          ref={innerRef}
          spec={spec}
          rows={prepared.rows}
          columns={prepared.columns}
          onSelectCategory={onSelectCategory}
        />
      );
    }
    if (def.renderer === 'webgl-3d') {
      return <WebGL3DAdapter ref={innerRef} spec={spec} rows={prepared.rows} columns={prepared.columns} isDark={isDark} />;
    }
    if (def.renderer === 'geo-canvas') {
      return (
        <GeoMapAdapter
          ref={innerRef}
          spec={spec}
          rows={prepared.rows}
          columns={prepared.columns}
          isDark={isDark}
          onSelectCategory={onSelectCategory}
        />
      );
    }
    if (def.renderer === 'd3-svg' || def.renderer === 'd3-canvas') {
      return (
        <D3SvgAdapter
          ref={innerRef}
          spec={spec}
          rows={prepared.rows}
          columns={prepared.columns}
          isDark={isDark}
          onSelectCategory={onSelectCategory}
        />
      );
    }

    return (
      <EChartsAdapter
        ref={innerRef}
        spec={spec}
        rows={prepared.rows}
        columns={prepared.columns}
        isDark={isDark}
        crossFilterSelection={crossFilterSelection}
        onSelectCategory={onSelectCategory}
      />
    );
  }
);
