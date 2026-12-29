import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPercent,
  formatTimecode,
  computePointerLeaderPath,
  pickOptimalPreviewCorner,
  computeSceneTimeline,
  resolvePlaybackState,
  validateImageFile,
  buildFullScriptText,
} from './studioMath';
import type { RoomProject } from '../types/studio';

const sampleProject: RoomProject = {
  id: 'test-room',
  title: 'Test Loft',
  archetype: 'bachelor',
  subtitle: 'Sample',
  targetAudience: 'Designers',
  colorPalette: ['#2E2F33', '#D99B26'],
  updatedAt: '2026-12-29T00:00:00Z',
  scenes: [
    {
      id: 's1',
      title: 'Base Room',
      summary: 'Clean start',
      imageUrl: '/src/assets/images/base.jpg',
      imageAlt: 'Base room',
      introLine: 'Welcome to the bare room.',
      applyTransitionNote: 'Now let us blend the rug and lamp.',
      durationSec: 12,
      isBase: true,
      pointers: [
        {
          id: 'p1',
          label: 'Cold floor zone',
          x: 50,
          y: 80,
          voiceoverLine: 'Drop a textured rug to ground the sofa.',
          showOnRoom: true,
          item: {
            itemName: 'Woven Wool Rug',
            category: 'rug',
            materialNote: 'Ivory & Charcoal',
            blendReason: 'Bridges oak floor and grey sofa.',
            estimatedPrice: '$340',
            swatches: ['#E8E3D9', '#3B3D42'],
            previewCorner: 'top-right',
          },
        },
        {
          id: 'p2',
          label: 'Dark right corner',
          x: 74,
          y: 48,
          voiceoverLine: 'Add a warm arched floor lamp for height.',
          showOnRoom: true,
          item: {
            itemName: 'Arched Floor Lamp',
            category: 'lamp',
            materialNote: 'Matte Black & Brass',
            blendReason: 'Repeats black window mullions.',
            estimatedPrice: '$220',
            swatches: ['#1F1F22', '#C99A3B'],
            previewCorner: 'top-left',
          },
        },
      ],
    },
    {
      id: 's2',
      title: 'Styled Reveal',
      summary: 'Finished',
      imageUrl: '/src/assets/images/final.jpg',
      imageAlt: 'Final room',
      introLine: 'Everything now feels connected.',
      applyTransitionNote: '',
      durationSec: 6,
      isFinal: true,
      pointers: [],
    },
  ],
};

test('clampPercent enforces safe viewport bounds', () => {
  assert.equal(clampPercent(-10), 3);
  assert.equal(clampPercent(150), 97);
  assert.equal(clampPercent(42.36), 42.4);
  assert.equal(clampPercent(Number.NaN), 50);
});

test('formatTimecode renders zero-padded MM:SS', () => {
  assert.equal(formatTimecode(0), '00:00');
  assert.equal(formatTimecode(9), '00:09');
  assert.equal(formatTimecode(75.9), '01:15');
  assert.equal(formatTimecode(-4), '00:00');
});

test('computePointerLeaderPath outputs valid cubic bezier SVG path', () => {
  const path = computePointerLeaderPath('top-right', 32, 68);
  assert.match(path, /^M 73 21 C .+ 32 68$/);
});

test('pickOptimalPreviewCorner places item preview opposite to the pointer side', () => {
  assert.equal(pickOptimalPreviewCorner(20, 40), 'top-right');
  assert.equal(pickOptimalPreviewCorner(80, 40), 'top-left');
});

test('computeSceneTimeline builds contiguous segments matching total duration', () => {
  const { segments, totalSec } = computeSceneTimeline(sampleProject.scenes);
  assert.equal(segments.length, 2);
  assert.equal(totalSec, 18);
  assert.equal(segments[0].startSec, 0);
  assert.equal(segments[0].endSec, 12);
  assert.equal(segments[1].startSec, 12);
  assert.equal(segments[1].endSec, 18);
  assert.equal(segments[0].pointerWindows.length, 2);
  assert.ok(segments[0].pointerWindows[0].itemRevealSec > segments[0].pointerWindows[0].focusStartSec);
});

test('resolvePlaybackState sequences intro -> pointer -> item_preview -> applied_reveal', () => {
  const intro = resolvePlaybackState(sampleProject.scenes, 0.5);
  assert.equal(intro.phase, 'intro');
  assert.equal(intro.showAppliedNextImage, false);

  const pointerExplain = resolvePlaybackState(sampleProject.scenes, 2.5);
  assert.equal(pointerExplain.phase, 'pointer_explain');
  assert.equal(pointerExplain.activePointerId, 'p1');

  const itemPreview = resolvePlaybackState(sampleProject.scenes, 4.2);
  assert.equal(itemPreview.phase, 'item_preview');
  assert.equal(itemPreview.activePointerId, 'p1');

  const applied = resolvePlaybackState(sampleProject.scenes, 10.5);
  assert.equal(applied.phase, 'applied_reveal');
  assert.equal(applied.showAppliedNextImage, true);

  const finalScene = resolvePlaybackState(sampleProject.scenes, 14);
  assert.equal(finalScene.sceneId, 's2');
  assert.equal(finalScene.phase, 'intro');
});

test('validateImageFile enforces format and size limits', () => {
  assert.deepEqual(validateImageFile('image/jpeg', 500_000), { valid: true });
  assert.equal(validateImageFile('image/gif', 1000).valid, false);
  assert.equal(validateImageFile('image/png', 0).valid, false);
  assert.equal(validateImageFile('image/webp', 20 * 1024 * 1024).valid, false);
});

test('buildFullScriptText includes timestamps, pointers, item previews, and voiceovers', () => {
  const script = buildFullScriptText(sampleProject);
  assert.match(script, /TEST LOFT/);
  assert.match(script, /ON-SCREEN ITEM PREVIEW/);
  assert.match(script, /Woven Wool Rug/);
  assert.match(script, /APPLY TO ROOM/);
});
