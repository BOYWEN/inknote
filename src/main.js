import './style.css';
import {
  STROKE_TOOLS,
  createEmptyDoc,
  createHistory,
  createTextElement,
  createNumberLineElement,
  createImageElement,
  createStrokeElement,
  findElement,
  updateElement,
  removeElement,
  snapshot,
  applySnapshot,
  commit,
  beginTransaction,
  endTransaction,
  undo,
  redo,
  elementBounds,
  hitTest,
  handleAt,
  clampBoxToPage,
  reflowToPage,
  uid,
  nextSeed,
} from './scene.js';
import { pageSize, paperMm } from './paper.js';
import {
  preparePage,
  pruneCaches,
  drawPage,
  renderPageCanvas,
  renderPageDataURL,
} from './render.js';
import { finishStroke } from './strokes.js';
import { normalizeNumberLine } from './numberline.js';
import { ensureFonts } from './fonts.js';
import { loadDoc, saveDoc, sanitizeDoc, downloadDoc, timestamp } from './store.js';

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

let doc = createEmptyDoc();
const history = createHistory();

let pageIndex = 0;
let tool = 'select';
let selectedId = null;
let zoomSetting = 'fit';
let interaction = null;
let draft = null;
let prepared = [];
let currentZ = 1;
let renderSeq = 0;
let renderQueued = false;
let saveTimer = null;
let saveWarned = false;
let toastTimer = null;
let textCommitTimer = null;
let confirmResolver = null;
let lastPanelSelectedId;
let scrollToPage = false;
let bootDone = false;

let els = null;
let toolBtns = [];
let inkBtns = [];
let paperBtns = [];
let orientationBtns = [];
let textStyleBtns = [];
let handRows = [];

/* --------------------------------- 基础工具 -------------------------------- */

function showToast(message, type = 'info') {
  els.toast.textContent = message;
  els.toast.dataset.type = type;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

function getSelected() {
  if (!selectedId) return null;
  const found = findElement(doc, selectedId);
  return found ? found.el : null;
}

function writeIfIdle(input, force, value) {
  if (force || document.activeElement !== input) input.value = value;
}

function fmtNum(v, digits = 1) {
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}

/* ---------------------------------- 保存 ---------------------------------- */

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistNow();
  }, 400);
}

async function persistNow() {
  const ok = await saveDoc(doc);
  if (!ok && !saveWarned) {
    saveWarned = true;
    showToast('本地保存不可用，关闭页面后内容会丢失，请用「导出笔记」备份', 'error');
  }
}

/* ---------------------------------- 渲染 ---------------------------------- */

function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render().catch((err) => {
      console.error(err);
    });
  });
}

function canvasIndexOf(canvas) {
  return Array.prototype.indexOf.call(els.pages.querySelectorAll('canvas'), canvas);
}

function createPageNode() {
  const wrap = document.createElement('div');
  wrap.className = 'page';
  const label = document.createElement('div');
  label.className = 'page-label';
  const canvas = document.createElement('canvas');
  canvas.className = 'page-canvas';
  canvas.tabIndex = 0;
  if (STROKE_TOOLS.includes(tool)) canvas.style.cursor = 'crosshair';
  else if (tool === 'text') canvas.style.cursor = 'text';
  wrap.append(label, canvas);
  canvas.addEventListener('pointerdown', (e) => onPointerDown(e, canvas));
  canvas.addEventListener('pointermove', (e) => onPointerMove(e, canvas));
  canvas.addEventListener('pointerup', (e) => onPointerUp(e, canvas));
  canvas.addEventListener('pointercancel', (e) => onPointerUp(e, canvas));
  canvas.addEventListener('dblclick', (e) => onDblClick(e, canvas));
  return wrap;
}

function syncPageDOM() {
  const pagesEl = els.pages;
  while (pagesEl.children.length > doc.pages.length) {
    pagesEl.lastElementChild.remove();
  }
  while (pagesEl.children.length < doc.pages.length) {
    pagesEl.appendChild(createPageNode());
  }
  doc.pages.forEach((page, i) => {
    const wrap = pagesEl.children[i];
    wrap.dataset.pageId = page.id;
    wrap.querySelector('.page-label').textContent = `第 ${i + 1} 页`;
  });
}

async function render() {
  const seq = ++renderSeq;
  syncPageDOM();
  const { w: pageW, h: pageH } = pageSize(doc.paper);
  const z =
    zoomSetting === 'fit'
      ? clamp((els.pages.clientWidth - 64) / pageW, 0.25, 2)
      : Number(zoomSetting) || 1;
  currentZ = z;
  const dpr = window.devicePixelRatio || 1;
  const viewScale = z * dpr;
  const renderScale = Math.max(2, Math.ceil(viewScale));

  const preparedList = await Promise.all(doc.pages.map((p) => preparePage(p, renderScale)));
  if (seq !== renderSeq) return;
  prepared = preparedList;

  const canvases = els.pages.querySelectorAll('canvas');
  doc.pages.forEach((page, i) => {
    const canvas = canvases[i];
    if (!canvas) return;
    canvas.style.width = `${pageW * z}px`;
    canvas.style.height = `${pageH * z}px`;
    const bw = Math.round(pageW * viewScale);
    const bh = Math.round(pageH * viewScale);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(viewScale, 0, 0, viewScale, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, pageW, pageH);
    drawPage(ctx, page, doc.paper, preparedList[i], { zoom: z, selectedId, draft });
  });

  const validIds = new Set();
  for (const page of doc.pages) {
    for (const el of page.elements) validIds.add(el.id);
  }
  pruneCaches(validIds);

  if (scrollToPage) {
    scrollToPage = false;
    const wrap = els.pages.children[clamp(pageIndex, 0, doc.pages.length - 1)];
    if (wrap) wrap.scrollIntoView({ block: 'nearest' });
  }

  syncSidePanel();

  if (!bootDone) {
    bootDone = true;
    window.__texsketchReady = true;
    clearTimeout(window.__texsketchBootTimer);
    if (typeof window.__texsketchBootOk === 'function') window.__texsketchBootOk();
  }
}

