import { ensureMathJax, prepareMath, drawPreparedMath } from './math.js';
import { ensureFonts, FONT_STACK, TEX_FONT_STACK } from './fonts.js';

export const TEXT_PAD_X = 8;
export const TEXT_PAD_Y = 6;

const INLINE_MATH_RATIO = 1.08;
const DISPLAY_MATH_RATIO = 1.2;
const PARA_GAP = 0.85;
const DISPLAY_TOP_PAD = 0.45;
const DISPLAY_BOTTOM_PAD = 0.45;
const MATH_CACHE_LIMIT = 400;

const mathCache = new Map();

const CLOSING_PUNCT = new Set([
  ...'，。、；：！？）》」』】〕〉…—,.;:!?%)]}’”',
]);

let graphemeSegmenter = null;
try {
  graphemeSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
} catch {
  graphemeSegmenter = null;
}

function splitGraphemes(str) {
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(str), (s) => s.segment);
  }
  return Array.from(str);
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------------------------- 解析 ---------------------------------- */

function detectMode(src) {
  let hasDelimiter = false;
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === '\\') {
      const next = src[i + 1];
      if (next === '(' || next === '[') {
        hasDelimiter = true;
        break;
      }
      i += 1;
      continue;
    }
    if (src[i] === '$') {
      hasDelimiter = true;
      break;
    }
  }
  if (hasDelimiter) return 'mixed';
  if (/[\u3400-\u9fff\uf900-\ufaff]/.test(src)) return 'mixed';
  if (/\\[a-zA-Z]+|[\^_{}]/.test(src)) return 'math';
  if (/[A-Za-z0-9]\s*[=<>+\-*/]\s*[A-Za-z0-9]/.test(src)) return 'math';
  return 'mixed';
}

function findDollarSingleClose(src, from) {
  for (let j = from; j < src.length; j += 1) {
    if (src[j] === '\\') {
      j += 1;
      continue;
    }
    if (src[j] === '$') return j;
  }
  return -1;
}

function findDollarDoubleClose(src, from) {
  for (let j = from; j < src.length - 1; j += 1) {
    if (src[j] === '\\') {
      j += 1;
      continue;
    }
    if (src[j] === '$' && src[j + 1] === '$') return j;
  }
  return -1;
}

function findLiteralClose(src, from, closeChar) {
  for (let j = from; j < src.length - 1; j += 1) {
    if (src[j] === '\\' && src[j + 1] === closeChar) return j;
    if (src[j] === '\\') j += 1;
  }
  return -1;
}

function splitSegments(src) {
  const segments = [];
  let text = '';
  let i = 0;

  const pushText = () => {
    if (text) {
      segments.push({ type: 'text', value: text });
      text = '';
    }
  };

  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      const next = src[i + 1];
      if (next === '$') {
        text += '$';
        i += 2;
        continue;
      }
      if (next === '(' || next === '[') {
        const closeChar = next === '(' ? ')' : ']';
        const end = findLiteralClose(src, i + 2, closeChar);
        if (end !== -1) {
          pushText();
          const tex = src.slice(i + 2, end).trim();
          if (tex) segments.push({ type: next === '(' ? 'inline' : 'display', tex });
          i = end + 2;
          continue;
        }
      }
      if (next === '\\') {
        text += src.slice(i, i + 2);
        i += 2;
        continue;
      }
      text += c;
      i += 1;
      continue;
    }

    if (c === '$') {
      if (src[i + 1] === '$') {
        const end = findDollarDoubleClose(src, i + 2);
        if (end !== -1) {
          pushText();
          const tex = src.slice(i + 2, end).trim();
          if (tex) segments.push({ type: 'display', tex });
          i = end + 2;
          continue;
        }
      } else {
        const end = findDollarSingleClose(src, i + 1);
        if (end !== -1) {
          pushText();
          const tex = src.slice(i + 1, end).trim();
          if (tex) segments.push({ type: 'inline', tex });
          i = end + 1;
          continue;
        }
      }
    }

    text += c;
    i += 1;
  }

  pushText();
  return segments;
}

