import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { PALETTES, aggregateDatasetLocally, type VisualSpec } from '@geckoql/analytics-studio';
import type { RendererHandle } from './EChartsAdapter';

interface WebGL3DAdapterProps {
  spec: VisualSpec;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  isDark?: boolean;
}

export const WebGL3DAdapter = React.forwardRef<RendererHandle, WebGL3DAdapterProps>(
  ({ spec, rows: rawRows, columns, isDark = false }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [yaw, setYaw] = useState(0.65);
    const [pitch, setPitch] = useState(0.45);
    const [zoom, setZoom] = useState(1.0);
    const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

    useImperativeHandle(ref, () => ({
      exportPngDataUrl: (type = 'png') => (canvasRef.current ? canvasRef.current.toDataURL(`image/${type}`) : null),
      exportSvgString: () => null,
    }));

    useEffect(() => {
      const cvs = canvasRef.current;
      if (!cvs) return;
      const parent = cvs.parentElement;
      const W = Math.max(360, parent?.clientWidth || 540);
      const H = Math.max(220, parent?.clientHeight || 300);
      cvs.width = W;
      cvs.height = H;
      const ctx = cvs.getContext('2d');
      if (!ctx) return;

      const rows = aggregateDatasetLocally(rawRows, spec).slice(0, 500);
      const palette = PALETTES[spec.formatting.paletteId]?.colors || PALETTES['geckoql-editorial'].colors;
      const xField = spec.encodings.x?.field || columns[0] || '';
      const yField = spec.encodings.y?.[0]?.field || columns[1] || columns[0] || '';
      const zField = spec.encodings.y?.[1]?.field || spec.encodings.size?.field || columns[2] || yField;

      ctx.clearRect(0, 0, W, H);
      if (rows.length === 0) {
        ctx.fillStyle = '#6E6D68';
        ctx.font = '12px Inter, sans-serif';
        ctx.fillText('No rows for 3D projection', W / 2 - 70, H / 2);
        return;
      }

      const project = (nx: number, ny: number, nz: number) => {
        const cx = nx - 0.5;
        const cy = ny - 0.5;
        const cz = nz - 0.5;
        const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
        const cosP = Math.cos(pitch), sinP = Math.sin(pitch);
        const x1 = cx * cosY - cz * sinY;
        const z1 = cx * sinY + cz * cosY;
        const y2 = cy * cosP - z1 * sinP;
        const z2 = cy * sinP + z1 * cosP;
        const scale = Math.min(W, H) * 0.52 * zoom / (1 + z2 * 0.35);
        return { px: W / 2 + x1 * scale, py: H / 2 - y2 * scale, depth: z2 };
      };

      // Draw 3D coordinate wireframe bounding box
      ctx.strokeStyle = isDark ? '#2E2E2A' : '#E5E4DF';
      ctx.lineWidth = 1;
      const edges: Array<[[number, number, number], [number, number, number]]> = [
        [[0, 0, 0], [1, 0, 0]],
        [[0, 0, 0], [0, 1, 0]],
        [[0, 0, 0], [0, 0, 1]],
        [[1, 0, 0], [1, 0, 1]],
        [[0, 0, 1], [1, 0, 1]],
      ];
      edges.forEach(([a, b]) => {
        const pa = project(a[0], a[1], a[2]);
        const pb = project(b[0], b[1], b[2]);
        ctx.beginPath();
        ctx.moveTo(pa.px, pa.py);
        ctx.lineTo(pb.px, pb.py);
        ctx.stroke();
      });

      const xs = rows.map((r, i) => (Number.isFinite(Number(r[xField])) ? Number(r[xField]) : i));
      const ys = rows.map((r) => Number(r[yField]) || 0);
      const zs = rows.map((r) => Number(r[zField]) || 0);
      const norm = (vals: number[], v: number) => {
        const mn = Math.min(...vals);
        const mx = Math.max(...vals);
        return mx === mn ? 0.5 : (v - mn) / (mx - mn);
      };

      const projected = rows.map((_, i) => {
        const nx = norm(xs, xs[i]);
        const ny = norm(ys, ys[i]);
        const nz = norm(zs, zs[i]);
        return { ...project(nx, ny, nz), nx, ny, nz, rawY: ys[i] };
      });
      projected.sort((a, b) => b.depth - a.depth);

      if (spec.chartType === 'wireframe_3d' || spec.chartType === 'surface_3d' || spec.chartType === 'contour_surface') {
        ctx.strokeStyle = palette[0];
        ctx.lineWidth = 1.4;
        for (let i = 1; i < projected.length; i++) {
          ctx.beginPath();
          ctx.moveTo(projected[i - 1].px, projected[i - 1].py);
          ctx.lineTo(projected[i].px, projected[i].py);
          ctx.stroke();
        }
      }

      projected.forEach((pt, i) => {
        if (spec.chartType === 'bar_3d') {
          const base = project(pt.nx, 0, pt.nz);
          ctx.strokeStyle = palette[i % palette.length];
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(base.px, base.py);
          ctx.lineTo(pt.px, pt.py);
          ctx.stroke();
        } else {
          ctx.fillStyle = palette[pt.ny > 0.66 ? 0 : pt.ny > 0.33 ? 3 % palette.length : 1 % palette.length];
          ctx.beginPath();
          ctx.arc(pt.px, pt.py, spec.chartType === 'surface_3d' ? 4.5 : 5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      ctx.fillStyle = isDark ? '#A1A19A' : '#6E6D68';
      ctx.font = '10px monospace';
      ctx.fillText(`3D Orbit · X:${xField} · Y:${yField} · Z:${zField} (drag to rotate, scroll to zoom)`, 10, H - 10);
    }, [spec, rawRows, columns, isDark, yaw, pitch, zoom]);

    return (
      <div className="w-full h-full min-h-[220px] relative select-none">
        <canvas
          ref={canvasRef}
          className="w-full h-full cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            dragRef.current = { active: true, x: e.clientX, y: e.clientY };
          }}
          onMouseMove={(e) => {
            if (!dragRef.current.active) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            dragRef.current = { active: true, x: e.clientX, y: e.clientY };
            setYaw((y) => y + dx * 0.01);
            setPitch((p) => Math.max(-1.3, Math.min(1.3, p + dy * 0.01)));
          }}
          onMouseUp={() => {
            dragRef.current.active = false;
          }}
          onMouseLeave={() => {
            dragRef.current.active = false;
          }}
          onWheel={(e) => {
            e.preventDefault();
            setZoom((z) => Math.max(0.5, Math.min(2.5, z - e.deltaY * 0.001)));
          }}
        />
      </div>
    );
  }
);