/* --------------------------------- 指针交互 -------------------------------- */

function pagePoint(e, canvas) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / currentZ,
    y: (e.clientY - rect.top) / currentZ,
  };
}

function capture(canvas, e) {
  if (typeof canvas.setPointerCapture === 'function') {
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // 忽略指针捕获失败
    }
  }
}

function focusTextSource() {
  els.textSource.focus();
  const len = els.textSource.value.length;
  try {
    els.textSource.setSelectionRange(len, len);
  } catch {
    // 忽略
  }
}

function onPointerDown(e, canvas) {
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  const i = canvasIndexOf(canvas);
  const page = doc.pages[i];
  if (!page) return;
  pageIndex = i;
  canvas.focus();
  const { w: pageW, h: pageH } = pageSize(doc.paper);
  const pt = pagePoint(e, canvas);

  if (tool === 'text') {
    const w = Math.min(360, pageW - 48);
    const x = clamp(pt.x, 0, Math.max(0, pageW - w));
    const y = clamp(pt.y, 0, Math.max(0, pageH - 80));
    let created;
    commit(doc, history, () => {
      created = createTextElement(doc, { x, y, w });
      page.elements.push(created);
    });
    selectedId = created.id;
    tool = 'select';
    scheduleSave();
    syncSidePanel();
    scheduleRender();
    focusTextSource();
    return;
  }

  if (tool === 'numberline') {
    const w = Math.min(480, pageW - 48);
    const x = clamp(pt.x - w / 2, 0, Math.max(0, pageW - w));
    const y = clamp(pt.y - 36, 0, Math.max(0, pageH - 72));
    let created;
    commit(doc, history, () => {
      created = createNumberLineElement(doc, { x, y, w });
      page.elements.push(created);
    });
    selectedId = created.id;
    tool = 'select';
    scheduleSave();
    syncSidePanel();
    scheduleRender();
    return;
  }

  if (STROKE_TOOLS.includes(tool)) {
    const defaults = doc.tools[tool];
    interaction = {
      kind: 'draw',
      tool,
      color: defaults.color,
      width: defaults.width,
      points: [[pt.x, pt.y]],
    };
    draft = {
      tool,
      color: interaction.color,
      width: interaction.width,
      points: interaction.points,
    };
    capture(canvas, e);
    scheduleRender();
    return;
  }

  if (tool === 'select') {
    const prepMap = prepared[i] || new Map();
    const sel = selectedId ? page.elements.find((el) => el.id === selectedId) : null;
    if (sel) {
      const handle = handleAt(sel, prepMap.get(sel.id), pt.x, pt.y, 8 / currentZ);
      if (handle) {
        interaction = {
          kind: 'resize',
          handle: handle.name,
          elId: sel.id,
          orig: { ...sel },
          before: snapshot(doc),
          changed: false,
        };
        capture(canvas, e);
        return;
      }
    }
    const hit = hitTest(page, prepMap, pt.x, pt.y, 6 / currentZ);
    if (hit) {
      selectedId = hit.id;
      interaction = {
        kind: 'move',
        elId: hit.id,
        orig: { ...hit },
        startX: pt.x,
        startY: pt.y,
        before: snapshot(doc),
        moved: false,
      };
      capture(canvas, e);
    } else {
      selectedId = null;
    }
    syncSidePanel();
    scheduleRender();
  }
}

function updateHoverCursor(canvas, pt) {
  if (STROKE_TOOLS.includes(tool)) {
    canvas.style.cursor = 'crosshair';
    return;
  }
  if (tool === 'text') {
    canvas.style.cursor = 'text';
    return;
  }
  const i = canvasIndexOf(canvas);
  const page = doc.pages[i];
  if (!page) {
    canvas.style.cursor = 'default';
    return;
  }
  const prepMap = prepared[i] || new Map();
  const sel = selectedId ? page.elements.find((el) => el.id === selectedId) : null;
  if (sel) {
    const h = handleAt(sel, prepMap.get(sel.id), pt.x, pt.y, 8 / currentZ);
    if (h) {
      if (h.name === 'w' || h.name === 'e') canvas.style.cursor = 'ew-resize';
      else if (h.name === 'nw' || h.name === 'se') canvas.style.cursor = 'nwse-resize';
      else canvas.style.cursor = 'nesw-resize';
      return;
    }
  }
  const hit = hitTest(page, prepMap, pt.x, pt.y, 6 / currentZ);
  canvas.style.cursor = hit ? 'move' : 'default';
}

function resizeImage(orig, handle, pt, pageW, pageH) {
  const signX = handle.includes('e') ? 1 : -1;
  const signY = handle.includes('s') ? 1 : -1;
  const anchorX = signX > 0 ? orig.x : orig.x + orig.w;
  const anchorY = signY > 0 ? orig.y : orig.y + orig.h;
  const px = (pt.x - anchorX) * signX;
  const py = (pt.y - anchorY) * signY;
  const ratio = orig.w / orig.h;
  let w = Math.max(px, py * ratio);
  if (!Number.isFinite(w) || w <= 0) w = 0;
  const ensureMin = () => {
    if (Math.max(w, w / ratio) < 24) {
      w = ratio >= 1 ? 24 : 24 * ratio;
    }
  };
  ensureMin();
  const maxW = signX > 0 ? pageW - anchorX : anchorX;
  const maxH = signY > 0 ? pageH - anchorY : anchorY;
  let h = w / ratio;
  if (w > maxW) {
    w = maxW;
    h = w / ratio;
  }
  if (h > maxH) {
    h = maxH;
    w = h * ratio;
  }
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) {
    return { x: orig.x, y: orig.y, w: orig.w, h: orig.h };
  }
  const ww = Math.max(1, Math.round(w));
  const hh = Math.max(1, Math.round(h));
  return {
    x: signX > 0 ? anchorX : anchorX - ww,
    y: signY > 0 ? anchorY : anchorY - hh,
    w: ww,
    h: hh,
  };
}

