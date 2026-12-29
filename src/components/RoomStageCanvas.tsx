import { useRef, useState, useEffect, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Image as ImageIcon,
  ArrowRight,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  CanvasTool,
  MakeoverScene,
  RoomPointer,
  StageDisplayMode,
} from '../types/studio';
import {
  clampPercent,
  computePointerLeaderPath,
  CATEGORY_LABELS,
} from '../utils/studioMath';
import { ItemArtwork } from './ItemArtwork';

interface RoomStageCanvasProps {
  projectTitle: string;
  scene: MakeoverScene;
  sceneIndex: number;
  totalScenes: number;
  nextScene?: MakeoverScene;
  selectedPointerId: string | null;
  tool: CanvasTool;
  displayMode: StageDisplayMode;
  captionText?: string;
  showAllPointers?: boolean;
  onSelectPointer: (id: string) => void;
  onAddPointerAt: (x: number, y: number) => void;
  onMovePointer: (id: string, x: number, y: number) => void;
  onApplyToRoom?: () => void;
  onDismissItemPreview?: () => void;
  cleanMode?: boolean;
}

function getCornerClasses(corner: RoomPointer['item']['previewCorner']): string {
  switch (corner) {
    case 'top-left':
      return 'top-4 left-4';
    case 'top-right':
      return 'top-4 right-4';
    case 'bottom-left':
      return 'bottom-20 left-4';
    case 'bottom-right':
      return 'bottom-20 right-4';
  }
}