function parseMixed(src) {
  const segments = splitSegments(src);
  const blocks = [];
  let para = null;
  let pendingNewlines = 0;

  const ensurePara = () => {
    if (!para) {
      para = { type: 'paragraph', items: [] };
      blocks.push(para);
    }
    return para;
  };

  const closePara = () => {
    if (para) {
      while (para.items.length && para.items[para.items.length - 1].type === 'break') {
        para.items.pop();
      }
      if (!para.items.length) blocks.pop();
    }
    para = null;
  };

  for (const seg of segments) {
    if (seg.type === 'text') {
      const parts = seg.value.split('\n');
      for (let k = 0; k < parts.length; k += 1) {
        const chunk = parts[k];
        if (chunk.length > 0) {
          if (para && para.items.length > 0) {
            if (pendingNewlines >= 2) {
              closePara();
            } else if (pendingNewlines === 1) {
              para.items.push({ type: 'break' });
            }
          }
          pendingNewlines = 0;
          if (para || chunk.trim().length > 0) {
            ensurePara().items.push({ type: 'text', value: chunk });
          }
        }
        if (k < parts.length - 1) {
          pendingNewlines = Math.min(2, pendingNewlines + 1);
        }
      }
    } else if (seg.type === 'inline') {
      if (para && para.items.length > 0) {
        if (pendingNewlines >= 2) {
          closePara();
        } else if (pendingNewlines === 1) {
          para.items.push({ type: 'break' });
        }
      }
      pendingNewlines = 0;
      ensurePara().items.push({ type: 'math', tex: seg.tex });
    } else if (seg.type === 'display') {
      closePara();
      pendingNewlines = 0;
      blocks.push({ type: 'display', tex: seg.tex });
    }
  }

  closePara();

  return blocks.filter((b) => b.type === 'display' || (b.items && b.items.length > 0));
}

function stripOuterDelimiters(tex) {
  let t = tex.trim();
  if (t.startsWith('$$') && t.endsWith('$$') && t.length > 4) {
    t = t.slice(2, -2).trim();
  } else if (t.startsWith('\\[') && t.endsWith('\\]')) {
    t = t.slice(2, -2).trim();
  } else if (t.startsWith('\\(') && t.endsWith('\\)')) {
    t = t.slice(2, -2).trim();
  } else if (t.startsWith('$') && t.endsWith('$') && t.length > 2) {
    t = t.slice(1, -1).trim();
  }
  return t;
}

