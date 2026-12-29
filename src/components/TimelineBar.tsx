import { Plus } from 'lucide-react';
import type { MakeoverScene } from '../types/studio';
import { computeSceneTimeline, formatTimecode } from '../utils/studioMath';

interface TimelineBarProps {
  scenes: MakeoverScene[];
  activeSceneIndex: number;
  onSelectScene: (index: number) => void;
  onAddScene: () => void;
}

export function TimelineBar({
  scenes,
  activeSceneIndex,
  onSelectScene,
  onAddScene,
}: TimelineBarProps) {
  const { totalSec } = computeSceneTimeline(scenes);

  return (
    <section
      aria-label="Room makeover stages timeline"
      className="h-[138px] shrink-0 border-t border-[var(--color-hairline)] bg-[var(--color-surface)] px-5 py-3 flex flex-col justify-between gap-2"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-xs text-[var(--color-ink-muted)]">
          <span className="font-medium text-[var(--color-ink)]">Storyboard Timeline</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{scenes.length} stages</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{formatTimecode(totalSec)} total</span>
        </div>

        <button
          type="button"
          onClick={onAddScene}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-[var(--color-hairline-strong)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] hover:border-white/30 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Add Stage
        </button>
      </div>

      <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
        {scenes.map((scene, index) => {
          const active = index === activeSceneIndex;
          return (
            <button
              key={scene.id}
              type="button"
              onClick={() => onSelectScene(index)}
              aria-current={active ? 'true' : undefined}
              className={`group flex items-center gap-3 shrink-0 w-[272px] p-1.5 rounded-lg border text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                active
                  ? 'border-[var(--color-accent)] bg-[var(--color-surface-elevated)]'
                  : 'border-[var(--color-hairline)] bg-[var(--color-canvas)]/50 hover:border-[var(--color-hairline-strong)]'
              }`}
            >
              <div className="relative w-24 aspect-video shrink-0 overflow-hidden rounded bg-[#18181f]">
                <img
                  src={scene.imageUrl}
                  alt={scene.imageAlt || scene.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/80 font-mono text-[10px] text-white tabular-nums">
                  {String(index + 1).padStart(2, '0')}
                </span>
              </div>

              <div className="min-w-0 flex-1 pr-1">
                <p
                  className={`text-xs font-semibold truncate ${
                    active ? 'text-[var(--color-ink)]' : 'text-[var(--color-ink-muted)] group-hover:text-[var(--color-ink)]'
                  }`}
                >
                  {scene.title}
                </p>
                <p className="text-[11px] text-[var(--color-ink-subtle)] mt-1 tabular-nums">
                  <span>{scene.pointers.length} {scene.pointers.length === 1 ? 'pointer' : 'pointers'}</span>
                  <span className="mx-1" aria-hidden="true">·</span>
                  <span className="font-mono">{scene.durationSec}s</span>
                </p>
                {scene.audioDataUrl && (
                  <p className="text-[11px] text-[var(--color-accent)] mt-0.5">
                    Voice ready
                  </p>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
