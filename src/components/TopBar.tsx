import { Play } from 'lucide-react';
import type { StudioView } from '../types/studio';

interface TopBarProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  onOpenPreview: () => void;
}

const NAV_ITEMS: { id: StudioView; label: string }[] = [
  { id: 'studio', label: 'Studio' },
  { id: 'rooms', label: 'Rooms' },
  { id: 'script', label: 'Script' },
  { id: 'export', label: 'Export' },
];

export function TopBar({ activeView, onSelectView, onOpenPreview }: TopBarProps) {
  return (
    <header className="h-14 shrink-0 border-b border-[var(--color-hairline)] bg-[var(--color-surface)] px-5 flex items-center justify-between gap-8">
      {/* Zone 1: Single text element wordmark */}
      <button
        type="button"
        onClick={() => onSelectView('studio')}
        className="font-display text-lg font-bold tracking-tight text-[var(--color-ink)] whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] rounded"
      >
        FrameStage
      </button>

      {/* Zone 2: Clean single-line text nav links */}
      <nav aria-label="Primary workspace navigation" className="flex items-center gap-6 overflow-x-auto no-scrollbar">
        {NAV_ITEMS.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] rounded ${
                active
                  ? 'text-[var(--color-ink)]'
                  : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              {item.label}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 -bottom-[15px] h-[2px] bg-[var(--color-accent)]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action button */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onOpenPreview}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
          Play Preview
        </button>
      </div>
    </header>
  );
}
