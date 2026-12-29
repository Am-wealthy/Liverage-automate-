import { useRef, useState } from 'react';
import { Plus, Upload, ArrowRight, Trash2 } from 'lucide-react';
import type { RoomArchetype, RoomProject } from '../types/studio';
import { computeSceneTimeline, formatTimecode, validateImageFile } from '../utils/studioMath';

interface RoomsGalleryProps {
  projects: RoomProject[];
  activeProjectId: string;
  onOpenProject: (id: string) => void;
  onCreateProject: (project: RoomProject) => void;
  onDeleteProject: (id: string) => void;
}

export function RoomsGallery({
  projects,
  activeProjectId,
  onOpenProject,
  onCreateProject,
  onDeleteProject,
}: RoomsGalleryProps) {
  const [title, setTitle] = useState('');
  const [archetype, setArchetype] = useState<RoomArchetype>('bachelor');
  const [audience, setAudience] = useState('YouTube interior design viewers');
  const [uploadedUrl, setUploadedUrl] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  function handleFile(file: File | undefined) {
    if (!file) return;
    setFormError(null);
    const check = validateImageFile(file.type, file.size);
    if (!check.valid) {
      setFormError(check.reason);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setUploadedUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError('Give your new room episode a title.');
      return;
    }
    if (!uploadedUrl) {
      setFormError('Upload a starting room photo (JPG, PNG, or WebP).');
      return;
    }

    const id = `room-${Date.now()}`;
    const newProject: RoomProject = {
      id,
      title: cleanTitle,
      archetype,
      subtitle: 'Custom room makeover storyboard.',
      targetAudience: audience.trim() || 'YouTube viewers',
      colorPalette: ['#2E3035', '#D99B26', '#E4DEC9'],
      updatedAt: new Date().toISOString(),
      scenes: [
        {
          id: `${id}-s0`,
          title: 'Starting Room',
          summary: 'Clean baseline room before styling polish.',
          imageUrl: uploadedUrl,
          imageAlt: `${cleanTitle} starting room`,
          introLine: `Welcome to ${cleanTitle}. Let us walk through each spot we can elevate so the entire room blends together.`,
          applyTransitionNote: 'Now watch how the room transforms once every change is applied.',
          durationSec: 14,
          isBase: true,
          pointers: [],
        },
      ],
    };

    onCreateProject(newProject);
    setTitle('');
    setUploadedUrl('');
    setFormError(null);
  }

  return (
    <main className="flex-1 overflow-y-auto px-6 md:px-10 py-8">
      <div className="max-w-6xl mx-auto space-y-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[var(--color-hairline)]">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
              Room Makeover Library
            </h1>
            <p className="text-sm text-[var(--color-ink-muted)] mt-1.5 max-w-2xl">
              Open a ready-made bachelor or spinster room sequence with pre-timed pointers, or upload your own starting room to build a new YouTube episode.
            </p>
          </div>
          <p className="text-xs text-[var(--color-ink-subtle)] tabular-nums shrink-0">
            {projects.length} {projects.length === 1 ? 'episode' : 'episodes'} saved locally
          </p>
        </div>

        {/* Project Grid */}
        <section aria-label="Saved room makeover episodes" className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {projects.map((project) => {
            const { totalSec } = computeSceneTimeline(project.scenes);
            const cover = project.scenes[0];
            const finalStage = project.scenes[project.scenes.length - 1];
            const isActive = project.id === activeProjectId;

            return (
              <article
                key={project.id}
                className={`flex flex-col rounded-lg border overflow-hidden bg-[var(--color-surface)] transition-colors ${
                  isActive
                    ? 'border-[var(--color-accent)]'
                    : 'border-[var(--color-hairline-strong)] hover:border-white/25'
                }`}
              >
                <div className="grid grid-cols-2 aspect-[16/7] bg-[#0e0e13]">
                  <div className="relative overflow-hidden border-r border-black/50">
                    <img
                      src={cover?.imageUrl}
                      alt={cover?.imageAlt || project.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white">
                      Before
                    </span>
                  </div>
                  <div className="relative overflow-hidden">
                    <img
                      src={finalStage?.imageUrl || cover?.imageUrl}
                      alt={finalStage?.imageAlt || project.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[10px] font-medium text-[var(--color-accent)]">
                      After
                    </span>
                  </div>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <p className="text-xs text-[var(--color-ink-subtle)] capitalize">
                      <span>{project.archetype}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="tabular-nums">{project.scenes.length} stages</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatTimecode(totalSec)}</span>
                    </p>
                    <h2 className="font-display text-xl font-semibold text-[var(--color-ink)] mt-1">
                      {project.title}
                    </h2>
                    <p className="text-xs text-[var(--color-ink-muted)] mt-1.5 leading-relaxed">
                      {project.subtitle}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-3 border-t border-[var(--color-hairline)]">
                    <div className="flex items-center gap-1.5" aria-label="Room palette">
                      {project.colorPalette.map((hex, idx) => (
                        <span
                          key={`${hex}-${idx}`}
                          style={{ backgroundColor: hex }}
                          className="w-3.5 h-3.5 rounded-full border border-white/25"
                          title={hex}
                        />
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      {projects.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Delete episode ${project.title}`}
                          onClick={() => onDeleteProject(project.id)}
                          className="p-2 rounded border border-[var(--color-hairline)] text-[var(--color-ink-subtle)] hover:text-red-300 hover:border-red-400/40 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenProject(project.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        {isActive ? 'Continue Editing' : 'Open in Studio'}
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </section>

        {/* Start New Custom Room Episode */}
        <section
          aria-label="Create custom room episode"
          className="pt-8 border-t border-[var(--color-hairline)]"
        >
          <h2 className="font-display text-lg font-semibold text-[var(--color-ink)] mb-4">
            Start a Custom Room Episode
          </h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 space-y-3">
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="w-full aspect-video rounded-lg border border-dashed border-[var(--color-hairline-strong)] bg-[var(--color-surface)] hover:border-[var(--color-accent)] transition-colors flex flex-col items-center justify-center overflow-hidden"
              >
                {uploadedUrl ? (
                  <img
                    src={uploadedUrl}
                    alt="Uploaded starting room preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="text-center px-4">
                    <Upload className="w-6 h-6 text-[var(--color-ink-muted)] mx-auto mb-2" aria-hidden="true" />
                    <p className="text-xs font-medium text-[var(--color-ink)]">
                      Upload Starting Room Photo
                    </p>
                    <p className="text-[11px] text-[var(--color-ink-subtle)] mt-1">
                      JPG, PNG, or WebP (16:9 recommended)
                    </p>
                  </div>
                )}
              </button>
            </div>

            <div className="lg:col-span-7 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="new-room-title" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                    Episode Title
                  </label>
                  <input
                    id="new-room-title"
                    type="text"
                    placeholder="e.g. Small Studio Living Makeover"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-md bg-[var(--color-surface)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] placeholder:text-[var(--color-ink-subtle)] focus:outline-none focus:border-[var(--color-accent)]"
                  />
                </div>
                <div>
                  <label htmlFor="new-room-type" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                    Room Style
                  </label>
                  <select
                    id="new-room-type"
                    value={archetype}
                    onChange={(e) => setArchetype(e.target.value as RoomArchetype)}
                    className="w-full px-3 py-2 rounded-md bg-[var(--color-surface)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                  >
                    <option value="bachelor">Bachelor Apartment</option>
                    <option value="spinster">Spinster Studio</option>
                    <option value="bedroom">Minimalist Bedroom</option>
                    <option value="living">Living Room</option>
                    <option value="custom">Custom Space</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="new-room-audience" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                  Target Viewers
                </label>
                <input
                  id="new-room-audience"
                  type="text"
                  value={audience}
                  onChange={(e) => setAudience(e.target.value)}
                  className="w-full px-3 py-2 rounded-md bg-[var(--color-surface)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                />
              </div>

              {formError && (
                <p role="alert" className="text-xs text-red-300">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[var(--color-surface-elevated)] border border-[var(--color-hairline-strong)] hover:border-[var(--color-accent)] text-xs font-semibold text-[var(--color-ink)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Create Episode
              </button>
            </div>
          </form>
        </section>
      </div>
    </main>
  );
}
