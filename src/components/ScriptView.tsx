import { useState } from 'react';
import { Copy, Check, Download, Wand2, Volume2 } from 'lucide-react';
import type { MakeoverScene, RoomProject } from '../types/studio';
import {
  buildFullScriptText,
  computeSceneTimeline,
  formatTimecode,
} from '../utils/studioMath';
import { triggerBlobDownload } from '../utils/videoExporter';

interface ScriptViewProps {
  project: RoomProject;
  onUpdateSceneById: (sceneId: string, patch: Partial<MakeoverScene>) => void;
}

export function ScriptView({ project, onUpdateSceneById }: ScriptViewProps) {
  const { segments, totalSec } = computeSceneTimeline(project.scenes);
  const [copied, setCopied] = useState(false);
  const [busySceneId, setBusySceneId] = useState<string | null>(null);
  const [ttsBusyId, setTtsBusyId] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  async function handleCopy() {
    const text = buildFullScriptText(project);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setStatusError('Could not copy to clipboard automatically. Use Download Script instead.');
    }
  }

  function handleDownload() {
    const text = buildFullScriptText(project);
    const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    triggerBlobDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${slug}-script.txt`);
  }

  async function handleDraftStage(sceneIndex: number) {
    const scene = project.scenes[sceneIndex];
    const nextScene = project.scenes[sceneIndex + 1];
    setStatusError(null);
    setBusySceneId(scene.id);
    try {
      const res = await fetch('/api/ai/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomTitle: project.title,
          sceneTitle: scene.title,
          sceneSummary: scene.summary,
          nextSceneTitle: nextScene?.title ?? '',
          pointers: scene.pointers.map((p) => ({
            id: p.id,
            label: p.label,
            itemName: p.item.itemName,
            materialNote: p.item.materialNote,
            x: p.x,
            y: p.y,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusError(data.error || 'Could not draft stage script.');
        return;
      }

      const pointerUpdates = Array.isArray(data.pointerScripts) ? data.pointerScripts : [];
      onUpdateSceneById(scene.id, {
        introLine: data.introLine || scene.introLine,
        applyTransitionNote: data.applyTransitionNote || scene.applyTransitionNote,
        pointers: scene.pointers.map((p) => {
          const match = pointerUpdates.find((ps: { id?: string }) => ps.id === p.id);
          return match
            ? {
                ...p,
                voiceoverLine: match.voiceoverLine || p.voiceoverLine,
                item: { ...p.item, blendReason: match.blendReason || p.item.blendReason },
              }
            : p;
        }),
      });
    } catch {
      setStatusError('Unable to reach the script drafting service.');
    } finally {
      setBusySceneId(null);
    }
  }

  async function handleGenerateStageAudio(sceneIndex: number) {
    const scene = project.scenes[sceneIndex];
    const hasNext = sceneIndex < project.scenes.length - 1;
    const text = [
      scene.introLine,
      ...scene.pointers.map((p) => p.voiceoverLine),
      hasNext ? scene.applyTransitionNote : '',
    ]
      .filter(Boolean)
      .join(' ');
    if (!text.trim()) {
      setStatusError('Add voiceover lines before generating audio.');
      return;
    }

    setStatusError(null);
    setTtsBusyId(scene.id);
    try {
      const res = await fetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice: scene.audioVoice ?? 'Kore' }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusError(data.error || 'Could not generate voiceover audio.');
        return;
      }
      onUpdateSceneById(scene.id, { audioDataUrl: data.dataUrl, audioVoice: data.voice });
    } catch {
      setStatusError('Unable to reach the voice generation service.');
    } finally {
      setTtsBusyId(null);
    }
  }

  return (
    <main className="flex-1 overflow-y-auto px-6 md:px-10 py-8">
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--color-hairline)]">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
              Voiceover Script
            </h1>
            <p className="text-sm text-[var(--color-ink-muted)] mt-1.5 tabular-nums">
              <span>{project.title}</span>
              <span className="mx-2" aria-hidden="true">·</span>
              <span>{project.scenes.length} stages</span>
              <span className="mx-2" aria-hidden="true">·</span>
              <span className="font-mono">{formatTimecode(totalSec)} runtime</span>
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] text-xs font-medium text-[var(--color-ink)] hover:border-white/30 transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-[var(--color-accent)]" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Script'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] text-xs font-semibold transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download .txt
            </button>
          </div>
        </div>

        {statusError && (
          <div
            role="alert"
            className="p-3.5 rounded-md bg-red-950/50 border border-red-400/40 text-xs text-red-100"
          >
            {statusError}
          </div>
        )}

        <div className="divide-y divide-[var(--color-hairline)]">
          {project.scenes.map((scene, index) => {
            const seg = segments[index];
            return (
              <section key={scene.id} className="py-7 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-mono text-xs text-[var(--color-accent)] tabular-nums">
                      {formatTimecode(seg.startSec)} – {formatTimecode(seg.endSec)}
                    </p>
                    <h2 className="font-display text-xl font-semibold text-[var(--color-ink)] mt-0.5">
                      0{index + 1}. {scene.title}
                    </h2>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDraftStage(index)}
                      disabled={busySceneId === scene.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-accent)] disabled:opacity-60 transition-colors"
                    >
                      <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {busySceneId === scene.id ? 'Drafting…' : 'Draft Lines'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleGenerateStageAudio(index)}
                      disabled={ttsBusyId === scene.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-accent)] disabled:opacity-60 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {ttsBusyId === scene.id ? 'Rendering…' : 'Generate Voice'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-5 items-start">
                  <div className="space-y-2">
                    <img
                      src={scene.imageUrl}
                      alt={scene.imageAlt || scene.title}
                      referrerPolicy="no-referrer"
                      className="w-full aspect-video object-cover rounded-md border border-[var(--color-hairline-strong)]"
                    />
                    {scene.audioDataUrl && (
                      <audio controls src={scene.audioDataUrl} className="w-full h-8" />
                    )}
                  </div>

                  <div className="space-y-4">
                    <div>
                      <p className="text-[11px] font-medium text-[var(--color-ink-subtle)] mb-1">
                        Opening line
                      </p>
                      <p className="text-sm text-[var(--color-ink)] leading-relaxed">
                        {scene.introLine}
                      </p>
                    </div>

                    {scene.pointers.map((pointer, pi) => (
                      <div key={pointer.id} className="pl-4 border-l border-[var(--color-hairline-strong)] space-y-1">
                        <p className="text-xs font-medium text-[var(--color-accent)]">
                          <span>Pointer {pi + 1}: {pointer.label}</span>
                          <span className="mx-1.5 text-[var(--color-ink-subtle)]" aria-hidden="true">·</span>
                          <span className="text-[var(--color-ink-muted)]">
                            Shows {pointer.item.itemName} on screen first
                          </span>
                        </p>
                        <p className="text-sm text-[var(--color-ink)] leading-relaxed">
                          {pointer.voiceoverLine}
                        </p>
                      </div>
                    ))}

                    {index < project.scenes.length - 1 && scene.applyTransitionNote && (
                      <p className="text-xs text-[var(--color-ink-muted)] pt-1">
                        <span className="font-semibold text-[var(--color-ink)]">Apply to room transition: </span>
                        {scene.applyTransitionNote}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
