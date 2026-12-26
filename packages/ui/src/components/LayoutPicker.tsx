import { useState } from 'react';
import { X, LayoutGrid, Trash2, FlipHorizontal2, FlipVertical2 } from 'lucide-react';
import {
  getAllLayouts,
  deleteCustomLayout,
  mirroredTemplate,
  type LayoutTemplate,
} from '../editor/layouts';
import { TooltipButton } from './TooltipButton';

interface LayoutPickerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (template: LayoutTemplate) => void;
}

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'hero', label: 'Hero' },
  { id: 'grid', label: 'Grid' },
  { id: 'strip', label: 'Strip' },
  { id: 'collage', label: 'Collage' },
  { id: 'spread', label: 'Spread' },
  { id: 'custom', label: 'Custom' },
] as const;

export function LayoutPicker({ isOpen, onClose, onSelect }: LayoutPickerProps) {
  const [category, setCategory] = useState<string>('all');
  const [countFilter, setCountFilter] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [flip, setFlip] = useState(false);

  if (!isOpen) return null;

  const allLayouts = getAllLayouts();
  const filtered = allLayouts.filter((t) => {
    const isCustom = t.id.startsWith('custom-');
    if (category === 'custom' && !isCustom) return false;
    if (category !== 'all' && category !== 'custom' && t.category !== category) return false;
    const count = t.photoCount ?? t.slots.length;
    if (countFilter !== null && count !== countFilter) return false;
    return true;
  });

  // Group by photo count for the count filter
  const counts = [...new Set(allLayouts.map((t) => t.photoCount ?? t.slots.length))].sort(
    (a, b) => a - b,
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        className="w-[720px] max-h-[80vh] bg-bg-secondary border border-border rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            <LayoutGrid size={20} className="text-accent" />
            <h2 className="text-lg font-semibold text-text-primary">Layout Templates</h2>
          </div>
          <TooltipButton
            onPress={onClose}
            className="p-1.5 text-text-muted hover:text-text-primary rounded-md hover:bg-bg-tertiary transition-colors cursor-pointer"
          >
            <X size={20} />
          </TooltipButton>
        </div>

        {/* Filters */}
        <div className="px-5 py-3 border-b border-border space-y-3">
          {/* Category filter */}
          <div className="flex gap-1.5">
            {CATEGORIES.map((cat) => (
              <TooltipButton
                key={cat.id}
                onPress={() => setCategory(cat.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  category === cat.id
                    ? 'bg-accent text-white'
                    : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                }`}
              >
                {cat.label}
              </TooltipButton>
            ))}
          </div>

          {/* Photo count filter */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-text-muted mr-1">Photos:</span>
            <TooltipButton
              onPress={() => setCountFilter(null)}
              className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors ${
                countFilter === null
                  ? 'bg-accent text-white'
                  : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
              }`}
            >
              Any
            </TooltipButton>
            {counts.map((count) => (
              <TooltipButton
                key={count}
                onPress={() => setCountFilter(count)}
                className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors ${
                  countFilter === count
                    ? 'bg-accent text-white'
                    : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
                }`}
              >
                {count}
              </TooltipButton>
            ))}
            <TooltipButton
              onPress={() => setMirror((m) => !m)}
              className={`ml-auto px-2.5 py-1 rounded text-xs cursor-pointer transition-colors flex items-center gap-1 ${
                mirror
                  ? 'bg-accent text-white'
                  : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
              }`}
              title="Mirror horizontally when applying (spread templates swap page sides)"
            >
              <FlipHorizontal2 size={12} />
              Mirror
            </TooltipButton>
            <TooltipButton
              onPress={() => setFlip((f) => !f)}
              className={`px-2.5 py-1 rounded text-xs cursor-pointer transition-colors flex items-center gap-1 ${
                flip
                  ? 'bg-accent text-white'
                  : 'bg-bg-tertiary text-text-secondary hover:text-text-primary'
              }`}
              title="Flip vertically when applying (composes with Mirror for 180° rotation)"
            >
              <FlipVertical2 size={12} />
              Flip
            </TooltipButton>
          </div>
        </div>

        {/* Template grid */}
        <div className="flex-1 overflow-auto p-5" key={refreshKey}>
          <div className="grid grid-cols-3 gap-4">
            {filtered.map((template) => {
              const isCustom = template.id.startsWith('custom-');
              return (
                <div
                  key={template.id}
                  className="group relative flex flex-col items-center gap-2 p-3 bg-bg-tertiary border border-border rounded-lg hover:border-accent transition-colors"
                >
                  <TooltipButton
                    onPress={() => {
                      onSelect(mirroredTemplate(template, mirror, flip));
                      onClose();
                    }}
                    className="flex flex-col items-center gap-2 w-full cursor-pointer text-left"
                    title={template.description}
                  >
                    {/* Template preview */}
                    <div
                      className="relative w-full bg-white rounded-sm overflow-hidden"
                      style={{ aspectRatio: '210/297' }}
                    >
                      {template.slots.map((slot, i) => (
                        <div
                          key={i}
                          className="absolute bg-gray-300 group-hover:bg-accent/30 transition-colors"
                          style={{
                            left: `${slot.x * 100}%`,
                            top: `${slot.y * 100}%`,
                            width: `${slot.width * 100}%`,
                            height: `${slot.height * 100}%`,
                            border: '1px solid white',
                            boxSizing: 'border-box',
                          }}
                        />
                      ))}
                      {/* Slot count badge */}
                      <div className="absolute bottom-1 right-1 bg-black/60 text-white text-[9px] px-1.5 py-0.5 rounded font-medium">
                        {template.slots.length}
                      </div>
                    </div>

                    {/* Template name */}
                    <div className="w-full">
                      <div className="text-xs font-medium text-text-primary truncate">
                        {template.name}
                      </div>
                      <div className="text-[10px] text-text-muted capitalize">
                        {isCustom ? 'Custom' : template.category}
                      </div>
                    </div>
                  </TooltipButton>

                  {/* Delete button for custom layouts */}
                  {isCustom && (
                    <TooltipButton
                      onPress={() => {
                        // RAC press events stop propagation to parents by default.
                        deleteCustomLayout(template.id);
                        setRefreshKey((k) => k + 1);
                      }}
                      className="absolute top-1 right-1 p-1 bg-black/60 text-white/60 hover:text-error rounded opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity cursor-pointer data-[focus-visible]:ring-2 data-[focus-visible]:ring-inset data-[focus-visible]:ring-accent"
                      title="Delete custom layout"
                    >
                      <Trash2 size={12} />
                    </TooltipButton>
                  )}
                </div>
              );
            })}
          </div>

          {filtered.length === 0 && (
            <div className="text-center py-12 text-text-muted text-sm">
              No templates match the current filters.
            </div>
          )}
        </div>

        {/* Footer hint */}
        <div className="px-5 py-3 border-t border-border text-xs text-text-muted text-center">
          Click a template to apply it · page templates fill the current page, spread templates fill
          both facing pages · {filtered.length} templates
        </div>
      </div>
    </div>
  );
}