function onPointerMove(e, canvas) {
  const pt = pagePoint(e, canvas);
  if (!interaction) {
    updateHoverCursor(canvas, pt);
    return;
  }
  const { w: pageW, h: pageH } = pageSize(doc.paper);

  if (interaction.kind === 'draw') {
    const pts = interaction.points;
    const free = interaction.tool === 'pen' || interaction.tool === 'highlighter';
    if (free) {
      const last = pts[pts.length - 1];
      if (Math.hypot(pt.x - last[0], pt.y - last[1]) >= 1.5) pts.push([pt.x, pt.y]);
    } else if (pts.length === 1) {
      pts.push([pt.x, pt.y]);
    } else {
      pts[1] = [pt.x, pt.y];
    }
    draft = {
      tool: interaction.tool,
      color: interaction.color,
      width: interaction.width,
      points: pts,
    };
    scheduleRender();
    return;
  }

  if (interaction.kind === 'move') {
    const dx = pt.x - interaction.startX;
    const dy = pt.y - interaction.startY;
    if (!interaction.moved && Math.abs(dx) + Math.abs(dy) < 2 / currentZ) return;
    interaction.moved = true;
    const orig = interaction.orig;
    const prepMap = prepared[pageIndex] || new Map();
    const b = elementBounds(orig, prepMap.get(orig.id));
    const box = clampBoxToPage(
      { x: orig.x + dx, y: orig.y + dy, w: orig.w, h: b.h },
      pageW,
      pageH,
    );
    updateElement(doc, interaction.elId, { x: box.x, y: box.y });
    scheduleRender();
    return;
  }

  if (interaction.kind === 'resize') {
    const orig = interaction.orig;
    if (orig.type === 'image') {
      const next = resizeImage(orig, interaction.handle, pt, pageW, pageH);
      updateElement(doc, interaction.elId, next);
      interaction.changed = true;
      scheduleRender();
      return;
    }
    if (orig.type === 'text' || orig.type === 'numberline') {
      const minW = orig.type === 'text' ? 120 : 160;
      if (interaction.handle === 'w') {
        const right = orig.x + orig.w;
        const nx = clamp(pt.x, 0, Math.max(0, right - minW));
        updateElement(doc, interaction.elId, { x: nx, w: right - nx });
      } else {
        const maxW = Math.max(minW, pageW - orig.x);
        const w = clamp(pt.x - orig.x, minW, maxW);
        updateElement(doc, interaction.elId, { w });
      }
      interaction.changed = true;
      scheduleRender();
    }
  }
}

function onPointerUp(e, canvas) {
  if (!interaction) return;
  const current = interaction;

  if (current.kind === 'draw') {
    const fin = finishStroke(current.tool, current.points, current.color, current.width);
    if (fin) {
      commit(doc, history, () => {
        const el = createStrokeElement(doc, {
          tool: current.tool,
          color: current.color,
          width: current.width,
          ...fin,
        });
        doc.pages[pageIndex].elements.push(el);
      });
      scheduleSave();
    }
    interaction = null;
    draft = null;
    scheduleRender();
    return;
  }

  if (current.kind === 'move' || current.kind === 'resize') {
    if (e.type === 'pointercancel') {
      applySnapshot(doc, current.before);
    } else if (current.moved || current.changed) {
      history.past.push(current.before);
      if (history.past.length > 100) history.past.shift();
      history.future.length = 0;
      scheduleSave();
    }
    interaction = null;
    scheduleRender();
  }
}

function onDblClick(e, canvas) {
  if (tool !== 'select') return;
  const i = canvasIndexOf(canvas);
  const page = doc.pages[i];
  if (!page) return;
  const pt = pagePoint(e, canvas);
  const hit = hitTest(page, prepared[i] || new Map(), pt.x, pt.y, 6 / currentZ);
  if (hit && hit.type === 'text') {
    selectedId = hit.id;
    syncSidePanel();
    focusTextSource();
    scheduleRender();
  }
}

/* --------------------------------- 侧栏同步 -------------------------------- */

function writeNlInputs(el, force) {
  writeIfIdle(els.nlMin, force, String(el.min));
  writeIfIdle(els.nlMax, force, String(el.max));
  writeIfIdle(els.nlStep, force, String(el.step));
  writeIfIdle(els.nlLabelEvery, force, String(el.labelEvery));
  writeIfIdle(els.nlDecimals, force, String(el.decimals));
}

