import { useRef, useState } from 'react';
import {
  ArrowRight,
  Mic,
  Square,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  Eye,
  AlertCircle,
} from 'lucide-react';
import type {
  ItemCategory,
  MakeoverScene,
  PreviewCorner,
  RoomPointer,
  RoomProject,
  StageDisplayMode,
  VoiceChoice,
} from '../types/studio';
import { CATEGORY_LABELS, validateImageFile } from '../utils/studioMath';

type InspectorTab = 'pointer' | 'voice' | 'stage';

const VOICES: VoiceChoice[] = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
const CORNERS: { id: PreviewCorner; label: string }[] = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

interface InspectorPanelProps {
  project: RoomProject;
  scene: MakeoverScene;
  sceneIndex: number;
  selectedPointerId: string | null;
  displayMode: StageDisplayMode;
  hasNextScene: boolean;
  onSelectPointer: (id: string) => void;
  onUpdatePointer: (pointerId: string, patch: Partial<RoomPointer>) => void;
  onUpdatePointerItem: (
    pointerId: string,
    patch: Partial<RoomPointer['item']>
  ) => void;
  onDeletePointer: (pointerId: string) => void;
  onUpdateScene: (patch: Partial<MakeoverScene>) => void;
  onDeleteScene: () => void;
  onChangeDisplayMode: (mode: StageDisplayMode) => void;
  onApplyToNextRoom: () => void;
  onShowError: (message: string | null) => void;
  errorMessage: string | null;
}

