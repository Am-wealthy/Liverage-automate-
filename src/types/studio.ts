export type StudioView = 'studio' | 'rooms' | 'script' | 'export';

export type CanvasTool = 'select' | 'add_pointer';

export type StageDisplayMode = 'explain' | 'preview_item' | 'applied' | 'compare';

export type PreviewCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type ItemCategory =
  | 'rug'
  | 'lamp'
  | 'art'
  | 'plant'
  | 'curtains'
  | 'pillows'
  | 'table'
  | 'sideboard'
  | 'lighting'
  | 'decor';

export type RoomArchetype = 'bachelor' | 'spinster' | 'bedroom' | 'living' | 'custom';

export type VoiceChoice = 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';

export interface ItemPreviewSpec {
  itemName: string;
  category: ItemCategory;
  materialNote: string;
  blendReason: string;
  estimatedPrice: string;
  swatches: string[];
  previewCorner: PreviewCorner;
}

export interface RoomPointer {
  id: string;
  label: string;
  x: number; // 0..100 percentage of 16:9 canvas width
  y: number; // 0..100 percentage of 16:9 canvas height
  voiceoverLine: string;
  item: ItemPreviewSpec;
  showOnRoom: boolean;
}

export interface MakeoverScene {
  id: string;
  title: string;
  summary: string;
  imageUrl: string;
  imageAlt: string;
  introLine: string;
  applyTransitionNote: string;
  durationSec: number;
  pointers: RoomPointer[];
  audioDataUrl?: string; // Stored WAV or recorded WebM audio data URL
  audioVoice?: VoiceChoice;
  isBase?: boolean;
  isFinal?: boolean;
}

export interface RoomProject {
  id: string;
  title: string;
  archetype: RoomArchetype;
  subtitle: string;
  targetAudience: string;
  colorPalette: string[];
  updatedAt: string;
  scenes: MakeoverScene[];
}

export interface TimelineSegment {
  sceneId: string;
  sceneIndex: number;
  title: string;
  startSec: number;
  endSec: number;
  introEndSec: number;
  pointerWindows: {
    pointerId: string;
    index: number;
    focusStartSec: number;
    itemRevealSec: number;
    endSec: number;
  }[];
  applyRevealSec: number;
}

export type PlaybackPhase = 'intro' | 'pointer_explain' | 'item_preview' | 'applied_reveal';

export interface ResolvedPlaybackState {
  timeSec: number;
  totalSec: number;
  sceneIndex: number;
  sceneId: string;
  phase: PlaybackPhase;
  activePointerId: string | null;
  activePointerIndex: number;
  captionText: string;
  showAppliedNextImage: boolean;
  progressInScene: number;
}
