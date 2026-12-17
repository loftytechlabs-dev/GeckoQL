import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { PALETTES, aggregateDatasetLocally, type VisualSpec } from '@geckoql/analytics-studio';
import type { RendererHandle } from './EChartsAdapter';

// Offline built-in geographic centroids (countries & hubs) for real tabular geo columns without external map API calls
const GEO_CENTROIDS: Record<string, [number, number]> = {
  usa: [-98.5, 39.8], 'united states': [-98.5, 39.8], us: [-98.5, 39.8],
  canada: [-106.3, 56.1], mexico: [-102.5, 23.6], brazil: [-51.9, -14.2],
  uk: [-3.4, 55.3], 'united kingdom': [-3.4, 55.3], france: [2.2, 46.2],
  germany: [10.4, 51.1], india: [78.9, 20.5], china: [104.1, 35.8],
  japan: [138.2, 36.2], australia: [133.7, -25.2], singapore: [103.8, 1.35],
  'new york': [-74.0, 40.7], london: [-0.12, 51.5], tokyo: [139.7, 35.6],
  sanfrancisco: [-122.4, 37.7], 'san francisco': [-122.4, 37.7], bangalore: [77.6, 12.97],
  bengaluru: [77.6, 12.97], sydney: [151.2, -33.8], berlin: [13.4, 52.5], toronto: [-79.3, 43.6],
};

// Simplified offline continental coastline polygons (lon, lat)
const CONTINENTS: Array<Array<[number, number]>> = [
  [[-168, 66], [-140, 70], [-95, 72], [-55, 52], [-75, 25], [-98, 18], [-115, 28], [-130, 50], [-168, 66]],
  [[-80, 10], [-60, 10], [-35, -8], [-55, -35], [-70, -54], [-78, -20], [-80, 10]],
  [[-10, 36], [0, 48], [20, 60], [60, 68], [140, 66], [130, 32], [105, 10], [77, 8], [55, 22], [35, 32], [-10, 36]],
  [[-17, 15], [-5, 35], [32, 31], [50, 12], [40, -15], [20, -35], [10, 0], [-17, 15]],
  [[113, -22], [130, -12], [153, -26], [144, -38], [116, -34], [113, -22]],
];

interface GeoMapAdapterProps {
  spec: VisualSpec;
  rows: Array<Record<string, unknown>>;
  columns: string[];
  isDark?: boolean;
  onSelectCategory?: (field: string, value: string) => void;
}