function syncSidePanel() {
  pageIndex = clamp(pageIndex, 0, doc.pages.length - 1);
  const selInfo = selectedId ? findElement(doc, selectedId) : null;
  const sel = selInfo ? selInfo.el : null;
  if (selectedId && !sel) selectedId = null;
  const force = selectedId !== lastPanelSelectedId;
  lastPanelSelectedId = selectedId;

  for (const btn of toolBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));
  }
  if (els.zoom.value !== zoomSetting) els.zoom.value = zoomSetting;

  const contentPanel = !sel
    ? STROKE_TOOLS.includes(tool)
      ? 'width'
      : 'paper'
    : sel.type === 'text'
      ? 'text'
      : sel.type === 'numberline'
        ? 'numberline'
        : sel.type === 'image'
          ? 'image'
          : sel.type === 'stroke'
            ? 'width'
            : 'paper';
  els.panelText.hidden = contentPanel !== 'text';
  els.panelNumberLine.hidden = contentPanel !== 'numberline';
  els.panelImage.hidden = contentPanel !== 'image';
  els.panelWidth.hidden = contentPanel !== 'width';
  els.panelPaper.hidden = contentPanel !== 'paper';

  let inkTarget = null;
  if (sel && (sel.type === 'text' || sel.type === 'numberline')) {
    inkTarget = { el: sel, color: sel.ink };
  } else if (sel && sel.type === 'stroke') {
    inkTarget = { el: sel, color: sel.color };
  } else if (!sel && STROKE_TOOLS.includes(tool)) {
    inkTarget = { tool, color: doc.tools[tool].color };
  }
  els.panelInk.hidden = !inkTarget;
  if (inkTarget) {
    for (const btn of inkBtns) {
      btn.setAttribute(
        'aria-pressed',
        String(btn.dataset.ink.toLowerCase() === inkTarget.color.toLowerCase()),
      );
    }
    if (force || document.activeElement !== els.customInk) {
      els.customInk.value = inkTarget.color;
    }
  }

  if (contentPanel === 'width') {
    const widthTool =
      sel && sel.type === 'stroke' ? sel.tool : STROKE_TOOLS.includes(tool) ? tool : 'pen';
    const isHigh = widthTool === 'highlighter';
    els.strokeWidth.min = isHigh ? '10' : '1';
    els.strokeWidth.max = isHigh ? '36' : '8';
    els.strokeWidth.step = isHigh ? '1' : '0.5';
    const wVal =
      sel && sel.type === 'stroke'
        ? sel.width
        : STROKE_TOOLS.includes(tool)
          ? doc.tools[tool].width
          : doc.tools.pen.width;
    if (force || document.activeElement !== els.strokeWidth) {
      els.strokeWidth.value = String(wVal);
    }
    els.strokeWidthVal.textContent = fmtNum(wVal);
  }

  if (sel && sel.type === 'text') {
    if (force || document.activeElement !== els.textSource) els.textSource.value = sel.source;
    for (const btn of textStyleBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.textstyle === sel.fontStyle));
    }
    const tex = sel.fontStyle === 'tex';
    for (const row of handRows) {
      row.classList.toggle('is-disabled', tex);
      row.querySelectorAll('input').forEach((inp) => {
        inp.disabled = tex;
      });
    }
    els.reseedBtn.disabled = tex;
    writeIfIdle(els.textFontSize, force, String(sel.fontSize));
    els.textFontSizeVal.textContent = String(Math.round(sel.fontSize));
    writeIfIdle(els.textLineHeight, force, String(sel.lineHeight));
    els.textLineHeightVal.textContent = Number(sel.lineHeight).toFixed(2);
    writeIfIdle(els.textJitter, force, String(sel.jitter));
    els.textJitterVal.textContent = Number(sel.jitter).toFixed(2);
    writeIfIdle(els.textRoughness, force, String(sel.roughness));
    els.textRoughnessVal.textContent = Number(sel.roughness).toFixed(2);
    const prep = prepared[selInfo.pageIndex] && prepared[selInfo.pageIndex].get(sel.id);
    if (prep && prep.error) {
      els.textError.textContent = String(prep.error);
      els.textError.hidden = false;
    } else {
      els.textError.textContent = '';
      els.textError.hidden = true;
    }
  }

  if (sel && sel.type === 'numberline') {
    writeNlInputs(sel, force);
    els.nlArrows.value = sel.arrows;
    writeIfIdle(els.nlFontSize, force, String(sel.fontSize));
    els.nlFontSizeVal.textContent = String(Math.round(sel.fontSize));
    writeIfIdle(els.nlRoughness, force, String(sel.roughness));
    els.nlRoughnessVal.textContent = Number(sel.roughness).toFixed(2);
  }

  if (sel && sel.type === 'image') {
    els.imageInfo.textContent = `原始 ${Math.round(sel.naturalW)}×${Math.round(sel.naturalH)} · 当前 ${Math.round(sel.w)}×${Math.round(sel.h)}`;
  }

  els.paperSize.value = doc.paper.size;
  for (const btn of orientationBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.orientation === doc.paper.orientation));
  }
  for (const btn of paperBtns) {
    btn.setAttribute('aria-pressed', String(btn.dataset.paper === doc.paper.style));
  }
  els.pageInfo.textContent = `第 ${pageIndex + 1} / ${doc.pages.length} 页`;
  els.deletePageBtn.disabled = doc.pages.length <= 1;

  els.deleteBtn.hidden = !sel;
  els.undoBtn.disabled = history.past.length === 0;
  els.redoBtn.disabled = history.future.length === 0;
}

/* ---------------------------------- 操作 ---------------------------------- */

function setTool(next) {
  tool = next;
  if (tool !== 'select') selectedId = null;
  for (const canvas of els.pages.querySelectorAll('canvas')) {
    if (STROKE_TOOLS.includes(tool)) canvas.style.cursor = 'crosshair';
    else if (tool === 'text') canvas.style.cursor = 'text';
    else canvas.style.cursor = 'default';
  }
  syncSidePanel();
  scheduleRender();
}

function deleteSelected() {
  if (!selectedId) return;
  const id = selectedId;
  selectedId = null;
  commit(doc, history, () => removeElement(doc, id));
  scheduleSave();
  syncSidePanel();
  scheduleRender();
}

function afterHistoryChange() {
  pageIndex = clamp(pageIndex, 0, doc.pages.length - 1);
  if (selectedId && !findElement(doc, selectedId)) selectedId = null;
  scheduleSave();
  syncSidePanel();
  scheduleRender();
}

function doUndo() {
  if (undo(doc, history)) afterHistoryChange();
}

function doRedo() {
  if (redo(doc, history)) afterHistoryChange();
}

function setPaper(patch) {
  commit(doc, history, () => {
    doc.paper = { ...doc.paper, ...patch };
    reflowToPage(doc);
  });
  if (selectedId && !findElement(doc, selectedId)) selectedId = null;
  scheduleSave();
  syncSidePanel();
  scheduleRender();
}

function setColor(color) {
  const c = String(color).toLowerCase();
  const sel = getSelected();
  if (sel && (sel.type === 'text' || sel.type === 'numberline' || sel.type === 'stroke')) {
    commit(doc, history, () => {
      updateElement(doc, sel.id, sel.type === 'stroke' ? { color: c } : { ink: c });
    });
  } else if (!sel && STROKE_TOOLS.includes(tool)) {
    doc.tools[tool] = { ...doc.tools[tool], color: c };
  } else {
    return;
  }
  scheduleSave();
  syncSidePanel();
  scheduleRender();
}

/* ------------------------------- 导入 / 图片 ------------------------------- */

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('读取失败'));
    reader.readAsDataURL(file);
  });
}

function loadImageSrc(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解析失败'));
    img.src = src;
  });
}

