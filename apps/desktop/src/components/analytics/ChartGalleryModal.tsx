import React, { useMemo, useState } from 'react';
import { Check, Search, Star, X } from 'lucide-react';
import {
  CHART_REGISTRY,
  scoreChartCompatibility,
  type ChartDefinition,
  type FieldDataType,
  type GalleryFilterTag,
  type VisualEncodings,
} from '@geckoql/analytics-studio';

interface ChartGalleryModalProps {
  open: boolean;
  currentChartType: string;
  encodings: VisualEncodings;
  fieldTypes: Record<string, FieldDataType>;
  favorites: string[];
  recent: string[];
  onToggleFavorite: (id: string) => void;
  onSelect: (chart: ChartDefinition) => void;
  onClose: () => void;
}

const GALLERY_TAGS: Array<{ id: 'all' | 'favorites' | 'recent' | GalleryFilterTag; label: string }> = [
  { id: 'all', label: 'All (120)' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'recent', label: 'Recent' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'trends', label: 'Trends' },
  { id: 'composition', label: 'Composition' },
  { id: 'distribution', label: 'Distribution' },
  { id: 'relationships', label: 'Relationships' },
  { id: 'geographic', label: 'Geographic' },
  { id: 'statistical', label: 'Statistical' },
  { id: 'financial', label: 'Financial' },
  { id: 'scientific', label: 'Scientific' },
  { id: 'business_intelligence', label: 'BI' },
];

function renderMiniaturePreview(glyph: ChartDefinition['glyph'], active: boolean) {
  const stroke = active ? '#107E57' : '#55544F';
  const fillSoft = active ? '#D7EFE5' : '#EFECE6';
  switch (glyph) {
    case 'bars':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <rect x="4" y="14" width="7" height="11" rx="1" fill={fillSoft} stroke={stroke} strokeWidth="1.2" />
          <rect x="14" y="7" width="7" height="18" rx="1" fill={stroke} />
          <rect x="24" y="11" width="7" height="14" rx="1" fill={fillSoft} stroke={stroke} strokeWidth="1.2" />
          <rect x="34" y="4" width="7" height="21" rx="1" fill={stroke} />
        </svg>
      );
    case 'hbars':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <rect x="4" y="4" width="28" height="4.5" rx="1" fill={stroke} />
          <rect x="4" y="11.5" width="38" height="4.5" rx="1" fill={fillSoft} stroke={stroke} strokeWidth="1.1" />
          <rect x="4" y="19" width="20" height="4.5" rx="1" fill={stroke} />
        </svg>
      );
    case 'line':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7" fill="none">
          <polyline points="4,22 14,13 24,17 34,7 44,10" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="34" cy="7" r="2.2" fill={stroke} />
        </svg>
      );
    case 'area':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <polygon points="4,24 4,18 15,11 26,15 38,6 44,9 44,24" fill={fillSoft} />
          <polyline points="4,18 15,11 26,15 38,6 44,9" fill="none" stroke={stroke} strokeWidth="1.8" />
        </svg>
      );
    case 'pie':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <circle cx="24" cy="14" r="10" fill={fillSoft} stroke={stroke} strokeWidth="1.5" />
          <path d="M24,14 L24,4 A10,10 0 0,1 33,19 Z" fill={stroke} />
        </svg>
      );
    case 'scatter':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <circle cx="10" cy="20" r="2.2" fill={stroke} />
          <circle cx="18" cy="14" r="2.8" fill={fillSoft} stroke={stroke} strokeWidth="1.2" />
          <circle cx="27" cy="11" r="2.2" fill={stroke} />
          <circle cx="35" cy="7" r="3" fill={stroke} />
          <circle cx="39" cy="18" r="2" fill={stroke} />
        </svg>
      );
    case 'box':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <line x1="14" y1="4" x2="14" y2="24" stroke={stroke} strokeWidth="1.3" />
          <rect x="9" y="9" width="10" height="10" fill={fillSoft} stroke={stroke} strokeWidth="1.3" />
          <line x1="34" y1="6" x2="34" y2="22" stroke={stroke} strokeWidth="1.3" />
          <rect x="29" y="11" width="10" height="7" fill={fillSoft} stroke={stroke} strokeWidth="1.3" />
        </svg>
      );
    case 'heat':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <rect x="6" y="4" width="10" height="9" fill={fillSoft} />
          <rect x="18" y="4" width="10" height="9" fill={stroke} />
          <rect x="30" y="4" width="10" height="9" fill={fillSoft} />
          <rect x="6" y="15" width="10" height="9" fill={stroke} />
          <rect x="18" y="15" width="10" height="9" fill={fillSoft} />
          <rect x="30" y="15" width="10" height="9" fill={stroke} />
        </svg>
      );
    case 'map':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7" fill="none">
          <path d="M5,10 Q14,4 23,11 T42,9 L42,22 Q30,18 20,23 T5,20 Z" fill={fillSoft} stroke={stroke} strokeWidth="1.3" />
          <circle cx="19" cy="14" r="2.5" fill={stroke} />
          <circle cx="33" cy="13" r="1.8" fill={stroke} />
        </svg>
      );
    case 'flow':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7" fill="none">
          <path d="M8,7 C20,7 28,20 40,20" stroke={stroke} strokeWidth="2.2" />
          <path d="M8,21 C20,21 28,8 40,8" stroke={stroke} strokeWidth="1.3" strokeOpacity="0.5" />
          <circle cx="8" cy="7" r="2.5" fill={stroke} />
          <circle cx="8" cy="21" r="2.5" fill={stroke} />
          <circle cx="40" cy="8" r="2.5" fill={stroke} />
          <circle cx="40" cy="20" r="2.5" fill={stroke} />
        </svg>
      );
    case 'cube':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7" fill="none">
          <polygon points="24,3 38,10 38,20 24,26 10,20 10,10" fill={fillSoft} stroke={stroke} strokeWidth="1.3" />
          <polyline points="10,10 24,16 38,10" stroke={stroke} strokeWidth="1.2" />
          <line x1="24" y1="16" x2="24" y2="26" stroke={stroke} strokeWidth="1.2" />
        </svg>
      );
    case 'polar':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7" fill="none">
          <circle cx="24" cy="14" r="10" stroke={stroke} strokeWidth="1" strokeDasharray="2 2" />
          <polygon points="24,5 32,14 24,21 15,15" fill={fillSoft} stroke={stroke} strokeWidth="1.5" />
        </svg>
      );
    case 'kpi':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7">
          <rect x="6" y="4" width="36" height="20" rx="3" fill={fillSoft} stroke={stroke} strokeWidth="1.2" />
          <rect x="11" y="9" width="16" height="4" rx="1" fill={stroke} />
          <rect x="11" y="16" width="24" height="3" rx="1" fill={stroke} fillOpacity="0.45" />
        </svg>
      );
    case 'table':
      return (
        <svg viewBox="0 0 48 28" className="w-12 h-7" fill="none">
          <rect x="6" y="4" width="36" height="20" rx="2" stroke={stroke} strokeWidth="1.3" />
          <line x1="6" y1="10" x2="42" y2="10" stroke={stroke} strokeWidth="1.2" />
          <line x1="6" y1="17" x2="42" y2="17" stroke={stroke} strokeWidth="1" strokeOpacity="0.45" />
          <line x1="20" y1="4" x2="20" y2="24" stroke={stroke} strokeWidth="1" strokeOpacity="0.45" />
        </svg>
      );
  }
}