export function InspectorPanel({
  project,
  scene,
  sceneIndex,
  selectedPointerId,
  displayMode,
  hasNextScene,
  onSelectPointer,
  onUpdatePointer,
  onUpdatePointerItem,
  onDeletePointer,
  onUpdateScene,
  onDeleteScene,
  onChangeDisplayMode,
  onApplyToNextRoom,
  onShowError,
  errorMessage,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('pointer');
  const [drafting, setDrafting] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [voice, setVoice] = useState<VoiceChoice>(scene.audioVoice ?? 'Kore');
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedPointer =
    scene.pointers.find((p) => p.id === selectedPointerId) ?? scene.pointers[0] ?? null;

  async function handleDraftScript() {
    onShowError(null);
    setDrafting(true);
    try {
      const nextScene = project.scenes[sceneIndex + 1];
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
        onShowError(data.error || 'Could not draft script.');
        return;
      }

      const pointerUpdates = Array.isArray(data.pointerScripts)
        ? data.pointerScripts
        : [];
      const nextPointers = scene.pointers.map((p) => {
        const match = pointerUpdates.find((ps: { id?: string }) => ps.id === p.id);
        if (!match) return p;
        return {
          ...p,
          voiceoverLine: match.voiceoverLine || p.voiceoverLine,
          item: {
            ...p.item,
            blendReason: match.blendReason || p.item.blendReason,
          },
        };
      });

      onUpdateScene({
        introLine: data.introLine || scene.introLine,
        applyTransitionNote: data.applyTransitionNote || scene.applyTransitionNote,
        pointers: nextPointers,
      });
    } catch {
      onShowError('Unable to reach the script drafting service. Check your connection.');
    } finally {
      setDrafting(false);
    }
  }

  async function handleGenerateVoice() {
    onShowError(null);
    const fullText = [
      scene.introLine,
      ...scene.pointers.map((p) => p.voiceoverLine),
      hasNextScene ? scene.applyTransitionNote : '',
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (!fullText) {
      onShowError('Write or draft voiceover narration before generating audio.');
      return;
    }

    setSynthesizing(true);
    try {
      const res = await fetch('/api/ai/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: fullText,
          voice,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        onShowError(data.error || 'Could not generate voiceover audio.');
        return;
      }

      onUpdateScene({
        audioDataUrl: data.dataUrl,
        audioVoice: data.voice || voice,
      });
    } catch {
      onShowError('Unable to reach the voice generation service.');
    } finally {
      setSynthesizing(false);
    }
  }

  async function handleToggleMicRecord() {
    onShowError(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onShowError('Microphone recording is not available in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') {
            onUpdateScene({ audioDataUrl: reader.result });
          }
        };
        reader.readAsDataURL(blob);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      onShowError('Microphone access was blocked. Allow microphone permission to record.');
    }
  }

  function handleUploadFrame(file: File | undefined) {
    if (!file) return;
    onShowError(null);
    const check = validateImageFile(file.type, file.size);
    if (!check.valid) {
      onShowError(check.reason);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateScene({
          imageUrl: reader.result,
          imageAlt: `${scene.title} custom room frame`,
        });
      }
    };
    reader.readAsDataURL(file);
  }

  return (
    <aside
      aria-label="Scene and pointer inspector"
      className="w-full lg:w-[348px] shrink-0 border-t lg:border-t-0 lg:border-l border-[var(--color-hairline)] bg-[var(--color-surface)] flex flex-col min-h-0"
    >
      {/* Inspector Tab Strip */}
      <div
        role="tablist"
        aria-label="Inspector sections"
        className="h-11 shrink-0 border-b border-[var(--color-hairline)] px-4 flex items-center gap-6"
      >
        {(
          [
            { id: 'pointer', label: 'Pointer' },
            { id: 'voice', label: 'Voiceover' },
            { id: 'stage', label: 'Stage' },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`relative h-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] ${
                active
                  ? 'text-[var(--color-ink)]'
                  : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              {item.label}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--color-accent)]"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Inline error notice */}
      {errorMessage && (
        <div
          role="alert"
          className="mx-4 mt-3 p-3 rounded-md bg-red-950/50 border border-red-400/40 text-xs text-red-100 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-red-300 mt-0.5" aria-hidden="true" />
          <p className="leading-snug flex-1">{errorMessage}</p>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* TAB 1: POINTER & ITEM PREVIEW FIRST */}
        {tab === 'pointer' && (
          <>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[var(--color-ink-muted)]">
                  Pointers on Stage {sceneIndex + 1}
                </h2>
                <span className="font-mono text-[11px] text-[var(--color-ink-subtle)] tabular-nums">
                  {scene.pointers.length} total
                </span>
              </div>

              {scene.pointers.length === 0 ? (
                <p className="text-xs text-[var(--color-ink-muted)] py-3 leading-relaxed">
                  No pointers on this stage yet. Choose <strong className="text-[var(--color-ink)]">Add Pointer</strong> beneath the room image and click any spot you want to explain.
                </p>
              ) : (
                <div className="space-y-1">
                  {scene.pointers.map((p, idx) => {
                    const active = selectedPointer?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectPointer(p.id)}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left transition-colors ${
                          active
                            ? 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)] border border-[var(--color-accent)]/60'
                            : 'text-[var(--color-ink-muted)] hover:bg-white/5 hover:text-[var(--color-ink)] border border-transparent'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full font-mono text-[10px] font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                            active
                              ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                              : 'bg-white/10 text-white/80'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span className="text-xs font-medium truncate flex-1">{p.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {selectedPointer && (
              <div className="pt-4 border-t border-[var(--color-hairline)] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeDisplayMode(
                        displayMode === 'preview_item' ? 'explain' : 'preview_item'
                      )
                    }
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold transition-colors ${
                      displayMode === 'preview_item'
                        ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                        : 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)] border border-[var(--color-hairline-strong)] hover:border-[var(--color-accent)]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    {displayMode === 'preview_item' ? 'Item On Screen' : 'Preview Item First'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete pointer ${selectedPointer.label}`}
                    onClick={() => onDeletePointer(selectedPointer.id)}
                    className="p-2 rounded-md border border-[var(--color-hairline)] text-[var(--color-ink-muted)] hover:text-red-300 hover:border-red-400/40 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div>
                  <label htmlFor="ptr-label" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                    Pointer Callout Label
                  </label>
                  <input
                    id="ptr-label"
                    type="text"
                    value={selectedPointer.label}
                    onChange={(e) =>
                      onUpdatePointer(selectedPointer.id, { label: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ptr-x" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                      Horizontal (X%)
                    </label>
                    <input
                      id="ptr-x"
                      type="number"
                      min={3}
                      max={97}
                      value={selectedPointer.x}
                      onChange={(e) =>
                        onUpdatePointer(selectedPointer.id, { x: Number(e.target.value) })
                      }
                      className="w-full px-3 py-1.5 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] font-mono text-xs text-[var(--color-ink)] tabular-nums focus:outline-none focus:border-[var(--color-accent)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="ptr-y" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                      Vertical (Y%)
                    </label>
                    <input
                      id="ptr-y"
                      type="number"
                      min={4}
                      max={96}
                      value={selectedPointer.y}
                      onChange={(e) =>
                        onUpdatePointer(selectedPointer.id, { y: Number(e.target.value) })
                      }
                      className="w-full px-3 py-1.5 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] font-mono text-xs text-[var(--color-ink)] tabular-nums focus:outline-none focus:border-[var(--color-accent)]"
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--color-hairline)] space-y-3">
                  <p className="text-xs font-semibold text-[var(--color-ink)]">
                    Item Preview Card (Appears First)
                  </p>

                  <div>
                    <label htmlFor="item-name" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                      Item to Add
                    </label>
                    <input
                      id="item-name"
                      type="text"
                      value={selectedPointer.item.itemName}
                      onChange={(e) =>
                        onUpdatePointerItem(selectedPointer.id, { itemName: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="item-cat" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                        Category
                      </label>
                      <select
                        id="item-cat"
                        value={selectedPointer.item.category}
                        onChange={(e) =>
                          onUpdatePointerItem(selectedPointer.id, {
                            category: e.target.value as ItemCategory,
                          })
                        }
                        className="w-full px-2.5 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                      >
                        {(Object.keys(CATEGORY_LABELS) as ItemCategory[]).map((cat) => (
                          <option key={cat} value={cat}>
                            {CATEGORY_LABELS[cat]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="item-corner" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                        Screen Corner
                      </label>
                      <select
                        id="item-corner"
                        value={selectedPointer.item.previewCorner}
                        onChange={(e) =>
                          onUpdatePointerItem(selectedPointer.id, {
                            previewCorner: e.target.value as PreviewCorner,
                          })
                        }
                        className="w-full px-2.5 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                      >
                        {CORNERS.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="item-mat" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                      Material & Size Note
                    </label>
                    <input
                      id="item-mat"
                      type="text"
                      value={selectedPointer.item.materialNote}
                      onChange={(e) =>
                        onUpdatePointerItem(selectedPointer.id, { materialNote: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                    />
                  </div>

                  <div>
                    <label htmlFor="item-blend" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                      Why It Blends
                    </label>
                    <textarea
                      id="item-blend"
                      rows={2}
                      value={selectedPointer.item.blendReason}
                      onChange={(e) =>
                        onUpdatePointerItem(selectedPointer.id, { blendReason: e.target.value })
                      }
                      className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] leading-relaxed focus:outline-none focus:border-[var(--color-accent)] resize-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="item-price" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                      Price Tag (Optional)
                    </label>
                    <input
                      id="item-price"
                      type="text"
                      value={selectedPointer.item.estimatedPrice}
                      onChange={(e) =>
                        onUpdatePointerItem(selectedPointer.id, { estimatedPrice: e.target.value })
                      }
                      className="w-full px-3 py-1.5 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] font-mono text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                    />
                  </div>
                </div>

                {hasNextScene && (
                  <button
                    type="button"
                    onClick={onApplyToNextRoom}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] text-xs font-semibold transition-colors"
                  >
                    Apply Changes to Whole Room
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </>
        )}

        {/* TAB 2: VOICEOVER SCRIPT & AUDIO */}
        {tab === 'voice' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDraftScript}
                disabled={drafting}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[var(--color-surface-elevated)] border border-[var(--color-hairline-strong)] hover:border-[var(--color-accent)] text-xs font-semibold text-[var(--color-ink)] disabled:opacity-60 transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                {drafting ? 'Drafting…' : 'Draft Script'}
              </button>

              <button
                type="button"
                onClick={handleToggleMicRecord}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold border transition-colors ${
                  recording
                    ? 'bg-red-600 text-white border-red-500'
                    : 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)] border-[var(--color-hairline-strong)] hover:border-white/40'
                }`}
              >
                {recording ? (
                  <>
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Stop
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                    Record
                  </>
                )}
              </button>
            </div>

            <div>
              <label htmlFor="vo-intro" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                Stage Intro Line
              </label>
              <textarea
                id="vo-intro"
                rows={3}
                value={scene.introLine}
                onChange={(e) => onUpdateScene({ introLine: e.target.value })}
                className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] leading-relaxed focus:outline-none focus:border-[var(--color-accent)] resize-none"
              />
            </div>

            {selectedPointer && (
              <div>
                <label htmlFor="vo-pointer" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                  Active Pointer ({selectedPointer.label})
                </label>
                <textarea
                  id="vo-pointer"
                  rows={3}
                  value={selectedPointer.voiceoverLine}
                  onChange={(e) =>
                    onUpdatePointer(selectedPointer.id, { voiceoverLine: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] leading-relaxed focus:outline-none focus:border-[var(--color-accent)] resize-none"
                />
              </div>
            )}

            {hasNextScene && (
              <div>
                <label htmlFor="vo-apply" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                  Transition Reveal Line
                </label>
                <textarea
                  id="vo-apply"
                  rows={2}
                  value={scene.applyTransitionNote}
                  onChange={(e) =>
                    onUpdateScene({ applyTransitionNote: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] leading-relaxed focus:outline-none focus:border-[var(--color-accent)] resize-none"
                />
              </div>
            )}

            <div className="pt-3 border-t border-[var(--color-hairline)] space-y-3">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label htmlFor="vo-voice" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                    Narrator Voice
                  </label>
                  <select
                    id="vo-voice"
                    value={voice}
                    onChange={(e) => setVoice(e.target.value as VoiceChoice)}
                    className="w-full px-2.5 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
                  >
                    {VOICES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleGenerateVoice}
                  disabled={synthesizing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[var(--color-accent)] text-[var(--color-accent-ink)] hover:bg-[var(--color-accent-hover)] text-xs font-semibold disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  {synthesizing ? 'Generating…' : 'Generate Voice'}
                </button>
              </div>

              {scene.audioDataUrl && (
                <div className="space-y-1.5 pt-1">
                  <audio
                    controls
                    src={scene.audioDataUrl}
                    className="w-full h-9"
                    aria-label="Stage voiceover audio preview"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateScene({ audioDataUrl: undefined })}
                    className="text-[11px] text-[var(--color-ink-subtle)] hover:text-red-300 transition-colors"
                  >
                    Remove saved audio
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: STAGE SETTINGS & CUSTOM IMAGE UPLOAD */}
        {tab === 'stage' && (
          <div className="space-y-4">
            <div>
              <label htmlFor="stage-title" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                Stage Name
              </label>
              <input
                id="stage-title"
                type="text"
                value={scene.title}
                onChange={(e) => onUpdateScene({ title: e.target.value })}
                className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] focus:outline-none focus:border-[var(--color-accent)]"
              />
            </div>

            <div>
              <label htmlFor="stage-summary" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                Stage Goal / Note
              </label>
              <textarea
                id="stage-summary"
                rows={2}
                value={scene.summary}
                onChange={(e) => onUpdateScene({ summary: e.target.value })}
                className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] text-xs text-[var(--color-ink)] leading-relaxed focus:outline-none focus:border-[var(--color-accent)] resize-none"
              />
            </div>

            <div>
              <label htmlFor="stage-duration" className="block text-xs font-medium text-[var(--color-ink-muted)] mb-1">
                Playback Duration (seconds)
              </label>
              <input
                id="stage-duration"
                type="number"
                min={5}
                max={90}
                value={scene.durationSec}
                onChange={(e) =>
                  onUpdateScene({
                    durationSec: Math.max(5, Math.min(90, Number(e.target.value) || 12)),
                  })
                }
                className="w-full px-3 py-2 rounded-md bg-[var(--color-canvas)] border border-[var(--color-hairline-strong)] font-mono text-xs text-[var(--color-ink)] tabular-nums focus:outline-none focus:border-[var(--color-accent)]"
              />
            </div>

            <div className="pt-3 border-t border-[var(--color-hairline)] space-y-2.5">
              <p className="text-xs font-semibold text-[var(--color-ink)]">Room Frame Image</p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => handleUploadFrame(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-md border border-[var(--color-hairline-strong)] bg-[var(--color-surface-elevated)] text-xs font-semibold text-[var(--color-ink)] hover:border-[var(--color-accent)] transition-colors"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Upload / Replace Stage Image
              </button>
              <p className="text-[11px] text-[var(--color-ink-subtle)] leading-relaxed">
                Upload any JPG, PNG, or WebP render for this stage. Live in-app AI image re-rendering requires a paid image model key; this studio lets you pair ready-made progressive room sets or any custom frames you upload.
              </p>
            </div>

            {project.scenes.length > 1 && (
              <div className="pt-3 border-t border-[var(--color-hairline)]">
                <button
                  type="button"
                  onClick={onDeleteScene}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-red-300 hover:text-red-200 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Delete this stage
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