function visibleCenter() {
  const pagesEl = els.pages;
  const pr = pagesEl.getBoundingClientRect();
  let best = null;
  let bestArea = 0;
  const canvases = pagesEl.querySelectorAll('canvas');
  canvases.forEach((canvas, i) => {
    const r = canvas.getBoundingClientRect();
    const left = Math.max(pr.left, r.left, 0);
    const right = Math.min(pr.right, r.right, window.innerWidth);
    const top = Math.max(pr.top, r.top, 0);
    const bottom = Math.min(pr.bottom, r.bottom, window.innerHeight);
    const area = Math.max(0, right - left) * Math.max(0, bottom - top);
    if (area > bestArea) {
      bestArea = area;
      const z = currentZ || 1;
      best = {
        pageIndex: i,
        x: ((left + right) / 2 - r.left) / z,
        y: ((top + bottom) / 2 - r.top) / z,
      };
    }
  });
  if (best) return best;
  const { w, h } = pageSize(doc.paper);
  return { pageIndex: 0, x: w / 2, y: h / 2 };
}

async function insertImageFile(file, loc = {}) {
  if (!file) return;
  if (file.type === 'image/svg+xml') {
    showToast('不支持 SVG 图片', 'error');
    return;
  }
  if (!file.type || !file.type.startsWith('image/')) {
    showToast('无法识别该图片格式', 'error');
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    showToast('图片超过 25 MB，无法插入', 'error');
    return;
  }
  try {
    const src = await readFileAsDataURL(file);
    const img = await loadImageSrc(src);
    const { w: pageW, h: pageH } = pageSize(doc.paper);
    const idx = clamp(
      Number.isInteger(loc.pageIndex) ? loc.pageIndex : pageIndex,
      0,
      doc.pages.length - 1,
    );
    const nw = img.naturalWidth || img.width || 1;
    const nh = img.naturalHeight || img.height || 1;
    const k = Math.min(1, (pageW - 48) / nw, (pageH - 48) / nh);
    const w = Math.max(1, Math.round(nw * k));
    const h = Math.max(1, Math.round(nh * k));
    const cx = Number.isFinite(loc.x) ? loc.x : pageW / 2;
    const cy = Number.isFinite(loc.y) ? loc.y : pageH / 2;
    const x = clamp(cx - w / 2, 0, Math.max(0, pageW - w));
    const y = clamp(cy - h / 2, 0, Math.max(0, pageH - h));
    let created;
    commit(doc, history, () => {
      created = createImageElement(doc, { x, y, w, h, src, naturalW: nw, naturalH: nh });
      doc.pages[idx].elements.push(created);
    });
    pageIndex = idx;
    selectedId = created.id;
    tool = 'select';
    scheduleSave();
    syncSidePanel();
    scheduleRender();
  } catch (err) {
    console.error(err);
    showToast('图片读取失败', 'error');
  }
}

/* ------------------------------- 导出 / 打印 ------------------------------- */

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG 生成失败'));
    }, 'image/png');
  });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function exportPng() {
  try {
    const idx = clamp(pageIndex, 0, doc.pages.length - 1);
    const canvas = await renderPageCanvas(doc.pages[idx], doc.paper, 3);
    const blob = await canvasToBlob(canvas);
    downloadBlob(blob, `texsketch-page${idx + 1}-${timestamp()}.png`);
    showToast(`已导出 PNG · ${canvas.width} × ${canvas.height} px`);
  } catch (err) {
    console.error(err);
    showToast(err && err.message ? err.message : '导出失败', 'error');
  }
}

async function copyPng() {
  try {
    const idx = clamp(pageIndex, 0, doc.pages.length - 1);
    const canvas = await renderPageCanvas(doc.pages[idx], doc.paper, 2);
    const blob = await canvasToBlob(canvas);
    if (!navigator.clipboard || typeof window.ClipboardItem === 'undefined') {
      throw new Error('当前浏览器不支持复制图片，请使用「导出 PNG」');
    }
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    showToast('已复制 PNG 到剪贴板');
  } catch (err) {
    console.error(err);
    const message =
      err && err.name === 'NotAllowedError'
        ? '浏览器未允许写入剪贴板，请使用「导出 PNG」'
        : err && err.message
          ? err.message
          : '复制失败，请使用「导出 PNG」';
    showToast(message, 'error');
  }
}

async function preparePrint() {
  const [wMm, hMm] = paperMm(doc.paper);
  const urls = [];
  for (const page of doc.pages) {
    urls.push(await renderPageDataURL(page, doc.paper, 3));
  }
  const root = els.printRoot;
  root.replaceChildren();
  root.style.setProperty('--pw', `${wMm}mm`);
  root.style.setProperty('--ph', `${hMm}mm`);
  const imgs = [];
  for (const url of urls) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    root.appendChild(img);
    imgs.push(img);
  }
  els.printPageStyle.textContent = `@page { size: ${wMm}mm ${hMm}mm; margin: 0; }`;
  await Promise.all(
    imgs.map((img) =>
      typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve(),
    ),
  );
  return imgs.length;
}

async function printNote() {
  try {
    await preparePrint();
    window.print();
  } catch (err) {
    console.error(err);
    showToast(err && err.message ? err.message : '打印准备失败', 'error');
  }
}

/* --------------------------------- 确认条 --------------------------------- */

function askConfirm(text) {
  if (confirmResolver) {
    const prev = confirmResolver;
    confirmResolver = null;
    prev(false);
  }
  els.confirmText.textContent = text;
  els.confirmBar.hidden = false;
  return new Promise((resolve) => {
    confirmResolver = resolve;
  });
}

function resolveConfirm(value) {
  const resolver = confirmResolver;
  confirmResolver = null;
  els.confirmBar.hidden = true;
  if (resolver) resolver(value);
}

/* ---------------------------------- 绑定 ---------------------------------- */

