import { useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { RoomProject } from '../types/studio';
import {
  computeSceneTimeline,
  formatTimecode,
  resolvePlaybackState,
} from '../utils/studioMath';
import { RoomStageCanvas } from './RoomStageCanvas';

interface PreviewOverlayProps {
  project: RoomProject;
  initialSceneIndex: number;
  onClose: () => void;
}

export function PreviewOverlay({
  project,
  initialSceneIndex,
  onClose,
}: PreviewOverlayProps) {
  const { segments, totalSec } = computeSceneTimeline(project.scenes);
  const startAt = segments[initialSceneIndex]?.startSec ?? 0;

  const [timeSec, setTimeSec] = useState(startAt);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [cleanRecordMode, setCleanRecordMode] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lastSceneAudioRef = useRef<string | null>(null);

  const state = resolvePlaybackState(project.scenes, timeSec);
  const activeScene = project.scenes[state.sceneIndex];
  const nextScene = project.scenes[state.sceneIndex + 1];

  // Auto-advance timer
  useEffect(() => {
    if (!playing) return;
    let lastTs = performance.now();
    let rafId = 0;

    function tick(now: number) {
      const dt = Math.min(0.15, (now - lastTs) / 1000);
      lastTs = now;
      setTimeSec((prev) => {
        const next = prev + dt;
        if (next >= totalSec) {
          setPlaying(false);
          return totalSec;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, totalSec]);

  // Play recorded/generated WAV audio for current scene if present
  useEffect(() => {
    if (!playing || muted) {
      audioRef.current?.pause();
      return;
    }
    if (activeScene?.audioDataUrl && lastSceneAudioRef.current !== activeScene.id) {
      lastSceneAudioRef.current = activeScene.id;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = activeScene.audioDataUrl;
        audioRef.current.play().catch(() => {});
      }
    } else if (!activeScene?.audioDataUrl) {
      audioRef.current?.pause();
      lastSceneAudioRef.current = null;
    }
  }, [activeScene?.id, activeScene?.audioDataUrl, playing, muted]);

  // Keyboard shortcuts
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      }
      if (e.key === 'ArrowRight') {
        setTimeSec((t) => Math.min(totalSec, t + 3));
      }
      if (e.key === 'ArrowLeft') {
        setTimeSec((t) => Math.max(0, t - 3));
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, totalSec]);

  const phaseLabel =
    state.phase === 'intro'
      ? 'Stage Intro'
      : state.phase === 'pointer_explain'
      ? 'Explaining Spot'
      : state.phase === 'item_preview'
      ? 'Item Preview On Screen'
      : 'Applied to Room';

  const displayMode =
    state.phase === 'item_preview'
      ? 'preview_item'
      : state.phase === 'applied_reveal'
      ? 'applied'
      : 'explain';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="YouTube makeover video preview"
      className="fixed inset-0 z-50 bg-[#050507] flex flex-col justify-between p-4 sm:p-6"
    >
      <audio ref={audioRef} className="hidden" />

      {/* Top minimal chrome */}
      {!cleanRecordMode && (
        <div className="flex items-center justify-between gap-4 pb-3">
          <div className="flex items-center gap-2 text-xs text-[var(--color-ink-muted)]">
            <span className="font-display text-sm font-semibold text-white">
              {project.title}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--color-accent)] font-medium">{phaseLabel}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCleanRecordMode(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink-muted)] hover:text-white transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              Hide Controls
            </button>
            <button
              type="button"
              aria-label="Close preview"
              onClick={onClose}
              className="p-2 rounded border border-[var(--color-hairline-strong)] text-[var(--color-ink-muted)] hover:text-white transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Centered 16:9 Stage */}
      <div className="flex-1 flex items-center justify-center min-h-0">
        <div className="w-full max-w-5xl">
          {activeScene && (
            <RoomStageCanvas
              projectTitle={project.title}
              scene={activeScene}
              sceneIndex={state.sceneIndex}
              totalScenes={project.scenes.length}
              nextScene={nextScene}
              selectedPointerId={state.activePointerId}
              tool="select"
              displayMode={displayMode}
              captionText={state.captionText}
              showAllPointers={false}
              cleanMode={true}
              onSelectPointer={() => {}}
              onAddPointerAt={() => {}}
              onMovePointer={() => {}}
            />
          )}
        </div>
      </div>

      {/* Bottom Playback Scrubber */}
      {!cleanRecordMode ? (
        <div className="pt-4 max-w-5xl w-full mx-auto space-y-2.5">
          <input
            type="range"
            aria-label="Playback timeline scrubber"
            min={0}
            max={totalSec || 1}
            step={0.1}
            value={timeSec}
            onChange={(e) => {
              lastSceneAudioRef.current = null;
              setTimeSec(Number(e.target.value));
            }}
            className="w-full accent-[var(--color-accent)] cursor-pointer"
          />

          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                onClick={() => {
                  if (timeSec >= totalSec) {
                    setTimeSec(0);
                    lastSceneAudioRef.current = null;
                  }
                  setPlaying((p) => !p);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] text-xs font-semibold hover:bg-[var(--color-accent-hover)] transition-colors"
              >
                {playing ? (
                  <>
                    <Pause className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    Play
                  </>
                )}
              </button>

              <button
                type="button"
                aria-label="Restart from beginning"
                onClick={() => {
                  setTimeSec(0);
                  lastSceneAudioRef.current = null;
                  setPlaying(true);
                }}
                className="p-2 rounded-md border border-[var(--color-hairline-strong)] text-[var(--color-ink-muted)] hover:text-white transition-colors"
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                onClick={() => setMuted((m) => !m)}
                className="p-2 rounded-md border border-[var(--color-hairline-strong)] text-[var(--color-ink-muted)] hover:text-white transition-colors"
              >
                {muted ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>

            <p className="font-mono text-xs text-[var(--color-ink-muted)] tabular-nums">
              {formatTimecode(timeSec)} / {formatTimecode(totalSec)}
            </p>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setCleanRecordMode(false)}
          className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-black/70 text-xs text-white/80 hover:text-white border border-white/20"
        >
          <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
          Show Controls
        </button>
      )}
    </div>
  );
}