export const GeoMapAdapter = React.forwardRef<RendererHandle, GeoMapAdapterProps>(
  ({ spec, rows: rawRows, columns, isDark = false, onSelectCategory }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [zoom, setZoom] = useState(1.0);
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [customGeoJson, setCustomGeoJson] = useState<any>(null);
    const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

    useImperativeHandle(ref, () => ({
      exportPngDataUrl: (type = 'png') => (canvasRef.current ? canvasRef.current.toDataURL(`image/${type}`) : null),
      exportSvgString: () => null,
    }));

    useEffect(() => {
      const cvs = canvasRef.current;
      if (!cvs) return;
      const W = Math.max(360, cvs.parentElement?.clientWidth || 560);
      const H = Math.max(220, cvs.parentElement?.clientHeight || 300);
      cvs.width = W;
      cvs.height = H;
      const ctx = cvs.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = isDark ? '#111110' : '#F4F3EE';
      ctx.fillRect(0, 0, W, H);

      const proj = (lon: number, lat: number) => ({
        x: W / 2 + ((lon / 360) * W * 0.92 * zoom) + pan.x,
        y: H / 2 - ((lat / 180) * H * 0.88 * zoom) + pan.y,
      });

      // Draw continental base polygons
      ctx.fillStyle = isDark ? '#1D1D1A' : '#FFFFFF';
      ctx.strokeStyle = isDark ? '#2E2E2A' : '#DCDAD3';
      ctx.lineWidth = 1;
      CONTINENTS.forEach((poly) => {
        ctx.beginPath();
        poly.forEach(([lon, lat], i) => {
          const p = proj(lon, lat);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      });

      // Draw optional custom GeoJSON polygons
      if (customGeoJson?.features) {
        ctx.strokeStyle = '#107E57';
        ctx.fillStyle = 'rgba(16, 126, 87, 0.14)';
        for (const feat of customGeoJson.features) {
          const coords = feat.geometry?.type === 'Polygon' ? feat.geometry.coordinates[0] : null;
          if (!Array.isArray(coords)) continue;
          ctx.beginPath();
          coords.forEach(([lon, lat]: [number, number], i: number) => {
            const p = proj(lon, lat);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }

      const rows = aggregateDatasetLocally(rawRows, spec);
      const xField = spec.encodings.x?.field || columns[0] || '';
      const latField = spec.encodings.lat?.field || columns.find((c) => /lat/i.test(c));
      const lonField = spec.encodings.lon?.field || columns.find((c) => /lon|lng/i.test(c));
      const valField = spec.encodings.y?.[0]?.field || columns[1] || columns[0] || '';
      const palette = PALETTES[spec.formatting.paletteId]?.colors || PALETTES['geckoql-editorial'].colors;
      const maxVal = Math.max(1, ...rows.map((r) => Math.abs(Number(r[valField]) || 0)));

      const plottedPts: Array<{ x: number; y: number; label: string; val: number }> = [];
      rows.forEach((r, idx) => {
        let lon: number | undefined;
        let lat: number | undefined;
        if (latField && lonField) {
          const la = Number(r[latField]);
          const lo = Number(r[lonField]);
          if (Number.isFinite(la) && Number.isFinite(lo)) {
            lat = la;
            lon = lo;
          }
        }
        const label = String(r[xField] ?? '');
        if (lon === undefined || lat === undefined) {
          const hit = GEO_CENTROIDS[label.trim().toLowerCase()];
          if (hit) [lon, lat] = hit;
        }
        if (lon === undefined || lat === undefined) return;
        const p = proj(lon, lat);
        const val = Number(r[valField]) || 1;
        plottedPts.push({ x: p.x, y: p.y, label, val });

        const norm = Math.min(1, Math.abs(val) / maxVal);
        if (spec.chartType === 'geo_3d') {
          ctx.strokeStyle = palette[idx % palette.length];
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x, p.y - (10 + norm * 42));
          ctx.stroke();
        } else {
          const rad = spec.chartType === 'bubble_map' || spec.chartType === 'choropleth_map' ? 6 + norm * 18 : 5.5;
          ctx.fillStyle = palette[0];
          ctx.globalAlpha = spec.chartType === 'geo_heatmap' || spec.chartType === 'geo_density' ? 0.35 : 0.78;
          ctx.beginPath();
          ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.fillStyle = isDark ? '#F4F4F2' : '#141413';
        ctx.font = '10px Inter, sans-serif';
        ctx.fillText(`${label} (${val})`, p.x + 8, p.y + 3);
      });

      if ((spec.chartType === 'flow_map' || spec.chartType === 'route_map') && plottedPts.length >= 2) {
        ctx.strokeStyle = palette[0];
        ctx.lineWidth = 1.6;
        for (let i = 1; i < plottedPts.length; i++) {
          ctx.beginPath();
          ctx.moveTo(plottedPts[i - 1].x, plottedPts[i - 1].y);
          ctx.quadraticCurveTo((plottedPts[i - 1].x + plottedPts[i].x) / 2, Math.min(plottedPts[i - 1].y, plottedPts[i].y) - 24, plottedPts[i].x, plottedPts[i].y);
          ctx.stroke();
        }
      }

      if (plottedPts.length === 0) {
        ctx.fillStyle = '#6E6D68';
        ctx.font = '11px Inter, sans-serif';
        ctx.fillText('Bind country/city name or lat/lon columns to plot offline geospatial data', 16, H - 14);
      }

      cvs.onclick = () => {
        if (plottedPts[0]) onSelectCategory?.(xField, plottedPts[0].label);
      };
    }, [spec, rawRows, columns, isDark, zoom, pan, customGeoJson, onSelectCategory]);

    return (
      <div className="w-full h-full min-h-[220px] relative select-none">
        {spec.chartType === 'geojson_custom' && (
          <label className="absolute top-2 right-2 z-10 px-2 py-1 rounded border border-[#E5E4DF] bg-white text-[11px] cursor-pointer shadow-xs">
            Load GeoJSON
            <input
              type="file"
              accept=".geojson,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then((t) => setCustomGeoJson(JSON.parse(t)));
              }}
            />
          </label>
        )}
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
            setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
          }}
          onMouseUp={() => {
            dragRef.current.active = false;
          }}
          onWheel={(e) => {
            e.preventDefault();
            setZoom((z) => Math.max(0.6, Math.min(5, z - e.deltaY * 0.002)));
          }}
        />
      </div>
    );
  }
);