function bindPointerAndGlobal() {
  window.addEventListener('paste', (e) => {
    const target = e.target;
    const tag = target && target.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (target && target.isContentEditable)
    ) {
      return;
    }
    let file = null;
    const items = e.clipboardData && e.clipboardData.items;
    if (items) {
      for (const item of items) {
        if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
          file = item.getAsFile();
          if (file) break;
        }
      }
    }
    if (!file && e.clipboardData && e.clipboardData.files) {
      for (const f of e.clipboardData.files) {
        if (f.type && f.type.startsWith('image/')) {
          file = f;
          break;
        }
      }
    }
    if (!file) return;
    e.preventDefault();
    insertImageFile(file, visibleCenter());
  });

  els.pages.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  els.pages.addEventListener('drop', (e) => {
    e.preventDefault();
    const files = Array.from((e.dataTransfer && e.dataTransfer.files) || [])
      .filter((f) => f.type && f.type.startsWith('image/'))
      .slice(0, 10);
    if (!files.length) return;
    let loc = visibleCenter();
    const targetEl = e.target instanceof Element ? e.target.closest('.page') : null;
    if (targetEl) {
      const canvas = targetEl.querySelector('canvas');
      if (canvas) {
        const idx = canvasIndexOf(canvas);
        const rect = canvas.getBoundingClientRect();
        loc = {
          pageIndex: idx,
          x: (e.clientX - rect.left) / currentZ,
          y: (e.clientY - rect.top) / currentZ,
        };
      }
    }
    files.forEach((file, k) => {
      insertImageFile(file, {
        pageIndex: loc.pageIndex,
        x: loc.x + k * 16,
        y: loc.y + k * 16,
      });
    });
  });

  els.imageBtn.addEventListener('click', () => {
    els.imageInput.click();
  });
  els.imageInput.addEventListener('change', () => {
    const files = Array.from(els.imageInput.files || []);
    els.imageInput.value = '';
    for (const file of files) {
      insertImageFile(file, visibleCenter());
    }
  });

  els.pasteBtn.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        throw new Error('unsupported');
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (!type) continue;
        const blob = await item.getType(type);
        const file = new File([blob], 'clipboard.png', { type });
        await insertImageFile(file, visibleCenter());
        return;
      }
      throw new Error('empty');
    } catch {
      showToast('请直接按 Ctrl+V 粘贴截图', 'error');
    }
  });

  els.importBtn.addEventListener('click', () => {
    els.noteInput.click();
  });
  els.noteInput.addEventListener('change', async () => {
    const file = els.noteInput.files && els.noteInput.files[0];
    els.noteInput.value = '';
    if (!file) return;
    let incoming;
    try {
      incoming = sanitizeDoc(JSON.parse(await file.text()));
    } catch (err) {
      showToast(err && err.message ? err.message : '笔记文件无效', 'error');
      return;
    }
    const ok = await askConfirm('导入将替换当前笔记，继续？');
    if (!ok) return;
    commit(doc, history, () => {
      doc.paper = incoming.paper;
      doc.pages = incoming.pages;
      doc.seedCounter = incoming.seedCounter;
    });
    pageIndex = 0;
    selectedId = null;
    scheduleSave();
    syncSidePanel();
    scheduleRender();
    showToast('已导入笔记');
  });

  window.addEventListener('keydown', (e) => {
    const key = e.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    const target = e.target;
    const tag = target && target.tagName;
    const isField =
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      (target && target.isContentEditable);
    const mod = e.ctrlKey || e.metaKey;

    if (target === els.textSource) {
      if (key === 'Escape' || (mod && key === 'Enter')) {
        e.preventDefault();
        els.textSource.blur();
        return;
      }
    }

    if (mod && lower === 's') {
      e.preventDefault();
      exportPng();
      return;
    }
    if (mod && lower === 'p') {
      e.preventDefault();
      printNote();
      return;
    }
    if (isField) return;

    if (key === 'Escape') {
      if (confirmResolver) {
        e.preventDefault();
        resolveConfirm(false);
        return;
      }
      if (tool !== 'select') {
        setTool('select');
      } else if (selectedId) {
        selectedId = null;
        syncSidePanel();
        scheduleRender();
      }
      return;
    }

    if (mod && lower === 'z') {
      e.preventDefault();
      if (e.shiftKey) doRedo();
      else doUndo();
      return;
    }
    if (mod && lower === 'y') {
      e.preventDefault();
      doRedo();
      return;
    }

    if (e.altKey) return;

    if (key === 'Delete' || key === 'Backspace') {
      if (selectedId) {
        e.preventDefault();
        deleteSelected();
      }
      return;
    }

    if (key.startsWith('Arrow') && selectedId) {
      const found = findElement(doc, selectedId);
      if (!found) return;
      let dx = 0;
      let dy = 0;
      const step = e.shiftKey ? 10 : 1;
      if (key === 'ArrowLeft') dx = -step;
      else if (key === 'ArrowRight') dx = step;
      else if (key === 'ArrowUp') dy = -step;
      else if (key === 'ArrowDown') dy = step;
      else return;
      e.preventDefault();
      const { w: pageW, h: pageH } = pageSize(doc.paper);
      const prepMap = prepared[found.pageIndex] || new Map();
      const b = elementBounds(found.el, prepMap.get(found.el.id));
      const box = clampBoxToPage(
        { x: found.el.x + dx, y: found.el.y + dy, w: found.el.w, h: b.h },
        pageW,
        pageH,
      );
      commit(doc, history, () => {
        updateElement(doc, found.el.id, { x: box.x, y: box.y });
      });
      scheduleSave();
      scheduleRender();
      return;
    }

    if (!e.ctrlKey && !e.metaKey && !e.altKey && key.length === 1) {
      const map = {
        v: 'select',
        t: 'text',
        n: 'numberline',
        p: 'pen',
        h: 'highlighter',
        l: 'line',
        r: 'rect',
        a: 'arrow',
      };
      if (map[lower]) {
        e.preventDefault();
        setTool(map[lower]);
      }
    }
  });

  window.addEventListener('resize', () => {
    if (zoomSetting === 'fit') scheduleRender();
  });

  window.addEventListener('pagehide', () => {
    saveDoc(doc);
  });

  window.addEventListener('afterprint', () => {
    els.printRoot.replaceChildren();
  });
}

