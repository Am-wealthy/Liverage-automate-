import type {
  ItemCategory,
  PreviewCorner,
  ResolvedPlaybackState,
  RoomPointer,
  RoomProject,
  TimelineSegment,
} from '../types/studio';

export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB
export const ALLOWED_IMAGE_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export function clampPercent(value: number, min = 3, max = 97): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(min, Math.min(max, Math.round(value * 10) / 10));
}

export function formatTimecode(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getCornerAnchorPoint(corner: PreviewCorner): { x: number; y: number } {
  switch (corner) {
    case 'top-left':
      return { x: 27, y: 21 };
    case 'top-right':
      return { x: 73, y: 21 };
    case 'bottom-left':
      return { x: 27, y: 74 };
    case 'bottom-right':
      return { x: 73, y: 74 };
  }
}

export function computePointerLeaderPath(
  corner: PreviewCorner,
  pinX: number,
  pinY: number
): string {
  const start = getCornerAnchorPoint(corner);
  const clampedX = clampPercent(pinX);
  const clampedY = clampPercent(pinY);

  const dx = clampedX - start.x;
  const cx1 = Math.round((start.x + dx * 0.48) * 10) / 10;
  const cy1 = Math.round(start.y * 10) / 10;
  const cx2 = Math.round((clampedX - dx * 0.22) * 10) / 10;
  const cy2 = Math.round(clampedY * 10) / 10;

  return `M ${start.x} ${start.y} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${clampedX} ${clampedY}`;
}

export function pickOptimalPreviewCorner(pinX: number, pinY: number): PreviewCorner {
  const isLeft = pinX < 50;
  const isTop = pinY < 50;
  if (isLeft && isTop) return 'top-right';
  if (!isLeft && isTop) return 'top-left';
  if (isLeft && !isTop) return 'top-right';
  return 'top-left';
}

export function computeSceneTimeline(
  scenes: RoomProject['scenes']
): { segments: TimelineSegment[]; totalSec: number } {
  const segments: TimelineSegment[] = [];
  let cursor = 0;

  scenes.forEach((scene, sceneIndex) => {
    const startSec = cursor;
    const duration = Math.max(4, Number.isFinite(scene.durationSec) ? scene.durationSec : 12);
    const hasNext = sceneIndex < scenes.length - 1;
    const hasPointers = scene.pointers.length > 0;

    const introLen = hasPointers ? Math.min(2.8, duration * 0.2) : duration;
    const applyLen = hasNext && hasPointers ? Math.min(2.6, duration * 0.22) : 0;
    const introEndSec = startSec + introLen;
    const applyRevealSec = startSec + duration - applyLen;
    const pointersSpan = Math.max(0, applyRevealSec - introEndSec);

    const pointerWindows = hasPointers
      ? scene.pointers.map((pointer, idx) => {
          const slice = pointersSpan / scene.pointers.length;
          const focusStartSec = introEndSec + slice * idx;
          const endSec = focusStartSec + slice;
          // Show pointer briefly, then bring the item preview onto the screen
          const itemRevealSec = focusStartSec + Math.min(1.4, slice * 0.28);
          return {
            pointerId: pointer.id,
            index: idx,
            focusStartSec,
            itemRevealSec,
            endSec,
          };
        })
      : [];

    segments.push({
      sceneId: scene.id,
      sceneIndex,
      title: scene.title,
      startSec,
      endSec: startSec + duration,
      introEndSec,
      pointerWindows,
      applyRevealSec,
    });

    cursor += duration;
  });

  return { segments, totalSec: Math.round(cursor * 10) / 10 };
}

export function resolvePlaybackState(
  scenes: RoomProject['scenes'],
  rawTimeSec: number
): ResolvedPlaybackState {
  if (scenes.length === 0) {
    return {
      timeSec: 0,
      totalSec: 0,
      sceneIndex: 0,
      sceneId: '',
      phase: 'intro',
      activePointerId: null,
      activePointerIndex: -1,
      captionText: '',
      showAppliedNextImage: false,
      progressInScene: 0,
    };
  }

  const { segments, totalSec } = computeSceneTimeline(scenes);
  const timeSec = Math.max(0, Math.min(totalSec, Number.isFinite(rawTimeSec) ? rawTimeSec : 0));

  const segment =
    segments.find((s) => timeSec >= s.startSec && timeSec < s.endSec) ??
    segments[segments.length - 1];
  const scene = scenes[segment.sceneIndex];
  const sceneSpan = Math.max(0.01, segment.endSec - segment.startSec);
  const progressInScene = Math.max(0, Math.min(1, (timeSec - segment.startSec) / sceneSpan));

  if (scene.pointers.length === 0 || timeSec < segment.introEndSec) {
    return {
      timeSec,
      totalSec,
      sceneIndex: segment.sceneIndex,
      sceneId: scene.id,
      phase: 'intro',
      activePointerId: null,
      activePointerIndex: -1,
      captionText: scene.introLine || scene.summary,
      showAppliedNextImage: false,
      progressInScene,
    };
  }

  const hasNext = segment.sceneIndex < scenes.length - 1;
  if (hasNext && timeSec >= segment.applyRevealSec) {
    return {
      timeSec,
      totalSec,
      sceneIndex: segment.sceneIndex,
      sceneId: scene.id,
      phase: 'applied_reveal',
      activePointerId: null,
      activePointerIndex: -1,
      captionText:
        scene.applyTransitionNote ||
        `Applied all changes to reveal ${scenes[segment.sceneIndex + 1].title}.`,
      showAppliedNextImage: true,
      progressInScene,
    };
  }

  const activeWindow =
    segment.pointerWindows.find((w) => timeSec >= w.focusStartSec && timeSec < w.endSec) ??
    segment.pointerWindows[segment.pointerWindows.length - 1];
  const pointer = scene.pointers[activeWindow.index];

  const isItemPreview = timeSec >= activeWindow.itemRevealSec;

  return {
    timeSec,
    totalSec,
    sceneIndex: segment.sceneIndex,
    sceneId: scene.id,
    phase: isItemPreview ? 'item_preview' : 'pointer_explain',
    activePointerId: pointer.id,
    activePointerIndex: activeWindow.index,
    captionText: pointer.voiceoverLine || `${pointer.label}: Adding ${pointer.item.itemName}.`,
    showAppliedNextImage: false,
    progressInScene,
  };
}

export function validateImageFile(
  mimeType: string,
  sizeBytes: number
): { valid: true } | { valid: false; reason: string } {
  if (!ALLOWED_IMAGE_MIMES.includes(mimeType as (typeof ALLOWED_IMAGE_MIMES)[number])) {
    return {
      valid: false,
      reason: 'Unsupported file format. Please upload a JPG, PNG, or WebP image.',
    };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, reason: 'The selected file appears to be empty.' };
  }
  if (sizeBytes > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      reason: 'Image exceeds the 12 MB limit. Please compress or resize it before uploading.',
    };
  }
  return { valid: true };
}