export function RoomStageCanvas({
  projectTitle,
  scene,
  sceneIndex,
  totalScenes,
  nextScene,
  selectedPointerId,
  tool,
  displayMode,
  captionText,
  showAllPointers = true,
  onSelectPointer,
  onAddPointerAt,
  onMovePointer,
  onApplyToRoom,
  onDismissItemPreview,
  cleanMode = false,
}: RoomStageCanvasProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [comparePercent, setComparePercent] = useState(50);
  const [draggingCompare, setDraggingCompare] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [nextImgError, setNextImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
    setNextImgError(false);
  }, [scene.imageUrl, nextScene?.imageUrl]);

  useEffect(() => {
    if (!draggingId && !draggingCompare) return;

    function handleMove(e: MouseEvent) {
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const px = clampPercent(((e.clientX - rect.left) / rect.width) * 100, 2, 98);
      const py = clampPercent(((e.clientY - rect.top) / rect.height) * 100, 4, 96);

      if (draggingCompare) {
        setComparePercent(clampPercent(((e.clientX - rect.left) / rect.width) * 100, 4, 96));
      } else if (draggingId) {
        onMovePointer(draggingId, px, py);
      }
    }

    function handleUp() {
      setDraggingId(null);
      setDraggingCompare(false);
    }

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [draggingId, draggingCompare, onMovePointer]);

  function handleCanvasClick(e: ReactMouseEvent<HTMLDivElement>) {
    if (tool !== 'add_pointer' || cleanMode) return;
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = clampPercent(((e.clientX - rect.left) / rect.width) * 100, 4, 96);
    const y = clampPercent(((e.clientY - rect.top) / rect.height) * 100, 6, 94);
    onAddPointerAt(x, y);
  }

  const activePointer =
    scene.pointers.find((p) => p.id === selectedPointerId) ?? null;

  const showItemPreview =
    displayMode === 'preview_item' && activePointer !== null;
  const showAppliedOverlay = displayMode === 'applied' && Boolean(nextScene);
  const showCompare = displayMode === 'compare' && Boolean(nextScene);

  return (
    <div
      ref={stageRef}
      data-testid="room-stage-canvas"
      data-display-mode={displayMode}
      onClick={handleCanvasClick}
      className={`relative w-full aspect-video max-h-full overflow-hidden rounded-lg bg-[#0d0d11] border border-[var(--color-hairline-strong)] select-none ${
        tool === 'add_pointer' && !cleanMode ? 'cursor-crosshair' : 'cursor-default'
      }`}
    >
      {/* Base Room Image */}
      {!imgError ? (
        <img
          key={scene.id}
          src={scene.imageUrl}
          alt={scene.imageAlt || scene.title}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="absolute inset-0 w-full h-full object-cover animate-stage-fade pointer-events-none"
          draggable={false}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-[#16161c] to-[#0e0e12] text-[var(--color-ink-muted)]">
          <ImageIcon className="w-10 h-10 mb-2 opacity-60" aria-hidden="true" />
          <p className="text-sm font-medium">{scene.title}</p>
          <p className="text-xs text-[var(--color-ink-subtle)] mt-1">
            Upload a replacement room frame in the Stage panel.
          </p>
        </div>
      )}

      {/* Applied Full Transformation Layer (crossfade to next room stage) */}
      {showAppliedOverlay && nextScene && !nextImgError && (
        <img
          key={`next-${nextScene.id}`}
          src={nextScene.imageUrl}
          alt={nextScene.imageAlt || nextScene.title}
          referrerPolicy="no-referrer"
          onError={() => setNextImgError(true)}
          className="absolute inset-0 w-full h-full object-cover animate-stage-fade pointer-events-none"
          draggable={false}
        />
      )}

      {/* Split Before / After Compare Layer */}
      {showCompare && nextScene && (
        <>
          <div
            className="absolute inset-0 overflow-hidden pointer-events-none"
            style={{ clipPath: `inset(0 0 0 ${comparePercent}%)` }}
          >
            {!nextImgError ? (
              <img
                src={nextScene.imageUrl}
                alt={`After: ${nextScene.title}`}
                referrerPolicy="no-referrer"
                onError={() => setNextImgError(true)}
                className="w-full h-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="w-full h-full bg-[#18181f]" />
            )}
          </div>
          <div
            className="absolute inset-y-0 z-20 flex items-center"
            style={{ left: `${comparePercent}%`, transform: 'translateX(-50%)' }}
          >
            <div className="h-full w-[2px] bg-[var(--color-accent)] shadow-[0_0_12px_rgba(0,0,0,0.8)]" />
            <button
              type="button"
              aria-label="Drag to compare before and after room"
              onMouseDown={(e) => {
                e.stopPropagation();
                setDraggingCompare(true);
              }}
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-9 h-9 rounded-full bg-[var(--color-accent)] text-[var(--color-accent-ink)] flex items-center justify-center shadow-lg cursor-ew-resize focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <div className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded bg-black/75 text-xs font-medium text-white pointer-events-none">
            Before · {scene.title}
          </div>
          <div className="absolute top-3 right-3 z-10 px-2.5 py-1 rounded bg-black/75 text-xs font-medium text-[var(--color-accent)] pointer-events-none">
            After · {nextScene.title}
          </div>
        </>
      )}

      {/* Subtle top-left editorial frame label (hidden during compare) */}
      {!showCompare && (
        <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/75 via-black/30 to-transparent pointer-events-none flex items-start justify-between px-4 pt-3">
          <p className="text-xs font-medium text-white/95 tracking-wide">
            <span>{projectTitle}</span>
            <span className="mx-2 text-white/50" aria-hidden="true">·</span>
            <span className="text-white/80">
              Stage {sceneIndex + 1} of {totalScenes}:{' '}
              {showAppliedOverlay && nextScene ? nextScene.title : scene.title}
            </span>
          </p>
          {showAppliedOverlay && nextScene && (
            <span className="px-2.5 py-1 rounded bg-[#0d0d11]/85 border border-[var(--color-accent)]/60 text-[11px] font-semibold text-[var(--color-accent)]">
              Changes Applied
            </span>
          )}
        </div>
      )}

      {/* Interactive SVG Leader Line when Item Preview Card is on screen */}
      {showItemPreview && activePointer && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 w-full h-full pointer-events-none z-10"
          aria-hidden="true"
        >
          <path
            d={computePointerLeaderPath(
              activePointer.item.previewCorner,
              activePointer.x,
              activePointer.y
            )}
            fill="none"
            stroke="#d99b26"
            strokeWidth="0.45"
            strokeDasharray="1.6 1.2"
            className="animate-dash-line"
          />
        </svg>
      )}

      {/* Room Pointer Pins */}
      {!showCompare &&
        !showAppliedOverlay &&
        scene.pointers.map((pointer, idx) => {
          const isSelected = pointer.id === selectedPointerId;
          if (!showAllPointers && !isSelected) return null;

          return (
            <div
              key={pointer.id}
              style={{
                left: `${pointer.x}%`,
                top: `${pointer.y}%`,
                transform: 'translate(-50%, -50%)',
              }}
              className={`absolute z-20 ${isSelected ? 'z-30' : ''}`}
            >
              {/* Crisp focus halo for active pointer */}
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -m-2.5 rounded-full border border-[var(--color-accent)]/75 bg-[var(--color-accent)]/15"
                />
              )}

              <button
                type="button"
                aria-label={`Pointer ${idx + 1}: ${pointer.label}`}
                aria-pressed={isSelected}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  onSelectPointer(pointer.id);
                  if (!cleanMode && tool === 'select') {
                    setDraggingId(pointer.id);
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPointer(pointer.id);
                }}
                className={`relative w-8 h-8 rounded-full font-mono text-xs font-semibold flex items-center justify-center shadow-lg transition-transform tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                  isSelected
                    ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)] scale-110 ring-2 ring-white/90'
                    : 'bg-[#101015]/88 text-white border border-white/60 hover:bg-[var(--color-accent)] hover:text-[var(--color-accent-ink)] hover:border-transparent'
                } ${!cleanMode && tool === 'select' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
              >
                {idx + 1}
              </button>

              {/* Floating Pin Label (smartly flips above pin when near bottom subtitles) */}
              <div
                className={`absolute left-1/2 -translate-x-1/2 ${
                  pointer.y > 70 ? 'bottom-full mb-2.5' : 'top-full mt-2'
                } px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap pointer-events-none shadow-md transition-opacity ${
                  isSelected
                    ? 'bg-[#0e0e13]/92 text-white border border-[var(--color-accent)]/60 opacity-100'
                    : showItemPreview
                    ? 'bg-[#0e0e13]/85 text-white/90 border border-white/15 opacity-0'
                    : 'bg-[#0e0e13]/80 text-white/90 border border-white/15 opacity-90'
                }`}
              >
                {pointer.label}
              </div>
            </div>
          );
        })}

      {/* "ITEM APPEARS FIRST ON SCREEN" Floating Editorial Preview Card */}
      {showItemPreview && activePointer && (
        <div
          data-testid="item-preview-card"
          onClick={(e) => e.stopPropagation()}
          className={`absolute z-30 w-[290px] sm:w-[320px] max-w-[calc(100%-2rem)] rounded-lg bg-[#111116]/94 backdrop-blur-md border border-[var(--color-accent)]/60 p-4 shadow-2xl animate-item-enter ${getCornerClasses(
            activePointer.item.previewCorner
          )}`}
        >
          <div className="flex items-start justify-between gap-2 mb-2.5">
            <p className="text-[11px] font-medium text-[var(--color-accent)] tracking-wide">
              <span>Introducing item</span>
              <span className="mx-1.5 text-white/40" aria-hidden="true">·</span>
              <span className="text-white/80">
                {CATEGORY_LABELS[activePointer.item.category]}
              </span>
            </p>
            {!cleanMode && onDismissItemPreview && (
              <button
                type="button"
                aria-label="Close item preview"
                onClick={onDismissItemPreview}
                className="text-[var(--color-ink-muted)] hover:text-white p-0.5 rounded focus:outline-none focus-visible:ring-1 focus-visible:ring-white"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex items-start gap-3">
            <ItemArtwork
              category={activePointer.item.category}
              swatches={activePointer.item.swatches}
            />
            <div className="min-w-0 flex-1">
              <h3 className="font-display text-base font-semibold text-white leading-snug">
                {activePointer.item.itemName}
              </h3>
              <p className="text-xs text-[var(--color-ink-muted)] mt-0.5 leading-snug">
                {activePointer.item.materialNote}
              </p>
            </div>
          </div>

          <p className="text-xs text-white/90 mt-3 leading-relaxed">
            {activePointer.item.blendReason}
          </p>

          <div className="flex items-center justify-between gap-3 mt-3 pt-2.5 border-t border-white/10">
            <div className="flex items-center gap-1.5" aria-label="Color palette swatches">
              {activePointer.item.swatches.slice(0, 4).map((hex, i) => (
                <span
                  key={`${hex}-${i}`}
                  title={hex}
                  style={{ backgroundColor: hex }}
                  className="w-4 h-4 rounded-full border border-white/30"
                />
              ))}
              {activePointer.item.estimatedPrice && (
                <span className="ml-2 font-mono text-[11px] text-white/80 tabular-nums">
                  {activePointer.item.estimatedPrice}
                </span>
              )}
            </div>

            {!cleanMode && nextScene && onApplyToRoom && (
              <button
                type="button"
                onClick={onApplyToRoom}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-semibold bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] transition-colors whitespace-nowrap shrink-0"
              >
                Apply to Room
                <ArrowRight className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Placement hint banner when Add Pointer tool is active */}
      {tool === 'add_pointer' && !cleanMode && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] text-xs font-semibold shadow-lg pointer-events-none">
          Click anywhere on the room to drop a new pointer
        </div>
      )}

      {/* Measured contrast lower-third subtitle scrim */}
      {captionText && !showCompare && (
        <div className="absolute inset-x-0 bottom-0 pt-10 pb-3.5 px-6 bg-gradient-to-t from-black/88 via-black/55 to-transparent pointer-events-none z-20 flex justify-center">
          <p className="max-w-3xl text-center text-xs sm:text-sm font-medium text-white leading-snug drop-shadow">
            {captionText}
          </p>
        </div>
      )}
    </div>
  );
}
