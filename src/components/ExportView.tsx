import { useRef, useState } from 'react';
import { Download, Film, FileText, FileJson, Square } from 'lucide-react';
import type { RoomProject } from '../types/studio';
import {
  buildFullScriptText,
  buildStoryboardExport,
  computeSceneTimeline,
  formatTimecode,
} from '../utils/studioMath';
import { renderProjectToWebM, triggerBlobDownload } from '../utils/videoExporter';

interface ExportViewProps {
  project: RoomProject;
}

export function ExportView({ project }: ExportViewProps) {
  const { totalSec } = computeSceneTimeline(project.scenes);
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const slug = project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  async function handleRenderVideo() {
    setError(null);
    setRendering(true);
    setProgress(2);
    setProgressLabel('Preparing canvas…');

    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      setVideoUrl(null);
      setVideoBlob(null);
    }

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const blob = await renderProjectToWebM(
        project,
        (p) => {
          setProgress(p.progress);
          setProgressLabel(p.label);
        },
        controller.signal
      );
      setVideoBlob(blob);
      setVideoUrl(URL.createObjectURL(blob));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Video export failed.';
      if (message !== 'Export cancelled.') setError(message);
    } finally {
      setRendering(false);
      abortRef.current = null;
    }
  }

  function handleDownloadScript() {
    const text = buildFullScriptText(project);
    triggerBlobDownload(
      new Blob([text], { type: 'text/plain;charset=utf-8' }),
      `${slug}-voiceover-script.txt`
    );
  }

  function handleDownloadStoryboard() {
    const json = JSON.stringify(buildStoryboardExport(project), null, 2);
    triggerBlobDownload(
      new Blob([json], { type: 'application/json' }),
      `${slug}-storyboard.json`
    );
  }

  return (
    <main className="flex-1 overflow-y-auto px-6 md:px-10 py-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="pb-6 border-b border-[var(--color-hairline)]">
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            Export for YouTube
          </h1>
          <p className="text-sm text-[var(--color-ink-muted)] mt-1.5 tabular-nums">
            <span>{project.title}</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span>1280 × 720 (16:9)</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span className="font-mono">{formatTimecode(totalSec)} runtime</span>
          </p>
        </div>

        {/* Primary Export Row: WebM Video Renderer */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 space-y-3">
            <div className="aspect-video w-full rounded-lg overflow-hidden bg-[var(--color-surface)] border border-[var(--color-hairline-strong)] flex items-center justify-center relative">
              {videoUrl ? (
                <video
                  controls
                  src={videoUrl}
                  className="w-full h-full object-cover"
                />
              ) : (
                <>
                  <img
                    src={project.scenes[0]?.imageUrl}
                    alt={project.scenes[0]?.imageAlt || project.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover opacity-35"
                  />
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                    <Film className="w-9 h-9 text-[var(--color-accent)] mb-2.5" aria-hidden="true" />
                    <p className="font-display text-lg font-semibold text-white">
                      {rendering ? progressLabel : 'Ready to render animated WebM'}
                    </p>
                    <p className="text-xs text-white/75 mt-1 max-w-sm leading-relaxed">
                      Bakes your room crossfades, animated pointers, dashed leader arrows, on-screen item preview cards, and lower-third subtitles into one downloadable clip.
                    </p>
                    {rendering && (
                      <div className="w-64 mt-4">
                        <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                          <div
                            className="h-full bg-[var(--color-accent)] transition-all duration-150"
                            style={{ width: `${progress}%` }}
                          />
                        </div>
                        <p className="font-mono text-[11px] text-white/80 mt-1.5 tabular-nums">
                          {progress}%
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            {error && (
              <p role="alert" className="text-xs text-red-300">
                {error}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 space-y-5">
            <div className="space-y-3">
              <h2 className="font-display text-lg font-semibold text-[var(--color-ink)]">
                01. Rendered Video Clip
              </h2>
              <p className="text-xs text-[var(--color-ink-muted)] leading-relaxed">
                Renders in real time right inside your browser so your footage stays private. For voiceover audio tracks, play your generated WAV audio during screen recording or combine in your video editor.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                {!rendering ? (
                  <button
                    type="button"
                    onClick={handleRenderVideo}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] text-xs font-semibold transition-colors"
                  >
                    <Film className="w-3.5 h-3.5" aria-hidden="true" />
                    {videoBlob ? 'Render Again' : 'Render WebM Video'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-red-600 text-white hover:bg-red-500 text-xs font-semibold transition-colors"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    Cancel Render
                  </button>
                )}

                {videoBlob && (
                  <button
                    type="button"
                    onClick={() => triggerBlobDownload(videoBlob, `${slug}-makeover.webm`)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface-elevated)] text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-accent)] transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Download WebM
                  </button>
                )}
              </div>
            </div>

            <div className="pt-5 border-t border-[var(--color-hairline)] space-y-3">
              <h2 className="font-display text-lg font-semibold text-[var(--color-ink)]">
                02. Companion Assets
              </h2>
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleDownloadScript}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] text-left transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <FileText className="w-4 h-4 text-[var(--color-ink-muted)]" aria-hidden="true" />
                    <span>
                      <span className="block text-xs font-semibold text-[var(--color-ink)]">
                        Voiceover Script (.txt)
                      </span>
                      <span className="block text-[11px] text-[var(--color-ink-subtle)]">
                        Timestamped narration, pointers, and item cues
                      </span>
                    </span>
                  </span>
                  <Download className="w-4 h-4 text-[var(--color-ink-muted)]" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={handleDownloadStoryboard}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] text-left transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <FileJson className="w-4 h-4 text-[var(--color-ink-muted)]" aria-hidden="true" />
                    <span>
                      <span className="block text-xs font-semibold text-[var(--color-ink)]">
                        Project Storyboard (.json)
                      </span>
                      <span className="block text-[11px] text-[var(--color-ink-subtle)]">
                        Coordinates, item palettes, and timing metadata
                      </span>
                    </span>
                  </span>
                  <Download className="w-4 h-4 text-[var(--color-ink-muted)]" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