function bindTopbarAndToolbar() {
  toolBtns.forEach((btn) => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });
  els.zoom.addEventListener('change', () => {
    zoomSetting = els.zoom.value;
    scheduleRender();
  });
  els.undoBtn.addEventListener('click', doUndo);
  els.redoBtn.addEventListener('click', doRedo);
  els.exportNoteBtn.addEventListener('click', () => {
    downloadDoc(doc);
    showToast('已导出笔记文件');
  });
  els.downloadBtn.addEventListener('click', exportPng);
  els.copyBtn.addEventListener('click', copyPng);
  els.printBtn.addEventListener('click', printNote);
}

function bindPanels() {
  inkBtns.forEach((btn) => {
    btn.addEventListener('click', () => setColor(btn.dataset.ink));
  });
  els.customInk.addEventListener('input', () => setColor(els.customInk.value));

  els.strokeWidth.addEventListener('input', () => {
    const val = Number(els.strokeWidth.value);
    if (!Number.isFinite(val)) return;
    const sel = getSelected();
    if (sel && sel.type === 'stroke') {
      commit(doc, history, () => updateElement(doc, sel.id, { width: val }));
      scheduleSave();
      scheduleRender();
    } else if (STROKE_TOOLS.includes(tool)) {
      doc.tools[tool] = { ...doc.tools[tool], width: val };
      scheduleSave();
    }
    els.strokeWidthVal.textContent = fmtNum(val);
  });

  els.textSource.addEventListener('input', () => {
    const sel = getSelected();
    if (!sel || sel.type !== 'text') return;
    beginTransaction(doc, history);
    updateElement(doc, sel.id, { source: els.textSource.value });
    scheduleRender();
    clearTimeout(textCommitTimer);
    textCommitTimer = setTimeout(() => {
      endTransaction(doc, history);
      scheduleSave();
      syncSidePanel();
    }, 800);
  });
  els.textSource.addEventListener('blur', () => {
    clearTimeout(textCommitTimer);
    endTransaction(doc, history);
    const sel = getSelected();
    if (sel && sel.type === 'text' && sel.source.trim() === '') {
      const id = sel.id;
      selectedId = null;
      commit(doc, history, () => removeElement(doc, id));
      scheduleSave();
      syncSidePanel();
      scheduleRender();
      return;
    }
    scheduleSave();
    syncSidePanel();
  });

  textStyleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const sel = getSelected();
      if (!sel || sel.type !== 'text') return;
      commit(doc, history, () => updateElement(doc, sel.id, { fontStyle: btn.dataset.textstyle }));
      scheduleSave();
      syncSidePanel();
      scheduleRender();
    });
  });

  function bindTextSlider(input, patch, label, fmt) {
    input.addEventListener('input', () => {
      const sel = getSelected();
      if (!sel || sel.type !== 'text') return;
      const num = Number(input.value);
      if (!Number.isFinite(num)) return;
      beginTransaction(doc, history);
      updateElement(doc, sel.id, patch(num));
      if (label) label.textContent = fmt(num);
      scheduleRender();
    });
    input.addEventListener('change', () => {
      endTransaction(doc, history);
      scheduleSave();
      syncSidePanel();
    });
  }
  bindTextSlider(
    els.textFontSize,
    (v) => ({ fontSize: v }),
    els.textFontSizeVal,
    (v) => String(Math.round(v)),
  );
  bindTextSlider(
    els.textLineHeight,
    (v) => ({ lineHeight: v }),
    els.textLineHeightVal,
    (v) => v.toFixed(2),
  );
  bindTextSlider(
    els.textJitter,
    (v) => ({ jitter: v }),
    els.textJitterVal,
    (v) => v.toFixed(2),
  );
  bindTextSlider(
    els.textRoughness,
    (v) => ({ roughness: v }),
    els.textRoughnessVal,
    (v) => v.toFixed(2),
  );

  els.reseedBtn.addEventListener('click', () => {
    const sel = getSelected();
    if (!sel || sel.type !== 'text') return;
    commit(doc, history, () => updateElement(doc, sel.id, { seed: nextSeed(doc) }));
    scheduleSave();
    syncSidePanel();
    scheduleRender();
  });

  [els.nlMin, els.nlMax, els.nlStep, els.nlLabelEvery, els.nlDecimals].forEach((input) => {
    input.addEventListener('change', () => {
      const sel = getSelected();
      if (!sel || sel.type !== 'numberline') return;
      const raw = {
        min: Number(els.nlMin.value),
        max: Number(els.nlMax.value),
        step: Number(els.nlStep.value),
        labelEvery: Number(els.nlLabelEvery.value),
        decimals: Number(els.nlDecimals.value),
      };
      if (
        ![raw.min, raw.max, raw.step, raw.labelEvery, raw.decimals].every((n) =>
          Number.isFinite(n),
        )
      ) {
        showToast('请输入数字', 'error');
        writeNlInputs(sel, true);
        return;
      }
      if (raw.max <= raw.min) {
        showToast('最大值需大于最小值', 'error');
        writeNlInputs(sel, true);
        return;
      }
      const norm = normalizeNumberLine({ ...raw, arrows: sel.arrows });
      const stepRaised = raw.step > 0 && norm.step > raw.step * (1 + 1e-9);
      commit(doc, history, () => {
        updateElement(doc, sel.id, {
          min: norm.min,
          max: norm.max,
          step: norm.step,
          labelEvery: norm.labelEvery,
          decimals: norm.decimals,
        });
      });
      writeNlInputs(norm, true);
      if (stepRaised) showToast('刻度过密，已自动放大步长');
      scheduleSave();
      syncSidePanel();
      scheduleRender();
    });
  });

  els.nlArrows.addEventListener('change', () => {
    const sel = getSelected();
    if (!sel || sel.type !== 'numberline') return;
    commit(doc, history, () => updateElement(doc, sel.id, { arrows: els.nlArrows.value }));
    scheduleSave();
    syncSidePanel();
    scheduleRender();
  });

  function bindNlSlider(input, patch, label, fmt) {
    input.addEventListener('input', () => {
      const sel = getSelected();
      if (!sel || sel.type !== 'numberline') return;
      const num = Number(input.value);
      if (!Number.isFinite(num)) return;
      beginTransaction(doc, history);
      updateElement(doc, sel.id, patch(num));
      if (label) label.textContent = fmt(num);
      scheduleRender();
    });
    input.addEventListener('change', () => {
      endTransaction(doc, history);
      scheduleSave();
      syncSidePanel();
    });
  }
  bindNlSlider(
    els.nlFontSize,
    (v) => ({ fontSize: v }),
    els.nlFontSizeVal,
    (v) => String(Math.round(v)),
  );
  bindNlSlider(
    els.nlRoughness,
    (v) => ({ roughness: v }),
    els.nlRoughnessVal,
    (v) => v.toFixed(2),
  );

  els.paperSize.addEventListener('change', () => {
    setPaper({ size: els.paperSize.value });
  });
  orientationBtns.forEach((btn) => {
    btn.addEventListener('click', () => setPaper({ orientation: btn.dataset.orientation }));
  });
  paperBtns.forEach((btn) => {
    btn.addEventListener('click', () => setPaper({ style: btn.dataset.paper }));
  });

  els.addPageBtn.addEventListener('click', () => {
    commit(doc, history, () => {
      doc.pages.push({ id: uid('page'), elements: [] });
    });
    pageIndex = doc.pages.length - 1;
    selectedId = null;
    scrollToPage = true;
    scheduleSave();
    syncSidePanel();
    scheduleRender();
  });

  els.deletePageBtn.addEventListener('click', async () => {
    if (doc.pages.length <= 1) return;
    const idx = clamp(pageIndex, 0, doc.pages.length - 1);
    const n = idx + 1;
    if (doc.pages[idx].elements.length) {
      const ok = await askConfirm(`删除第 ${n} 页及其内容？`);
      if (!ok) return;
    }
    commit(doc, history, () => {
      doc.pages.splice(idx, 1);
    });
    pageIndex = clamp(pageIndex, 0, doc.pages.length - 1);
    if (selectedId && !findElement(doc, selectedId)) selectedId = null;
    scheduleSave();
    syncSidePanel();
    scheduleRender();
  });

  els.deleteBtn.addEventListener('click', deleteSelected);
  els.confirmOk.addEventListener('click', () => resolveConfirm(true));
  els.confirmCancel.addEventListener('click', () => resolveConfirm(false));
}

