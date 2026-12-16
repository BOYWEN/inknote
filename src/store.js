import { PAPER_SIZES, PAPER_STYLES } from './paper.js';
import { STROKE_TOOLS, TOOL_DEFAULTS, uid } from './scene.js';
import { normalizeNumberLine } from './numberline.js';

const DB_NAME = 'texsketch-notes';
const STORE = 'docs';
const KEY = 'notebook';

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const MAX_IMAGE_SRC = 40_000_000;
const MAX_STROKE_POINTS = 20000;

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function finiteOr(v, fallback) {
  return Number.isFinite(v) ? v : fallback;
}

function colorOr(v, fallback) {
  return typeof v === 'string' && HEX_COLOR.test(v) ? v.toLowerCase() : fallback;
}

function sanitizeElement(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y) || !Number.isFinite(raw.w)) {
    return null;
  }
  if (raw.w <= 0) return null;

  if (raw.type === 'image') {
    if (!Number.isFinite(raw.h) || raw.h <= 0) return null;
    if (typeof raw.src !== 'string' || !raw.src.startsWith('data:image/')) return null;
    if (raw.src.length >= MAX_IMAGE_SRC) return null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid('image'),
      type: 'image',
      x: raw.x,
      y: raw.y,
      w: raw.w,
      h: raw.h,
      src: raw.src,
      naturalW: Math.max(1, finiteOr(raw.naturalW, raw.w)),
      naturalH: Math.max(1, finiteOr(raw.naturalH, raw.h)),
    };
  }

  if (raw.type === 'text') {
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid('text'),
      type: 'text',
      x: raw.x,
      y: raw.y,
      w: raw.w,
      source: typeof raw.source === 'string' ? raw.source : '',
      fontSize: clamp(finiteOr(raw.fontSize, 24), 12, 72),
      lineHeight: clamp(finiteOr(raw.lineHeight, 1.85), 1.2, 3),
      ink: colorOr(raw.ink, '#1e1e1e'),
      fontStyle: raw.fontStyle === 'tex' ? 'tex' : 'hand',
      jitter: clamp(finiteOr(raw.jitter, 0.7), 0, 2),
      roughness: clamp(finiteOr(raw.roughness, 1), 0, 2),
      seed: Math.trunc(finiteOr(raw.seed, 1)),
    };
  }

  if (raw.type === 'numberline') {
    const norm = normalizeNumberLine(raw);
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid('numberline'),
      type: 'numberline',
      x: raw.x,
      y: raw.y,
      w: raw.w,
      min: norm.min,
      max: norm.max,
      step: norm.step,
      labelEvery: norm.labelEvery,
      decimals: norm.decimals,
      arrows: norm.arrows,
      ink: colorOr(raw.ink, '#1e1e1e'),
      fontSize: clamp(finiteOr(raw.fontSize, 20), 12, 40),
      roughness: clamp(finiteOr(raw.roughness, 1), 0, 2),
      seed: Math.trunc(finiteOr(raw.seed, 1)),
    };
  }

  if (raw.type === 'stroke') {
    if (!STROKE_TOOLS.includes(raw.tool)) return null;
    if (!Number.isFinite(raw.h)) return null;
    if (!Array.isArray(raw.points) || !raw.points.length) return null;
    const defaultTool = TOOL_DEFAULTS[raw.tool];
    const points = [];
    for (const p of raw.points) {
      if (points.length >= MAX_STROKE_POINTS) break;
      if (!Array.isArray(p) || p.length < 2) continue;
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
      points.push([p[0], p[1]]);
    }
    if (!points.length) return null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid('stroke'),
      type: 'stroke',
      tool: raw.tool,
      color: colorOr(raw.color, defaultTool.color),
      width: clamp(finiteOr(raw.width, defaultTool.width), 0.5, 60),
      x: raw.x,
      y: raw.y,
      w: raw.w,
      h: raw.h,
      points,
      seed: Math.trunc(finiteOr(raw.seed, 1)),
    };
  }

  return null;
}

export function sanitizeDoc(raw) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    raw.version !== 1 ||
    !Array.isArray(raw.pages) ||
    raw.pages.length === 0
  ) {
    throw new Error('不是有效的笔记文件');
  }

  const rawPaper = raw.paper && typeof raw.paper === 'object' ? raw.paper : {};
  const paper = {
    size: Object.prototype.hasOwnProperty.call(PAPER_SIZES, rawPaper.size)
      ? rawPaper.size
      : 'A4',
    orientation:
      rawPaper.orientation === 'portrait' || rawPaper.orientation === 'landscape'
        ? rawPaper.orientation
        : 'portrait',
    style: PAPER_STYLES.includes(rawPaper.style) ? rawPaper.style : 'dots',
  };

  const rawTools = raw.tools && typeof raw.tools === 'object' ? raw.tools : {};
  const tools = {};
  for (const tool of STROKE_TOOLS) {
    const fallback = TOOL_DEFAULTS[tool];
    const candidate = rawTools[tool] && typeof rawTools[tool] === 'object' ? rawTools[tool] : {};
    tools[tool] = {
      color: colorOr(candidate.color, fallback.color),
      width: clamp(finiteOr(candidate.width, fallback.width), 0.5, 60),
    };
  }

  const pages = [];
  for (const rawPage of raw.pages) {
    const rawElements =
      rawPage && typeof rawPage === 'object' && Array.isArray(rawPage.elements)
        ? rawPage.elements
        : [];
    const elements = [];
    for (const rawEl of rawElements) {
      const el = sanitizeElement(rawEl);
      if (el) elements.push(el);
    }
    pages.push({
      id:
        rawPage && typeof rawPage.id === 'string' && rawPage.id
          ? rawPage.id
          : uid('page'),
      elements,
    });
  }
  if (!pages.length) pages.push({ id: uid('page'), elements: [] });

  return {
    version: 1,
    paper,
    pages,
    tools,
    seedCounter:
      Number.isInteger(raw.seedCounter) && raw.seedCounter >= 0 ? raw.seedCounter : 1,
  };
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'));
      return;
    }
    let req;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch (err) {
      reject(err);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
    req.onblocked = () => reject(new Error('IndexedDB 被占用'));
  });
}

export async function loadDoc() {
  try {
    const db = await openDb();
    try {
      const raw = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).get(KEY);
        req.onsuccess = () => resolve(req.result === undefined ? null : req.result);
        req.onerror = () => reject(req.error || new Error('读取失败'));
      });
      if (!raw) return null;
      return sanitizeDoc(raw);
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function saveDoc(doc) {
  try {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(doc, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('保存失败'));
        tx.onabort = () => reject(tx.error || new Error('保存中止'));
      });
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}

export function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function downloadDoc(doc) {
  const blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `texsketch-note-${timestamp()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
