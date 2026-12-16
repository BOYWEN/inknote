import { TEXT_PAD_Y } from './textbox.js';
import { NUMBERLINE_HEIGHT } from './numberline.js';
import { pageSize } from './paper.js';
import { hitTestStroke } from './strokes.js';

export const STROKE_TOOLS = ['pen', 'highlighter', 'line', 'rect', 'arrow'];

export const TOOL_DEFAULTS = {
  pen: { color: '#1e1e1e', width: 2.5 },
  highlighter: { color: '#ffd43b', width: 18 },
  line: { color: '#e03131', width: 2.5 },
  rect: { color: '#e03131', width: 2.5 },
  arrow: { color: '#e03131', width: 2.5 },
};

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function uid(prefix) {
  let id;
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    id = crypto.randomUUID();
  } else {
    id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  }
  return `${prefix}-${id}`;
}

export function createEmptyDoc() {
  return {
    version: 1,
    paper: { size: 'A4', orientation: 'portrait', style: 'dots' },
    pages: [{ id: uid('page'), elements: [] }],
    tools: JSON.parse(JSON.stringify(TOOL_DEFAULTS)),
    seedCounter: 1,
  };
}

export function nextSeed(doc) {
  const seed = Math.trunc(doc.seedCounter) || 0;
  doc.seedCounter = seed + 1;
  return seed;
}

export function createTextElement(doc, { x, y, w }) {
  return {
    id: uid('text'),
    type: 'text',
    x,
    y,
    w,
    source: '',
    fontSize: 24,
    lineHeight: 1.85,
    ink: '#1e1e1e',
    fontStyle: 'hand',
    jitter: 0.7,
    roughness: 1,
    seed: nextSeed(doc),
  };
}

export function createImageElement(doc, { x, y, w, h, src, naturalW, naturalH }) {
  return {
    id: uid('image'),
    type: 'image',
    x,
    y,
    w,
    h,
    src,
    naturalW,
    naturalH,
  };
}

export function createNumberLineElement(doc, { x, y, w }) {
  return {
    id: uid('numberline'),
    type: 'numberline',
    x,
    y,
    w,
    min: -5,
    max: 5,
    step: 1,
    labelEvery: 1,
    decimals: 0,
    arrows: 'both',
    ink: '#1e1e1e',
    fontSize: 20,
    roughness: 1,
    seed: nextSeed(doc),
  };
}

export function createStrokeElement(doc, { tool, color, width, x, y, w, h, points }) {
  return {
    id: uid('stroke'),
    type: 'stroke',
    tool,
    color,
    width,
    x,
    y,
    w,
    h,
    points,
    seed: nextSeed(doc),
  };
}

export function findElement(doc, id) {
  if (!id) return null;
  for (let pageIndex = 0; pageIndex < doc.pages.length; pageIndex += 1) {
    const el = doc.pages[pageIndex].elements.find((item) => item.id === id);
    if (el) return { pageIndex, el };
  }
  return null;
}

export function updateElement(doc, id, patch) {
  const found = findElement(doc, id);
  if (!found) return null;
  const page = doc.pages[found.pageIndex];
  const index = page.elements.indexOf(found.el);
  const next = { ...found.el, ...patch };
  page.elements[index] = next;
  return next;
}

export function removeElement(doc, id) {
  const found = findElement(doc, id);
  if (!found) return false;
  const page = doc.pages[found.pageIndex];
  page.elements = page.elements.filter((item) => item.id !== id);
  return true;
}

export function elementBounds(el, preparedValue) {
  let h;
  if (el.type === 'text') {
    h = preparedValue && Number.isFinite(preparedValue.height)
      ? preparedValue.height
      : el.fontSize * el.lineHeight + TEXT_PAD_Y * 2;
  } else if (el.type === 'numberline') {
    h = NUMBERLINE_HEIGHT;
  } else {
    h = el.h;
  }
  return { x: el.x, y: el.y, w: el.w, h };
}

