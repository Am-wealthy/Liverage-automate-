import type { RoomPointer, RoomProject } from '../types/studio';
import {
  computeSceneTimeline,
  getCornerAnchorPoint,
  resolvePlaybackState,
  CATEGORY_LABELS,
} from './studioMath';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number
) {
  const imgRatio = img.width / img.height;
  const targetRatio = w / h;
  let drawW = w;
  let drawH = h;
  let offsetX = 0;
  let offsetY = 0;

  if (imgRatio > targetRatio) {
    drawW = h * imgRatio;
    offsetX = (w - drawW) / 2;
  } else {
    drawH = w / imgRatio;
    offsetY = (h - drawH) / 2;
  }
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawItemPreviewCard(
  ctx: CanvasRenderingContext2D,
  pointer: RoomPointer,
  w: number,
  h: number
) {
  const cardW = 330;
  const cardH = 148;
  const margin = 36;
  const corner = pointer.item.previewCorner;

  const x = corner.includes('left') ? margin : w - cardW - margin;
  const y = corner.includes('top') ? margin + 12 : h - cardH - 122;

  // Dashed leader curve to the exact pointer pin
  const anchor = getCornerAnchorPoint(corner);
  const startX = (anchor.x / 100) * w;
  const startY = (anchor.y / 100) * h;
  const endX = (pointer.x / 100) * w;
  const endY = (pointer.y / 100) * h;

  ctx.save();
  ctx.strokeStyle = '#D99B26';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.bezierCurveTo(
    startX + (endX - startX) * 0.45,
    startY,
    endX - (endX - startX) * 0.25,
    endY,
    endX,
    endY
  );
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Dark editorial card background
  ctx.save();
  ctx.fillStyle = 'rgba(15, 15, 19, 0.94)';
  drawRoundedRect(ctx, x, y, cardW, cardH, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 155, 38, 0.65)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Category & "Adding to Room" kicker
  ctx.fillStyle = '#D99B26';
  ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(
    `COMING UP  ·  ${CATEGORY_LABELS[pointer.item.category]}`,
    x + 20,
    y + 28
  );

  // Item Name
  ctx.fillStyle = '#F4F4F2';
  ctx.font = '700 20px "Bricolage Grotesque", sans-serif';
  const nameLines = wrapText(ctx, pointer.item.itemName, cardW - 40);
  ctx.fillText(nameLines[0] ?? '', x + 20, y + 58);

  // Material note
  ctx.fillStyle = '#A6A6AF';
  ctx.font = '400 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(pointer.item.materialNote.slice(0, 44), x + 20, y + 82);

  // Blend reason
  ctx.fillStyle = '#DCDCD8';
  ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
  const blendLine = wrapText(ctx, pointer.item.blendReason, cardW - 40)[0] ?? '';
  ctx.fillText(blendLine, x + 20, y + 104);

  // Swatch dots + estimated price
  pointer.item.swatches.slice(0, 4).forEach((hex, idx) => {
    ctx.fillStyle = hex;
    ctx.beginPath();
    ctx.arc(x + 28 + idx * 22, y + 128, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();
  });

  if (pointer.item.estimatedPrice) {
    ctx.fillStyle = '#F4F4F2';
    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(pointer.item.estimatedPrice, x + cardW - 20, y + 132);
    ctx.textAlign = 'left';
  }
  ctx.restore();
}

export interface ExportProgress {
  progress: number;
  label: string;
}

export async function renderProjectToWebM(
  project: RoomProject,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support in-browser WebM video recording.');
  }

  const width = 1280;
  const height = 720;
  const fps = 24;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize canvas rendering context.');
  }

  onProgress({ progress: 5, label: 'Loading room frames…' });
  const images = await Promise.all(project.scenes.map((s) => loadImage(s.imageUrl)));

  const { totalSec } = computeSceneTimeline(project.scenes);
  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType: selectedMime,
    videoBitsPerSecond: 4_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const recordingDone = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: selectedMime }));
    recorder.onerror = () => reject(new Error('Video recording encountered an error.'));
  });

  recorder.start();

  // Render in real-time-friendly fast frames (~2x playback step with smooth timing)
  const stepSec = 1 / fps;
  let t = 0;

  while (t <= totalSec) {
    if (signal?.aborted) {
      recorder.stop();
      throw new Error('Export cancelled.');
    }

    const state = resolvePlaybackState(project.scenes, t);
    const scene = project.scenes[state.sceneIndex];
    const baseImg = images[state.sceneIndex];
    const nextImg = images[state.sceneIndex + 1] ?? null;

    ctx.fillStyle = '#0b0b0e';
    ctx.fillRect(0, 0, width, height);

    if (baseImg) {
      drawCoverImage(ctx, baseImg, width, height);
    }

    // Smooth crossfade reveal when the scene applies changes to the entire room
    if (state.showAppliedNextImage && nextImg) {
      ctx.save();
      ctx.globalAlpha = 0.96;
      drawCoverImage(ctx, nextImg, width, height);
      ctx.restore();

      ctx.save();
      ctx.fillStyle = 'rgba(13, 13, 16, 0.85)';
      drawRoundedRect(ctx, width / 2 - 120, 28, 240, 38, 8);
      ctx.fill();
      ctx.fillStyle = '#D99B26';
      ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Changes Applied to Room', width / 2, 52);
      ctx.restore();
    }

    // Draw scene header tag (subtle, editorial)
    ctx.save();
    const gradTop = ctx.createLinearGradient(0, 0, 0, 96);
    gradTop.addColorStop(0, 'rgba(0,0,0,0.58)');
    gradTop.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradTop;
    ctx.fillRect(0, 0, width, 96);
    ctx.fillStyle = '#F4F4F2';
    ctx.font = '600 15px "Bricolage Grotesque", sans-serif';
    ctx.fillText(`${project.title}  ·  Stage ${state.sceneIndex + 1}: ${scene.title}`, 32, 36);
    ctx.restore();

    // Draw active pointer & item-first preview card
    if (state.activePointerId) {
      const pointer = scene.pointers.find((p) => p.id === state.activePointerId);
      if (pointer) {
        if (state.phase === 'item_preview') {
          drawItemPreviewCard(ctx, pointer, width, height);
        }

        const px = (pointer.x / 100) * width;
        const py = (pointer.y / 100) * height;

        // Subtle focus ring
        ctx.save();
        ctx.strokeStyle = 'rgba(217, 155, 38, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, 24 + Math.sin(t * 5) * 4, 0, Math.PI * 2);
        ctx.stroke();

        // Pin circle
        ctx.fillStyle = '#D99B26';
        ctx.beginPath();
        ctx.arc(px, py, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0B0B0E';
        ctx.font = '700 14px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(state.activePointerIndex + 1), px, py + 1);

        // Pin label chip
        ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
        const labelW = ctx.measureText(pointer.label).width + 22;
        const lx = Math.min(width - labelW - 18, Math.max(18, px - labelW / 2));
        const ly = py + 28 < height - 120 ? py + 26 : py - 54;
        ctx.fillStyle = 'rgba(13, 13, 16, 0.88)';
        drawRoundedRect(ctx, lx, ly, labelW, 28, 6);
        ctx.fill();
        ctx.fillStyle = '#F4F4F2';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(pointer.label, lx + 11, ly + 14);
        ctx.restore();
      }
    }

    // Bottom YouTube subtitle scrim
    if (state.captionText) {
      ctx.save();
      const gradBot = ctx.createLinearGradient(0, height - 150, 0, height);
      gradBot.addColorStop(0, 'rgba(0,0,0,0)');
      gradBot.addColorStop(1, 'rgba(0,0,0,0.88)');
      ctx.fillStyle = gradBot;
      ctx.fillRect(0, height - 150, width, 150);

      ctx.font = '500 20px "Plus Jakarta Sans", sans-serif';
      const lines = wrapText(ctx, state.captionText, width - 160).slice(0, 2);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F4F4F2';
      lines.forEach((line, idx) => {
        ctx.fillText(line, width / 2, height - 56 + idx * 28);
      });
      ctx.restore();
    }

    const pct = Math.min(98, Math.round(10 + (t / Math.max(1, totalSec)) * 88));
    onProgress({ progress: pct, label: `Rendering frame ${Math.round(t * fps)} / ${Math.round(totalSec * fps)}…` });

    // Let MediaRecorder capture the painted frame
    await new Promise((r) => setTimeout(r, Math.round(1000 / fps)));
    t += stepSec;
  }

  recorder.stop();
  const blob = await recordingDone;
  onProgress({ progress: 100, label: 'Video ready to download.' });
  return blob;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
