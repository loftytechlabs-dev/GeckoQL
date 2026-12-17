import React, { useEffect, useImperativeHandle, useRef } from 'react';
import * as echarts from 'echarts';
import type { VisualSpec } from '@geckoql/analytics-studio';
import { buildEChartsOption } from './echartsOptionBuilder';

export interface RendererHandle {
  exportPngDataUrl: (type?: 'png' | 'jpeg') => string | null;
  exportSvgString: () => string | null;
}

interface EChartsAdapterProps {
  spec: VisualSpec;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  isDark?: boolean;
  crossFilterSelection?: { field: string; values: Set<string> } | null;
  onSelectCategory?: (field: string, value: string) => void;
}

export const EChartsAdapter = React.forwardRef<RendererHandle, EChartsAdapterProps>(
  ({ spec, rows, columns, isDark = false, crossFilterSelection, onSelectCategory }, ref) => {
    const domRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<echarts.ECharts | null>(null);
    const clickRef = useRef({ spec, onSelectCategory });
    clickRef.current = { spec, onSelectCategory };

    useImperativeHandle(ref, () => ({
      exportPngDataUrl: (type = 'png') => {
        if (!chartRef.current) return null;
        return chartRef.current.getDataURL({
          type,
          pixelRatio: 2,
          backgroundColor: isDark ? '#141413' : '#FFFFFF',
        });
      },
      exportSvgString: () => {
        const canvas = domRef.current?.querySelector('canvas');
        if (!canvas) return null;
        const dataUrl = canvas.toDataURL('image/png');
        return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}"><image href="${dataUrl}" width="${canvas.width}" height="${canvas.height}"/></svg>`;
      },
    }));

    useEffect(() => {
      if (!domRef.current) return;
      const instance = echarts.init(domRef.current, isDark ? 'dark' : undefined);
      chartRef.current = instance;

      instance.on('click', (params: { name?: string }) => {
        const { spec: currentSpec, onSelectCategory: onSelect } = clickRef.current;
        if (onSelect && currentSpec.encodings.x?.field && params.name) {
          onSelect(currentSpec.encodings.x.field, String(params.name));
        }
      });

      const ro = new ResizeObserver(() => {
        instance.resize();
      });
      ro.observe(domRef.current);

      return () => {
        ro.disconnect();
        instance.dispose();
        chartRef.current = null;
      };
    }, [isDark]);

    useEffect(() => {
      if (!chartRef.current) return;
      const { option } = buildEChartsOption(spec, rows, columns, isDark, crossFilterSelection);
      chartRef.current.setOption(option, true);
    }, [spec, rows, columns, isDark, crossFilterSelection]);

    return <div ref={domRef} className="w-full h-full min-h-[200px]" />;
  }
);