/* ---------------------------------- 启动 ---------------------------------- */

function cacheEls() {
  const byId = (id) => document.getElementById(id);
  els = {
    undoBtn: byId('undoBtn'),
    redoBtn: byId('redoBtn'),
    importBtn: byId('importBtn'),
    exportNoteBtn: byId('exportNoteBtn'),
    copyBtn: byId('copyBtn'),
    printBtn: byId('printBtn'),
    downloadBtn: byId('downloadBtn'),
    imageBtn: byId('imageBtn'),
    pasteBtn: byId('pasteBtn'),
    zoom: byId('zoom'),
    imageInput: byId('imageInput'),
    noteInput: byId('noteInput'),
    pages: byId('pages'),
    sidePanel: byId('sidePanel'),
    panelInk: byId('panelInk'),
    panelWidth: byId('panelWidth'),
    panelText: byId('panelText'),
    panelNumberLine: byId('panelNumberLine'),
    panelImage: byId('panelImage'),
    panelPaper: byId('panelPaper'),
    strokeWidth: byId('strokeWidth'),
    strokeWidthVal: byId('strokeWidthVal'),
    textSource: byId('textSource'),
    textError: byId('textError'),
    textFontSize: byId('textFontSize'),
    textLineHeight: byId('textLineHeight'),
    textJitter: byId('textJitter'),
    textRoughness: byId('textRoughness'),
    textFontSizeVal: byId('textFontSizeVal'),
    textLineHeightVal: byId('textLineHeightVal'),
    textJitterVal: byId('textJitterVal'),
    textRoughnessVal: byId('textRoughnessVal'),
    reseedBtn: byId('reseedBtn'),
    nlMin: byId('nlMin'),
    nlMax: byId('nlMax'),
    nlStep: byId('nlStep'),
    nlLabelEvery: byId('nlLabelEvery'),
    nlDecimals: byId('nlDecimals'),
    nlArrows: byId('nlArrows'),
    nlFontSize: byId('nlFontSize'),
    nlRoughness: byId('nlRoughness'),
    nlFontSizeVal: byId('nlFontSizeVal'),
    nlRoughnessVal: byId('nlRoughnessVal'),
    imageInfo: byId('imageInfo'),
    paperSize: byId('paperSize'),
    pageInfo: byId('pageInfo'),
    addPageBtn: byId('addPageBtn'),
    deletePageBtn: byId('deletePageBtn'),
    deleteBtn: byId('deleteBtn'),
    confirmBar: byId('confirmBar'),
    confirmText: byId('confirmText'),
    confirmOk: byId('confirmOk'),
    confirmCancel: byId('confirmCancel'),
    printRoot: byId('printRoot'),
    printPageStyle: byId('printPageStyle'),
    toast: byId('toast'),
    customInk: byId('customInk'),
  };
  toolBtns = Array.from(document.querySelectorAll('[data-tool]'));
  inkBtns = Array.from(document.querySelectorAll('[data-ink]'));
  paperBtns = Array.from(document.querySelectorAll('[data-paper]'));
  orientationBtns = Array.from(document.querySelectorAll('[data-orientation]'));
  textStyleBtns = Array.from(document.querySelectorAll('[data-textstyle]'));
  handRows = Array.from(document.querySelectorAll('[data-hand-only]'));
}

async function boot() {
  cacheEls();
  try {
    const loaded = await loadDoc();
    doc = loaded || createEmptyDoc();
  } catch {
    doc = createEmptyDoc();
  }
  bindPointerAndGlobal();
  bindTopbarAndToolbar();
  bindPanels();
  ensureFonts();
  window.__texsketch = {
    doc: () => doc,
    selectedId: () => selectedId,
    tool: () => tool,
    pageIndex: () => pageIndex,
    preparePrint,
  };
  syncSidePanel();
  await render();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