export const ChartGalleryModal: React.FC<ChartGalleryModalProps> = ({
  open,
  currentChartType,
  encodings,
  fieldTypes,
  favorites,
  recent,
  onToggleFavorite,
  onSelect,
  onClose,
}) => {
  const [tag, setTag] = useState<'all' | 'favorites' | 'recent' | GalleryFilterTag>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CHART_REGISTRY.filter((c) => {
      if (tag === 'favorites' && !favorites.includes(c.id)) return false;
      if (tag === 'recent' && !recent.includes(c.id)) return false;
      if (tag !== 'all' && tag !== 'favorites' && tag !== 'recent' && !c.galleryTags.includes(tag)) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.description.toLowerCase().includes(q) && !c.id.includes(q)) {
        return false;
      }
      return true;
    });
  }, [tag, search, favorites, recent]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-6">
      <div className="w-full max-w-5xl max-h-[88vh] bg-white dark:bg-[#141413] border border-[#E5E4DF] dark:border-[#2A2A26] rounded-2xl shadow-xl flex flex-col overflow-hidden">
        <header className="px-5 py-3.5 border-b border-[#E5E4DF] dark:border-[#252522] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Visualization Gallery — 120 Chart Types & Variants</h2>
            <p className="text-[11px] text-[#6E6D68]">
              Filter by analytical purpose. Highlighted charts match your currently bound dimensions & measures.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8C8B84] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search 120 visualizations..."
                className="pl-8 pr-3 py-1.5 rounded-lg border border-[#E5E4DF] dark:border-[#2A2A26] bg-[#FAF9F6] dark:bg-[#1A1A18] text-xs outline-none w-56"
              />
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-[#F1F0EC] dark:hover:bg-[#22221F] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        <div className="px-5 py-2 border-b border-[#EFECE6] dark:border-[#22221F] bg-[#FAF9F6] dark:bg-[#111110] flex flex-wrap gap-1.5">
          {GALLERY_TAGS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTag(t.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                tag === t.id
                  ? 'bg-[#141413] dark:bg-[#F4F4F2] text-white dark:text-[#141413]'
                  : 'text-[#55544F] dark:text-[#A1A19A] hover:bg-[#EFEEE9] dark:hover:bg-[#1E1E1B]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((chart) => {
            const selected = currentChartType === chart.id;
            const compat = scoreChartCompatibility(chart, encodings, fieldTypes);
            const fav = favorites.includes(chart.id);
            return (
              <div
                key={chart.id}
                onClick={() => {
                  onSelect(chart);
                  onClose();
                }}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                  selected
                    ? 'border-[#107E57] bg-[#107E57]/5 ring-1 ring-[#107E57]'
                    : 'border-[#E5E4DF] dark:border-[#262623] bg-white dark:bg-[#181816] hover:border-[#141413] dark:hover:border-[#6E6D68]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {renderMiniaturePreview(chart.glyph, selected)}
                    <div>
                      <div className="text-xs font-semibold flex items-center gap-1.5">
                        <span>{chart.name}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-[#107E57]" />}
                      </div>
                      <div className="text-[10px] font-mono text-[#6E6D68]">{chart.renderer}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(chart.id);
                    }}
                    className="p-1 text-[#8C8B84] hover:text-amber-500 cursor-pointer"
                    title="Favorite chart"
                  >
                    <Star className={`w-3.5 h-3.5 ${fav ? 'fill-amber-400 text-amber-500' : ''}`} />
                  </button>
                </div>

                <p className="text-[11px] text-[#55544F] dark:text-[#A1A19A] leading-snug">{chart.description}</p>

                <div className="flex items-center justify-between pt-1 border-t border-[#F1F0EC] dark:border-[#232320] text-[10px]">
                  <span className="uppercase tracking-wider text-[#8C8B84]">{chart.category.replace('_', ' ')}</span>
                  <span className={compat.compatible ? 'text-[#107E57] font-medium' : 'text-[#8C8B84]'}>
                    {compat.compatible ? 'Compatible' : compat.reason}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