export function buildFullScriptText(project: RoomProject): string {
  const { segments, totalSec } = computeSceneTimeline(project.scenes);
  const lines: string[] = [
    `${project.title.toUpperCase()} — YOUTUBE VOICEOVER SCRIPT`,
    `Estimated Runtime: ${formatTimecode(totalSec)} | Audience: ${project.targetAudience}`,
    '',
  ];

  project.scenes.forEach((scene, i) => {
    const seg = segments[i];
    lines.push(
      `[${formatTimecode(seg.startSec)} – ${formatTimecode(seg.endSec)}] STAGE ${i + 1}: ${scene.title}`
    );
    if (scene.introLine) {
      lines.push(`NARRATOR: ${scene.introLine}`);
    }
    scene.pointers.forEach((p, pi) => {
      const pw = seg.pointerWindows[pi];
      lines.push(
        `  (${formatTimecode(pw.focusStartSec)}) POINTER #${pi + 1} — ${p.label} [X:${p.x}%, Y:${p.y}%]`
      );
      lines.push(
        `  ON-SCREEN ITEM PREVIEW (${formatTimecode(pw.itemRevealSec)}): ${p.item.itemName} (${p.item.materialNote})`
      );
      lines.push(`  VOICEOVER: ${p.voiceoverLine}`);
      if (p.item.blendReason) {
        lines.push(`  WHY IT BLENDS: ${p.item.blendReason}`);
      }
    });
    if (i < project.scenes.length - 1 && scene.applyTransitionNote) {
      lines.push(`  [${formatTimecode(seg.applyRevealSec)}] APPLY TO ROOM: ${scene.applyTransitionNote}`);
    }
    lines.push('');
  });

  return lines.join('\n');
}

export function buildStoryboardExport(project: RoomProject) {
  const { segments, totalSec } = computeSceneTimeline(project.scenes);
  return {
    exportedAt: new Date().toISOString(),
    app: 'FrameStage',
    title: project.title,
    archetype: project.archetype,
    subtitle: project.subtitle,
    targetAudience: project.targetAudience,
    estimatedRuntimeSec: totalSec,
    colorPalette: project.colorPalette,
    scenes: project.scenes.map((scene, index) => ({
      stageNumber: index + 1,
      id: scene.id,
      title: scene.title,
      summary: scene.summary,
      startSec: segments[index].startSec,
      endSec: segments[index].endSec,
      introLine: scene.introLine,
      applyTransitionNote: scene.applyTransitionNote,
      imageSource: scene.imageUrl.startsWith('data:') ? '[embedded-custom-image]' : scene.imageUrl,
      pointers: scene.pointers.map((pointer: RoomPointer, pi: number) => ({
        number: pi + 1,
        label: pointer.label,
        coordinates: { x: pointer.x, y: pointer.y },
        itemPreviewFirst: pointer.item,
        voiceoverLine: pointer.voiceoverLine,
      })),
    })),
  };
}

export const CATEGORY_LABELS: Record<ItemCategory, string> = {
  rug: 'Area Rug',
  lamp: 'Floor Lamp',
  art: 'Wall Art',
  plant: 'Greenery',
  curtains: 'Drapery',
  pillows: 'Textiles & Throws',
  table: 'Table Styling',
  sideboard: 'Sideboard',
  lighting: 'Table Lighting',
  decor: 'Accent Decor',
};