export function hitTest(page, preparedMap, x, y, tol) {
  for (let i = page.elements.length - 1; i >= 0; i -= 1) {
    const el = page.elements[i];
    if (el.type === 'stroke') {
      if (hitTestStroke(el, x, y, tol)) return el;
      continue;
    }
    const b = elementBounds(el, preparedMap && preparedMap.get(el.id));
    if (x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol) {
      return el;
    }
  }
  return null;
}

export function handlesFor(el, preparedValue) {
  const b = elementBounds(el, preparedValue);
  if (el.type === 'image') {
    return [
      { name: 'nw', x: b.x, y: b.y },
      { name: 'ne', x: b.x + b.w, y: b.y },
      { name: 'sw', x: b.x, y: b.y + b.h },
      { name: 'se', x: b.x + b.w, y: b.y + b.h },
    ];
  }
  if (el.type === 'text' || el.type === 'numberline') {
    return [
      { name: 'w', x: b.x, y: b.y + b.h / 2 },
      { name: 'e', x: b.x + b.w, y: b.y + b.h / 2 },
    ];
  }
  return [];
}

export function handleAt(el, preparedValue, x, y, r) {
  const handles = handlesFor(el, preparedValue);
  for (const h of handles) {
    if (Math.hypot(x - h.x, y - h.y) <= r) return h;
  }
  return null;
}

export function clampBoxToPage(box, pageW, pageH) {
  return {
    ...box,
    x: clamp(box.x, 0, Math.max(0, pageW - box.w)),
    y: clamp(box.y, 0, Math.max(0, pageH - box.h)),
  };
}

export function reflowToPage(doc) {
  const { w: pageW, h: pageH } = pageSize(doc.paper);
  const maxW = Math.max(40, pageW - 16);
  for (const page of doc.pages) {
    page.elements = page.elements.map((el) => {
      let next = el;
      if (el.type === 'image' && el.w > maxW) {
        const w = maxW;
        const h = Math.max(1, Math.round((el.h * maxW) / el.w));
        next = { ...next, w, h };
      } else if ((el.type === 'text' || el.type === 'numberline') && el.w > maxW) {
        next = { ...next, w: Math.min(el.w, maxW) };
      }
      const b = elementBounds(next, null);
      const clamped = clampBoxToPage(b, pageW, pageH);
      if (clamped.x !== next.x || clamped.y !== next.y) {
        next = { ...next, x: clamped.x, y: clamped.y };
      }
      return next;
    });
  }
}

/* --------------------------------- 撤销栈 --------------------------------- */

export function createHistory() {
  return { past: [], future: [], pending: null };
}

export function snapshot(doc) {
  return {
    paper: { ...doc.paper },
    pages: doc.pages.map((p) => ({ id: p.id, elements: p.elements.slice() })),
    seedCounter: doc.seedCounter,
  };
}

export function applySnapshot(doc, snap) {
  doc.paper = { ...snap.paper };
  doc.pages = snap.pages.map((p) => ({ id: p.id, elements: p.elements.slice() }));
  doc.seedCounter = snap.seedCounter;
}

function pushPast(history, snap) {
  history.past.push(snap);
  if (history.past.length > 100) history.past.shift();
}

export function commit(doc, history, mutator) {
  history.past.push(snapshot(doc));
  if (history.past.length > 100) history.past.shift();
  mutator();
  history.future.length = 0;
}

export function beginTransaction(doc, history) {
  if (!history.pending) history.pending = snapshot(doc);
}

export function endTransaction(doc, history) {
  if (!history.pending) return;
  pushPast(history, history.pending);
  history.future.length = 0;
  history.pending = null;
}

export function cancelTransaction(doc, history) {
  if (!history.pending) return;
  applySnapshot(doc, history.pending);
  history.pending = null;
}

export function undo(doc, history) {
  if (!history.past.length) return false;
  history.future.push(snapshot(doc));
  applySnapshot(doc, history.past.pop());
  return true;
}

export function redo(doc, history) {
  if (!history.future.length) return false;
  history.past.push(snapshot(doc));
  applySnapshot(doc, history.future.pop());
  return true;
}
