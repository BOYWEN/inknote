import { pageSize, drawPaper } from './paper.js';
import { FONT_STACK } from './fonts.js';
import { prepareTextBox, drawTextBox } from './textbox.js';
import { drawNumberLine } from './numberline.js';
import { drawStroke } from './strokes.js';
import { elementBounds, handlesFor } from './scene.js';

const imageCache = new Map();
const textCache = new Map();

function prepareImage(el) {
  const cached = imageCache.get(el.id);
  if (cached && cached.src === el.src) return cached.promise;
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve({ error: true });
    img.src = el.src;
  });
  imageCache.set(el.id, { src: el.src, promise });
  return promise;
}

function prepareText(el, renderScale) {
  const key = [
    el.source,
    el.w,
    el.fontSize,
    el.lineHeight,
    el.ink,
    el.fontStyle,
    el.jitter,
    el.roughness,
    el.seed,
    renderScale,
  ].join('\u0001');
  const cached = textCache.get(el.id);
  if (cached && cached.key === key) return cached.promise;
  const promise = prepareTextBox(el.source, el, el.w, { scale: renderScale }).catch(
    (err) => ({
      error: String(err && err.message ? err.message : err),
    }),
  );
  textCache.set(el.id, { key, promise });
  return promise;
}

export async function preparePage(page, renderScale) {
  const map = new Map();
  await Promise.all(
    page.elements.map(async (el) => {
      if (el.type === 'image') {
        map.set(el.id, await prepareImage(el));
      } else if (el.type === 'text') {
        map.set(el.id, await prepareText(el, renderScale));
      }
    }),
  );
  return map;
}

export function pruneCaches(validIds) {
  for (const id of Array.from(imageCache.keys())) {
    if (!validIds.has(id)) imageCache.delete(id);
  }
  for (const id of Array.from(textCache.keys())) {
    if (!validIds.has(id)) textCache.delete(id);
  }
}

function drawImagePlaceholder(ctx, el) {
  ctx.save();
  ctx.fillStyle = '#eceae5';
  ctx.fillRect(el.x, el.y, el.w, el.h);
  ctx.strokeStyle = '#c9c6d8';
  ctx.lineWidth = 1;
  ctx.strokeRect(el.x + 0.5, el.y + 0.5, Math.max(0, el.w - 1), Math.max(0, el.h - 1));
  ctx.fillStyle = '#77748a';
  ctx.font = `13px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('图片无法显示', el.x + el.w / 2, el.y + el.h / 2, Math.max(10, el.w - 16));
  ctx.restore();
}

function drawTextPlaceholder(ctx, el, prepared) {
  const b = elementBounds(el, prepared);
  ctx.save();
  ctx.strokeStyle = '#c92a2a';
  ctx.lineWidth = 1;
  ctx.strokeRect(el.x + 0.5, el.y + 0.5, Math.max(0, el.w - 1), Math.max(0, b.h - 1));
  ctx.fillStyle = '#c92a2a';
  ctx.font = `13px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(String(prepared.error), el.x + 8, el.y + 18, Math.max(10, el.w - 16));
  ctx.restore();
}

export function drawPage(ctx, page, paper, prepared, { zoom, selectedId, draft }) {
  const { w, h } = pageSize(paper);
  drawPaper(ctx, w, h, paper.style);

  for (const el of page.elements) {
    const p = prepared.get(el.id);
    if (el.type === 'image') {
      if (p && !p.error && p.naturalWidth > 0) {
        ctx.drawImage(p, el.x, el.y, el.w, el.h);
      } else {
        drawImagePlaceholder(ctx, el);
      }
    } else if (el.type === 'text') {
      if (p && p.error) {
        drawTextPlaceholder(ctx, el, p);
      } else if (p) {
        drawTextBox(ctx, p, el.x, el.y);
      }
    } else if (el.type === 'numberline') {
      drawNumberLine(ctx, el, el.x, el.y, FONT_STACK);
    } else if (el.type === 'stroke') {
      drawStroke(ctx, el, el.x, el.y);
    }
  }

  if (draft) {
    drawStroke(ctx, { ...draft, x: 0, y: 0, seed: 1 }, 0, 0);
  }

  if (selectedId) {
    const el = page.elements.find((item) => item.id === selectedId);
    if (el) {
      const p = prepared.get(el.id);
      const b = elementBounds(el, p);
      const z = zoom || 1;
      ctx.save();
      ctx.strokeStyle = '#6965db';
      ctx.lineWidth = 1.5 / z;
      ctx.setLineDash([5 / z, 4 / z]);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.setLineDash([]);
      const size = 9 / z;
      for (const handle of handlesFor(el, p)) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(handle.x - size / 2, handle.y - size / 2, size, size);
        ctx.strokeRect(handle.x - size / 2, handle.y - size / 2, size, size);
      }
      ctx.restore();
    }
  }
}

export async function renderPageCanvas(page, paper, scale) {
  const { w, h } = pageSize(paper);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const prepared = await preparePage(page, scale);
  drawPage(ctx, page, paper, prepared, { zoom: 1, selectedId: null, draft: null });
  return canvas;
}

export async function renderPageDataURL(page, paper, scale) {
  const canvas = await renderPageCanvas(page, paper, scale);
  return canvas.toDataURL('image/png');
}
