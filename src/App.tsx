import { useEffect, useState, useCallback } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  MousePointer2,
  PlusCircle,
  SplitSquareHorizontal,
} from 'lucide-react';
import type {
  CanvasTool,
  MakeoverScene,
  RoomPointer,
  RoomProject,
  StageDisplayMode,
  StudioView,
} from './types/studio';
import { SEED_PROJECTS } from './data/seedProjects';
import {
  deleteProjectById,
  getActiveProjectId,
  loadProjects,
  saveProject,
  setActiveProjectId,
} from './utils/storage';
import { clampPercent, pickOptimalPreviewCorner } from './utils/studioMath';
import { TopBar } from './components/TopBar';
import { RoomStageCanvas } from './components/RoomStageCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { TimelineBar } from './components/TimelineBar';
import { RoomsGallery } from './components/RoomsGallery';
import { ScriptView } from './components/ScriptView';
import { ExportView } from './components/ExportView';
import { PreviewOverlay } from './components/PreviewOverlay';

export default function App() {
  const [projects, setProjects] = useState<RoomProject[]>(SEED_PROJECTS);
  const [activeProjectId, setActiveProjectIdState] = useState<string>(SEED_PROJECTS[0].id);
  const [activeView, setActiveView] = useState<StudioView>('studio');
  const [activeSceneIndex, setActiveSceneIndex] = useState<number>(0);
  const [selectedPointerId, setSelectedPointerId] = useState<string | null>(
    SEED_PROJECTS[0].scenes[0].pointers[0]?.id ?? null
  );
  const [tool, setTool] = useState<CanvasTool>('select');
  const [displayMode, setDisplayMode] = useState<StageDisplayMode>('preview_item');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Load persisted projects from IndexedDB on mount
  useEffect(() => {
    let mounted = true;
    loadProjects().then((loaded) => {
      if (!mounted || loaded.length === 0) return;
      setProjects(loaded);
      const savedId = getActiveProjectId();
      const target = loaded.find((p) => p.id === savedId) ?? loaded[0];
      setActiveProjectIdState(target.id);
      setActiveSceneIndex(0);
      setSelectedPointerId(target.scenes[0]?.pointers[0]?.id ?? null);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const safeSceneIndex = Math.min(
    Math.max(0, activeSceneIndex),
    Math.max(0, activeProject.scenes.length - 1)
  );
  const activeScene = activeProject.scenes[safeSceneIndex];
  const nextScene = activeProject.scenes[safeSceneIndex + 1];
  const activePointer =
    activeScene?.pointers.find((p) => p.id === selectedPointerId) ?? null;

  const persistProject = useCallback((updated: RoomProject) => {
    const stamped = { ...updated, updatedAt: new Date().toISOString() };
    setProjects((prev) =>
      prev.map((p) => (p.id === stamped.id ? stamped : p))
    );
    void saveProject(stamped);
  }, []);

  const handleUpdateSceneById = useCallback(
    (sceneId: string, patch: Partial<MakeoverScene>) => {
      const updated: RoomProject = {
        ...activeProject,
        scenes: activeProject.scenes.map((s) =>
          s.id === sceneId ? { ...s, ...patch } : s
        ),
      };
      persistProject(updated);
    },
    [activeProject, persistProject]
  );

  const handleUpdateActiveScene = useCallback(
    (patch: Partial<MakeoverScene>) => {
      if (!activeScene) return;
      handleUpdateSceneById(activeScene.id, patch);
    },
    [activeScene, handleUpdateSceneById]
  );

  const handleSelectScene = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(activeProject.scenes.length - 1, index));
      setActiveSceneIndex(clamped);
      const firstPtr = activeProject.scenes[clamped]?.pointers[0]?.id ?? null;
      setSelectedPointerId(firstPtr);
      setDisplayMode(firstPtr ? 'explain' : 'explain');
      setErrorMessage(null);
    },
    [activeProject.scenes]
  );

  const handleAddPointerAt = useCallback(
    (x: number, y: number) => {
      if (!activeScene) return;
      const num = activeScene.pointers.length + 1;
      const id = `ptr-${Date.now()}`;
      const newPointer: RoomPointer = {
        id,
        label: `New Focus Spot ${num}`,
        x: clampPercent(x),
        y: clampPercent(y),
        voiceoverLine: 'Explain what feels missing right here and introduce the item that brings balance.',
        showOnRoom: true,
        item: {
          itemName: 'Curated Accent Piece',
          category: 'decor',
          materialNote: 'Natural material · Edit details on the right',
          blendReason: 'Ties the wall tone and furniture silhouette together.',
          estimatedPrice: '$120',
          swatches: activeProject.colorPalette.slice(0, 3),
          previewCorner: pickOptimalPreviewCorner(x, y),
        },
      };

      handleUpdateActiveScene({
        pointers: [...activeScene.pointers, newPointer],
      });
      setSelectedPointerId(id);
      setTool('select');
      setDisplayMode('preview_item');
    },
    [activeProject.colorPalette, activeScene, handleUpdateActiveScene]
  );

  const handleMovePointer = useCallback(
    (id: string, x: number, y: number) => {
      if (!activeScene) return;
      handleUpdateActiveScene({
        pointers: activeScene.pointers.map((p) =>
          p.id === id ? { ...p, x: clampPercent(x), y: clampPercent(y) } : p
        ),
      });
    },
    [activeScene, handleUpdateActiveScene]
  );

  const handleUpdatePointer = useCallback(
    (pointerId: string, patch: Partial<RoomPointer>) => {
      if (!activeScene) return;
      handleUpdateActiveScene({
        pointers: activeScene.pointers.map((p) => {
          if (p.id !== pointerId) return p;
          return {
            ...p,
            ...patch,
            x: patch.x !== undefined ? clampPercent(patch.x) : p.x,
            y: patch.y !== undefined ? clampPercent(patch.y) : p.y,
          };
        }),
      });
    },
    [activeScene, handleUpdateActiveScene]
  );

  const handleUpdatePointerItem = useCallback(
    (pointerId: string, patch: Partial<RoomPointer['item']>) => {
      if (!activeScene) return;
      handleUpdateActiveScene({
        pointers: activeScene.pointers.map((p) =>
          p.id === pointerId ? { ...p, item: { ...p.item, ...patch } } : p
        ),
      });
    },
    [activeScene, handleUpdateActiveScene]
  );

  const handleDeletePointer = useCallback(
    (pointerId: string) => {
      if (!activeScene) return;
      const remaining = activeScene.pointers.filter((p) => p.id !== pointerId);
      handleUpdateActiveScene({ pointers: remaining });
      setSelectedPointerId(remaining[0]?.id ?? null);
      if (remaining.length === 0) setDisplayMode('explain');
    },
    [activeScene, handleUpdateActiveScene]
  );

  const handleAddScene = useCallback(() => {
    const newId = `stage-${Date.now()}`;
    const lastScene = activeProject.scenes[activeProject.scenes.length - 1];
    const newScene: MakeoverScene = {
      id: newId,
      title: `Stage ${activeProject.scenes.length + 1}`,
      summary: 'Next progressive room update.',
      imageUrl: lastScene?.imageUrl ?? SEED_PROJECTS[0].scenes[0].imageUrl,
      imageAlt: `Stage ${activeProject.scenes.length + 1} room frame`,
      introLine: 'Walk viewers through the next polish layer before revealing the updated room.',
      applyTransitionNote: 'Here is how the room looks after applying this layer.',
      durationSec: 12,
      pointers: [],
    };
    const nextScenes = [...activeProject.scenes, newScene];
    persistProject({ ...activeProject, scenes: nextScenes });
    setActiveSceneIndex(nextScenes.length - 1);
    setSelectedPointerId(null);
    setDisplayMode('explain');
  }, [activeProject, persistProject]);

  const handleDeleteScene = useCallback(() => {
    if (activeProject.scenes.length <= 1) return;
    const remaining = activeProject.scenes.filter((_, idx) => idx !== safeSceneIndex);
    persistProject({ ...activeProject, scenes: remaining });
    const nextIdx = Math.max(0, safeSceneIndex - 1);
    setActiveSceneIndex(nextIdx);
    setSelectedPointerId(remaining[nextIdx]?.pointers[0]?.id ?? null);
  }, [activeProject, persistProject, safeSceneIndex]);

  const handleOpenProject = useCallback(
    (id: string) => {
      const target = projects.find((p) => p.id === id);
      if (!target) return;
      setActiveProjectIdState(id);
      setActiveProjectId(id);
      setActiveSceneIndex(0);
      const firstPtr = target.scenes[0]?.pointers[0]?.id ?? null;
      setSelectedPointerId(firstPtr);
      setDisplayMode(firstPtr ? 'preview_item' : 'explain');
      setActiveView('studio');
      setErrorMessage(null);
    },
    [projects]
  );

  const handleCreateProject = useCallback((project: RoomProject) => {
    setProjects((prev) => [project, ...prev]);
    void saveProject(project);
    setActiveProjectIdState(project.id);
    setActiveProjectId(project.id);
    setActiveSceneIndex(0);
    setSelectedPointerId(null);
    setDisplayMode('explain');
    setActiveView('studio');
  }, []);

  const handleDeleteProject = useCallback(
    (id: string) => {
      if (projects.length <= 1) return;
      const remaining = projects.filter((p) => p.id !== id);
      setProjects(remaining);
      void deleteProjectById(id);
      if (activeProjectId === id) {
        setActiveProjectIdState(remaining[0].id);
        setActiveProjectId(remaining[0].id);
        setActiveSceneIndex(0);
        setSelectedPointerId(remaining[0].scenes[0]?.pointers[0]?.id ?? null);
      }
    },
    [activeProjectId, projects]
  );

  const captionForCanvas =
    displayMode === 'applied'
      ? activeScene.applyTransitionNote
      : displayMode === 'preview_item' && activePointer
      ? activePointer.voiceoverLine
      : activeScene.introLine;

  return (
    <div className="h-screen flex flex-col bg-[var(--color-canvas)] text-[var(--color-ink)] overflow-hidden">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenPreview={() => setPreviewOpen(true)}
      />

      {activeView === 'studio' && activeScene && (
        <div className="flex-1 flex flex-col min-h-0 overflow-y-auto lg:overflow-hidden">
          <div className="flex-1 flex flex-col lg:flex-row min-h-0">
            {/* Main Center Room Stage */}
            <main className="flex-1 flex flex-col min-w-0 min-h-0 p-4 sm:p-5 gap-3 bg-[var(--color-canvas)]">
              <div className="flex-1 flex items-center justify-center min-h-0">
                <div className="w-full max-w-[960px] max-h-full">
                  <RoomStageCanvas
                    projectTitle={activeProject.title}
                    scene={activeScene}
                    sceneIndex={safeSceneIndex}
                    totalScenes={activeProject.scenes.length}
                    nextScene={nextScene}
                    selectedPointerId={selectedPointerId}
                    tool={tool}
                    displayMode={displayMode}
                    captionText={captionForCanvas}
                    onSelectPointer={(id) => {
                      setSelectedPointerId(id);
                      if (displayMode === 'applied' || displayMode === 'compare') {
                        setDisplayMode('preview_item');
                      }
                    }}
                    onAddPointerAt={handleAddPointerAt}
                    onMovePointer={handleMovePointer}
                    onApplyToRoom={() => setDisplayMode('applied')}
                    onDismissItemPreview={() => setDisplayMode('explain')}
                  />
                </div>
              </div>

              {/* Focused Canvas Toolbar directly beneath the 16:9 frame */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {/* Tool Mode Switch */}
                <div className="flex items-center gap-1 p-1 rounded-md bg-[var(--color-surface)] border border-[var(--color-hairline)]">
                  <button
                    type="button"
                    onClick={() => setTool('select')}
                    aria-pressed={tool === 'select'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      tool === 'select'
                        ? 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <MousePointer2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Select
                  </button>
                  <button
                    type="button"
                    onClick={() => setTool('add_pointer')}
                    aria-pressed={tool === 'add_pointer'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      tool === 'add_pointer'
                        ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    Add Pointer
                  </button>
                </div>

                {/* Display Phase Segmented Bar */}
                <div className="flex items-center gap-1 p-1 rounded-md bg-[var(--color-surface)] border border-[var(--color-hairline)] overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => setDisplayMode('explain')}
                    aria-pressed={displayMode === 'explain'}
                    className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      displayMode === 'explain'
                        ? 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    Pointers
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedPointerId && activeScene.pointers[0]) {
                        setSelectedPointerId(activeScene.pointers[0].id);
                      }
                      setDisplayMode('preview_item');
                    }}
                    disabled={activeScene.pointers.length === 0}
                    aria-pressed={displayMode === 'preview_item'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                      displayMode === 'preview_item'
                        ? 'bg-[var(--color-accent)] text-[var(--color-accent-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    Item First
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('applied')}
                    disabled={!nextScene}
                    aria-pressed={displayMode === 'applied'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                      displayMode === 'applied'
                        ? 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                    Applied
                  </button>
                  <button
                    type="button"
                    onClick={() => setDisplayMode('compare')}
                    disabled={!nextScene}
                    aria-pressed={displayMode === 'compare'}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                      displayMode === 'compare'
                        ? 'bg-[var(--color-surface-elevated)] text-[var(--color-ink)]'
                        : 'text-[var(--color-ink-muted)] hover:text-[var(--color-ink)]'
                    }`}
                  >
                    <SplitSquareHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                    Compare
                  </button>
                </div>

                {/* Prev / Next Stage Switch */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Previous stage"
                    disabled={safeSceneIndex === 0}
                    onClick={() => handleSelectScene(safeSceneIndex - 1)}
                    className="p-2 rounded border border-[var(--color-hairline)] bg-[var(--color-surface)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] disabled:opacity-35 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <span className="font-mono text-xs text-[var(--color-ink-muted)] px-1.5 tabular-nums">
                    {safeSceneIndex + 1}/{activeProject.scenes.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Next stage"
                    disabled={safeSceneIndex >= activeProject.scenes.length - 1}
                    onClick={() => handleSelectScene(safeSceneIndex + 1)}
                    className="p-2 rounded border border-[var(--color-hairline)] bg-[var(--color-surface)] text-[var(--color-ink-muted)] hover:text-[var(--color-ink)] disabled:opacity-35 transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </main>

            {/* Right Editing Inspector */}
            <InspectorPanel
              project={activeProject}
              scene={activeScene}
              sceneIndex={safeSceneIndex}
              selectedPointerId={selectedPointerId}
              displayMode={displayMode}
              hasNextScene={Boolean(nextScene)}
              onSelectPointer={(id) => {
                setSelectedPointerId(id);
                if (displayMode === 'applied' || displayMode === 'compare') {
                  setDisplayMode('preview_item');
                }
              }}
              onUpdatePointer={handleUpdatePointer}
              onUpdatePointerItem={handleUpdatePointerItem}
              onDeletePointer={handleDeletePointer}
              onUpdateScene={handleUpdateActiveScene}
              onDeleteScene={handleDeleteScene}
              onChangeDisplayMode={setDisplayMode}
              onApplyToNextRoom={() => setDisplayMode('applied')}
              onShowError={setErrorMessage}
              errorMessage={errorMessage}
            />
          </div>

          <TimelineBar
            scenes={activeProject.scenes}
            activeSceneIndex={safeSceneIndex}
            onSelectScene={handleSelectScene}
            onAddScene={handleAddScene}
          />
        </div>
      )}

      {activeView === 'rooms' && (
        <RoomsGallery
          projects={projects}
          activeProjectId={activeProject.id}
          onOpenProject={handleOpenProject}
          onCreateProject={handleCreateProject}
          onDeleteProject={handleDeleteProject}
        />
      )}

      {activeView === 'script' && (
        <ScriptView
          project={activeProject}
          onUpdateSceneById={handleUpdateSceneById}
        />
      )}

      {activeView === 'export' && <ExportView project={activeProject} />}

      {previewOpen && (
        <PreviewOverlay
          project={activeProject}
          initialSceneIndex={safeSceneIndex}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
}