export function parseSource(raw, mode = 'auto') {
  const src = String(raw ?? '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return [];
  let resolved = mode;
  if (resolved !== 'auto' && resolved !== 'mixed' && resolved !== 'math') resolved = 'auto';
  if (resolved === 'auto') resolved = detectMode(src);
  if (resolved === 'math') {
    const tex = stripOuterDelimiters(src);
    return tex ? [{ type: 'display', tex }] : [];
  }
  return parseMixed(src);
}

/* --------------------------------- 文本排版 -------------------------------- */

function makeTextAtom(text, ctx, noBreakBefore = false, flat = false) {
  const graphemes = splitGraphemes(text).map((ch) => ({
    ch,
    w: ctx.measureText(ch).width,
  }));
  const width = flat
    ? ctx.measureText(text).width
    : graphemes.reduce((sum, g) => sum + g.w, 0);
  return { kind: 'text', text, graphemes, width, noBreakBefore, flat };
}

function buildTextAtoms(text, ctx, contentWidth, spaceWidth, flatText = false) {
  const tokens =
    text.match(/[A-Za-z0-9]+(?:['’\-\u2010\u2011][A-Za-z0-9]+)*|[ \t\u3000]+|./gsu) || [];
  const atoms = [];

  for (const token of tokens) {
    if (/^[ \t\u3000]+$/.test(token)) {
      atoms.push({ kind: 'space', width: spaceWidth });
      continue;
    }

    if (CLOSING_PUNCT.has(token) && atoms.length) {
      const prev = atoms[atoms.length - 1];
      if (prev.kind === 'text') {
        prev.text += token;
        if (prev.flat) {
          prev.width = ctx.measureText(prev.text).width;
        } else {
          prev.graphemes = splitGraphemes(prev.text).map((ch) => ({
            ch,
            w: ctx.measureText(ch).width,
          }));
          prev.width = prev.graphemes.reduce((sum, g) => sum + g.w, 0);
        }
        continue;
      }
      atoms.push(makeTextAtom(token, ctx, true, flatText));
      continue;
    }

    const atom = makeTextAtom(token, ctx, false, flatText);
    if (atom.width > contentWidth) {
      for (const g of atom.graphemes) {
        atoms.push({
          kind: 'text',
          text: g.ch,
          graphemes: [g],
          width: g.w,
          noBreakBefore: false,
          flat: flatText,
        });
      }
    } else {
      atoms.push(atom);
    }
  }

  return atoms;
}

function makeInlineMathAtom(tex, results, keyFor, inlineFontPx, F, contentWidth) {
  const pr = results.get(keyFor(tex, false, inlineFontPx));
  const padX = F * 0.12;
  let fit = 1;
  if (pr.width + padX * 2 > contentWidth) {
    fit = Math.max(0.1, (contentWidth - padX * 2) / pr.width);
  }
  return {
    kind: 'math',
    prepared: pr,
    width: pr.width * fit + padX * 2,
    ascent: pr.ascent * fit,
    descent: Math.max(0, pr.descent * fit),
    fit,
    padX,
    noBreakBefore: false,
  };
}

function buildParagraphAtoms(block, ctx, options) {
  const {
    contentWidth,
    spaceWidth,
    results,
    keyFor,
    inlineFontPx,
    F,
    flatText,
  } = options;
  const atoms = [];
  for (const item of block.items) {
    if (item.type === 'break') {
      atoms.push({ kind: 'break' });
    } else if (item.type === 'text') {
      atoms.push(...buildTextAtoms(item.value, ctx, contentWidth, spaceWidth, flatText));
    } else if (item.type === 'math') {
      atoms.push(makeInlineMathAtom(item.tex, results, keyFor, inlineFontPx, F, contentWidth));
    }
  }
  return atoms;
}

function layoutParagraph(block, ctx, options) {
  const {
    contentWidth,
    F,
    lineHeightPx,
    baseAscent,
    baseDescent,
  } = options;
  const atoms = buildParagraphAtoms(block, ctx, options);

  const lines = [];
  let current = { atoms: [], width: 0 };
  let pendingSpace = null;

  const flush = () => {
    if (current.atoms.length) lines.push(current);
    current = { atoms: [], width: 0 };
    pendingSpace = null;
  };

  for (const atom of atoms) {
    if (atom.kind === 'break') {
      flush();
      continue;
    }
    if (atom.kind === 'space') {
      if (current.atoms.length) pendingSpace = atom;
      continue;
    }

    const gap = pendingSpace ? pendingSpace.width : 0;
    if (current.atoms.length > 0 && current.width + gap + atom.width > contentWidth + 0.25) {
      const overflow = current.width + gap + atom.width - contentWidth;
      if (atom.noBreakBefore && overflow <= F * 1.8) {
        if (gap) current.width += gap;
        const placed = { ...atom, x: current.width };
        current.atoms.push(placed);
        current.width += atom.width;
        pendingSpace = null;
        continue;
      }
      flush();
    }

    if (pendingSpace && current.atoms.length > 0) current.width += pendingSpace.width;
    const placed = { ...atom, x: current.width };
    current.atoms.push(placed);
    current.width += atom.width;
    pendingSpace = null;
  }
  flush();

  if (!lines.length) lines.push({ atoms: [], width: 0 });

  for (const line of lines) {
    let ascent = baseAscent;
    let descent = baseDescent;
    for (const atom of line.atoms) {
      if (atom.kind === 'math') {
        ascent = Math.max(ascent, atom.ascent + F * 0.06);
        descent = Math.max(descent, atom.descent + F * 0.06);
      }
    }
    const natural = ascent + descent;
    const h = Math.max(lineHeightPx, natural + F * 0.24);
    line.ascent = (h - natural) / 2 + ascent;
    line.height = h;
  }

  return lines;
}

/* --------------------------------- 绘制工具 -------------------------------- */

function drawTextAtom(ctx, atom, x, baseline, F, fontStack, ink, jitter, rng) {
  ctx.font = `${F}px ${fontStack}`;
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if (atom.flat) {
    ctx.fillText(atom.text, x, baseline);
    return;
  }
  let cursor = x;

  for (const g of atom.graphemes) {
    if (g.ch.trim()) {
      let angle = 0;
      let dx = 0;
      let dy = 0;
      if (jitter > 0) {
        angle = (rng() - 0.5) * 0.05 * jitter;
        dx = (rng() - 0.5) * F * 0.02 * jitter;
        dy = (rng() - 0.5) * F * 0.04 * jitter;
      }
      ctx.save();
      ctx.translate(cursor + g.w / 2 + dx, baseline - F * 0.32 + dy);
      if (angle) ctx.rotate(angle);
      ctx.fillText(g.ch, -g.w / 2, F * 0.32);
      ctx.restore();
    }
    cursor += g.w;
  }
}

function getPreparedMath(key, factory) {
  let pending = mathCache.get(key);
  if (!pending) {
    pending = factory().catch((err) => {
      mathCache.delete(key);
      throw err;
    });
    mathCache.set(key, pending);
    if (mathCache.size > MATH_CACHE_LIMIT) {
      const oldestKey = mathCache.keys().next().value;
      mathCache.delete(oldestKey);
    }
  }
  return pending;
}

/* ------------------------------- 文本框入口 ------------------------------- */

export async function prepareTextBox(source, style, width, { scale = 2 } = {}) {
  const blocks = parseSource(source, 'auto');
  await Promise.all([ensureFonts(), ensureMathJax()]);

  const F = style.fontSize;
  const isTex = style.fontStyle === 'tex';
  const fontStack = isTex ? TEX_FONT_STACK : FONT_STACK;
  const inlineFontPx = F * INLINE_MATH_RATIO;
  const displayFontPx = F * DISPLAY_MATH_RATIO;
  const ink = style.ink;
  const roughness = style.roughness;
  const seed = style.seed;

  const keyFor = (tex, display, fontPx) =>
    [
      tex,
      display ? 1 : 0,
      fontPx.toFixed(4),
      ink,
      roughness.toFixed(3),
      seed,
      scale,
      isTex ? 'tex' : 'hand',
    ].join('\u0001');

  const requests = new Map();
  for (const block of blocks) {
    if (block.type === 'display') {
      const key = keyFor(block.tex, true, displayFontPx);
      if (!requests.has(key)) {
        requests.set(key, {
          tex: block.tex,
          display: true,
          fontPx: displayFontPx,
        });
      }
    } else {
      for (const item of block.items) {
        if (item.type === 'math') {
          const key = keyFor(item.tex, false, inlineFontPx);
          if (!requests.has(key)) {
            requests.set(key, {
              tex: item.tex,
              display: false,
              fontPx: inlineFontPx,
            });
          }
        }
      }
    }
  }

  const results = new Map();
  await Promise.all(
    Array.from(requests.entries()).map(async ([key, req]) => {
      const prepared = await getPreparedMath(key, () =>
        prepareMath({
          ...req,
          ink,
          roughness,
          seed,
          fontStack,
          renderScale: scale,
          texStyle: isTex,
        }),
      );
      results.set(key, prepared);
    }),
  );

  const contentWidth = Math.max(40, width - TEXT_PAD_X * 2);
  const lineHeightPx = F * style.lineHeight;

  const mctx = document.createElement('canvas').getContext('2d');
  mctx.font = `${F}px ${fontStack}`;
  const textProbe = mctx.measureText('国Agjy');
  const baseAscent = Math.min(F * 0.95, Math.max(F * 0.8, textProbe.actualBoundingBoxAscent || 0));
  const baseDescent = Math.min(F * 0.34, Math.max(F * 0.22, textProbe.actualBoundingBoxDescent || 0));
  const spaceWidth = Math.max(F * 0.24, mctx.measureText(' ').width);

  const paragraphOptions = {
    contentWidth,
    F,
    lineHeightPx,
    baseAscent,
    baseDescent,
    spaceWidth,
    results,
    keyFor,
    inlineFontPx,
    flatText: isTex,
  };

  const layoutItems = [];
  let cursorY = 0;

  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.type === 'display') {
      const pr = results.get(keyFor(block.tex, true, displayFontPx));
      const fit = Math.min(1, contentWidth / pr.width);
      const topPad = F * DISPLAY_TOP_PAD;
      const bottomPad = F * DISPLAY_BOTTOM_PAD;
      const dw = pr.width * fit;
      const dh = pr.height * fit;
      layoutItems.push({
        type: 'display',
        prepared: pr,
        fit,
        x: TEXT_PAD_X + (contentWidth - dw) / 2,
        yTop: cursorY + topPad,
      });
      cursorY += topPad + dh + bottomPad;
    } else {
      const lines = layoutParagraph(block, mctx, paragraphOptions);
      let y = cursorY;
      for (const line of lines) {
        line.y = y;
        y += line.height;
      }
      layoutItems.push({ type: 'paragraph', lines });
      cursorY = y;
      const next = blocks[i + 1];
      if (next) {
        cursorY += F * (next.type === 'display' ? 0.35 : PARA_GAP);
      }
    }
  }

  if (cursorY > 20000) throw new Error('文本框内容过长');

  const height = blocks.length
    ? Math.ceil(cursorY + TEXT_PAD_Y * 2)
    : Math.ceil(F * style.lineHeight + TEXT_PAD_Y * 2);

  const jitter = isTex ? 0 : style.jitter;
  const rng = mulberry32(
    (hashString('texsketch-text') ^ Math.imul(seed | 0, 2246822519)) >>> 0,
  );

  return {
    width,
    height,
    items: layoutItems,
    F,
    fontStack,
    ink,
    jitter,
    rng,
  };
}

export function drawTextBox(ctx, prepared, x, yTop) {
  const { items, F, fontStack, ink, jitter, rng } = prepared;
  for (const item of items) {
    if (item.type === 'display') {
      drawPreparedMath(ctx, item.prepared, x + item.x, yTop + TEXT_PAD_Y + item.yTop, item.fit);
      continue;
    }
    for (const line of item.lines) {
      const baseline = yTop + TEXT_PAD_Y + line.y + line.ascent;
      for (const atom of line.atoms) {
        const ax = x + TEXT_PAD_X + atom.x;
        if (atom.kind === 'math') {
          drawPreparedMath(
            ctx,
            atom.prepared,
            ax + atom.padX,
            baseline - atom.ascent,
            atom.fit,
          );
        } else if (atom.kind === 'text') {
          drawTextAtom(
            ctx,
            atom,
            ax,
            baseline,
            F,
            fontStack,
            ink,
            jitter,
            rng,
          );
        }
      }
    }
  }
}
