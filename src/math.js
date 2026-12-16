import { roughGenerator as generator, drawRoughDrawable } from './sketch.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Excalifont 的字形覆盖区间（由字体 cmap 导出）。
// 不在覆盖范围内的符号（∫ √ ∞ ≤ ≥ → 等）保留 MathJax 原始矢量路径。
const EXCALIFONT_RANGES = [
  [0x20, 0x7e],
  [0xa0, 0xa3],
  [0xa5, 0xa6],
  [0xa8, 0xab],
  [0xad, 0xb1],
  [0xb4, 0xb4],
  [0xb6, 0xb8],
  [0xba, 0x137],
  [0x139, 0x149],
  [0x14c, 0x17e],
  [0x192, 0x192],
  [0x1fc, 0x1ff],
  [0x218, 0x21b],
  [0x237, 0x237],
  [0x2bc, 0x2bc],
  [0x2c6, 0x2c7],
  [0x2d8, 0x2dd],
  [0x300, 0x304],
  [0x306, 0x308],
  [0x30a, 0x30c],
  [0x326, 0x328],
  [0x37e, 0x37e],
  [0x384, 0x38a],
  [0x38c, 0x38c],
  [0x38e, 0x393],
  [0x395, 0x3a1],
  [0x3a3, 0x3a8],
  [0x3aa, 0x3cf],
  [0x3d7, 0x3d7],
  [0x400, 0x45f],
  [0x462, 0x463],
  [0x472, 0x475],
  [0x490, 0x491],
  [0x4d8, 0x4d9],
  [0x4e2, 0x4e3],
  [0x4e6, 0x4e9],
  [0x4ee, 0x4ef],
  [0x1e80, 0x1e85],
  [0x1ef2, 0x1ef3],
  [0x2013, 0x2014],
  [0x2018, 0x201a],
  [0x201c, 0x201e],
  [0x2020, 0x2020],
  [0x2022, 0x2022],
  [0x2024, 0x2026],
  [0x2030, 0x2030],
  [0x2039, 0x203a],
  [0x20ac, 0x20ac],
  [0x2113, 0x2113],
  [0x2116, 0x2116],
  [0x2122, 0x2122],
  [0x212e, 0x212e],
  [0x2211, 0x2212],
  [0xfb01, 0xfb02],
];

// 这些运算符改用手绘线条绘制，线宽与分数线保持一致。
const LINE_OPERATORS = new Set(['−', '-', '+', '=', '<', '>']);
// 括号类字形允许略宽于 TeX 槽位，避免被压扁。
const BRACKET_GLYPHS = new Set(['(', ')', '[', ']', '{', '}', '|']);
// 需要垂直居中的字体运算符（不参与手绘线条替换）。
const CENTERED_FONT_OPERATORS = new Set(['±', '×', '÷', '∓']);
// 运算符在正文大小下的 MathJax 包围盒（单位：1000 units/em），用于推算上下标缩放。
const OPERATOR_NOMINAL = {
  '−': [431, 28],
  '-': [431, 28],
  '+': [666, 665],
  '=': [666, 234],
  '<': [611, 580],
  '>': [611, 580],
};
// 这些常见关系符 / 箭头也改用手绘线条，避免与手写的 = < > 风格割裂。
const DRAWN_SYMBOLS = new Set([
  '≤',
  '≥',
  '≠',
  '≈',
  '≡',
  '∼',
  '→',
  '←',
  '↔',
  '⇒',
  '⇐',
  '⇔',
  '↦',
]);
const SYMBOL_ALIASES = {
  '⟶': '→',
  '⟵': '←',
  '⟷': '↔',
  '⟹': '⇒',
  '⟸': '⇐',
  '⟺': '⇔',
  '⟼': '↦',
};
const SYMBOL_NOMINAL = {
  '≤': [611, 774],
  '≥': [611, 774],
  '≠': [666, 931],
  '≈': [667, 428],
  '≡': [666, 428],
  '∼': [667, 234],
  '→': [889, 522],
  '←': [889, 522],
  '↔': [889, 522],
  '⇒': [1000, 522],
  '⇐': [1000, 522],
  '⇔': [1000, 522],
  '↦': [1000, 522],
};
// 超过 1.18em 的大号括号、大型运算符保留 MathJax 路径，避免被拉粗。
const LARGE_GLYPH_EM = 1.18;
const MAX_GLYPH_SCALE = 1.08;
// \mathbb{R} 等双线体在 Xiaolai 中有手写字形；其余补充平面双线体保留 MathJax 路径。
const DOUBLESTRUCK_LETTERLIKE = new Set([0x2102, 0x210d, 0x2115, 0x2119, 0x211a, 0x211d, 0x2124]);
const DOUBLESTRUCK_SUPPLEMENTARY = [
  [0x1d538, 0x1d56b],
  [0x1d7d8, 0x1d7e1],
];

let mathJaxPromise = null;
let measureHost = null;
let measureCtx = null;

export function ensureMathJax() {
  if (mathJaxPromise) return mathJaxPromise;

  window.MathJax = {
    startup: { typeset: false },
    options: { enableMenu: false },
    svg: { fontCache: 'none' },
  };

  mathJaxPromise = import('mathjax/es5/tex-svg-full.js')
    .then(() => {
      const mj = window.MathJax;
      if (!mj || !mj.startup || !mj.startup.promise) {
        throw new Error('MathJax 初始化失败');
      }
      return mj.startup.promise.then(() => mj);
    })
    .catch((err) => {
      mathJaxPromise = null;
      throw err;
    });

  return mathJaxPromise;
}

function getMeasureHost() {
  if (!measureHost) {
    measureHost = document.createElement('div');
    measureHost.id = 'texsketch-measure';
    measureHost.setAttribute('aria-hidden', 'true');
    Object.assign(measureHost.style, {
      position: 'fixed',
      left: '-10000px',
      top: '0',
      visibility: 'hidden',
      pointerEvents: 'none',
      fontSize: '16px',
      width: 'max-content',
      zIndex: '-1',
    });
    document.body.appendChild(measureHost);
  }
  return measureHost;
}

function getMeasureCtx() {
  if (!measureCtx) {
    measureCtx = document.createElement('canvas').getContext('2d');
  }
  return measureCtx;
}

function inExcalifont(ch) {
  for (const cp of Array.from(ch)) {
    const code = cp.codePointAt(0);
    let covered = false;
    for (const [a, b] of EXCALIFONT_RANGES) {
      if (code >= a && code <= b) {
        covered = true;
        break;
      }
    }
    if (!covered) return false;
  }
  return true;
}

/**
 * 把 MathJax 的数学字母还原成普通字符；只有 Excalifont 覆盖的字符才替换。
 * 返回 null 表示保留 MathJax 原始路径。
 */
function rawDisplayChar(cp) {
  if (
    cp === 0x2061 ||
    cp === 0xa0 ||
    cp === 0x20 ||
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0xfeff
  ) {
    return null;
  }
  if (
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe000 && cp <= 0xf8ff)
  ) {
    return null;
  }
  try {
    const ch = String.fromCodePoint(cp).normalize('NFKC');
    if (!ch || /^[\s\u00a0]+$/.test(ch)) return null;
    return ch;
  } catch {
    return null;
  }
}

function mapCodepoint(cp) {
  if (
    cp === 0x2061 ||
    cp === 0xa0 ||
    cp === 0x20 ||
    cp === 0x200b ||
    cp === 0x200c ||
    cp === 0x200d ||
    cp === 0xfeff
  ) {
    return ' ';
  }
  if (
    (cp >= 0x300 && cp <= 0x36f) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xe000 && cp <= 0xf8ff)
  ) {
    return null;
  }
  try {
    const raw = String.fromCodePoint(cp);
    if (DOUBLESTRUCK_LETTERLIKE.has(cp)) return raw;
    if (DOUBLESTRUCK_SUPPLEMENTARY.some(([a, b]) => cp >= a && cp <= b)) return null;
    const ch = raw.normalize('NFKC');
    if (!ch) return '';
    if (/^[\s\u00a0]+$/.test(ch)) return ' ';
    return inExcalifont(ch) ? ch : null;
  } catch {
    return null;
  }
}

function transformBox(el, root, rootInv) {
  const b = el.getBBox();
  const m = rootInv.multiply(el.getScreenCTM());
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const corners = [
    [b.x, b.y],
    [b.x + b.width, b.y],
    [b.x, b.y + b.height],
    [b.x + b.width, b.y + b.height],
  ];
  for (const [x, y] of corners) {
    const p = root.createSVGPoint();
    p.x = x;
    p.y = y;
    const q = p.matrixTransform(m);
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function loadSvgImage(svg) {
  const xml = new XMLSerializer().serializeToString(svg);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (img.decode) await img.decode();
      } catch {
        // 已加载完成，decode 失败不影响绘制
      }
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('公式图像生成失败'));
    };
    img.src = url;
  });
}

function drawGlyph(ctx, g, fontStack, ink) {
  const kx = g.k * g.sx;
  const ky = g.k * g.sy;
  ctx.save();
  ctx.translate(g.x + g.inkLeft * kx, g.y + g.inkAscent * ky);
  ctx.scale(kx, ky);
  ctx.font = `100px ${fontStack}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ink;
  ctx.fillText(g.ch, 0, 0);
  ctx.restore();
}

/**
 * 用 MathJax 计算排版，再把 Excalifont 覆盖的字形替换成手写字体绘制。
 * 其他符号保留 MathJax 矢量路径并加上手绘扰动。
 */
export async function prepareMath({
  tex,
  display,
  fontPx,
  ink,
  roughness,
  seed,
  fontStack,
  renderScale,
  texStyle = false,
}) {
  const mj = await ensureMathJax();

  let node;
  try {
    node = mj.tex2svg(tex, { display });
  } catch (err) {
    throw new Error(`公式解析失败：${err.message || err}`);
  }
  const merror = node.querySelector('[data-mjx-error]');
  if (merror) {
    const msg = merror.getAttribute('data-mjx-error') || merror.textContent || '';
    throw new Error(`公式解析失败：${msg}`.trim());
  }
  const svg = node.querySelector('svg');
  if (!svg) throw new Error('公式渲染失败');

  const vb = (svg.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0) {
    throw new Error('公式尺寸无效');
  }

  const scale = fontPx / 1000;
  const width = vb[2] * scale;
  const height = vb[3] * scale;
  const ascent = -vb[1] * scale;
  const descent = (vb[1] + vb[3]) * scale;

  // 标准 TeX 风格：直接使用完整 MathJax SVG，不替换字形、不加手绘线条与扰动。
  if (texStyle) {
    svg.removeAttribute('style');
    svg.setAttribute('width', String(Math.max(1, Math.ceil(width * renderScale))));
    svg.setAttribute('height', String(Math.max(1, Math.ceil(height * renderScale))));
    svg.setAttribute('style', `color:${ink}`);
    const image = await loadSvgImage(svg);
    return {
      tex,
      display,
      width,
      height,
      ascent,
      descent,
      glyphs: [],
      bars: [],
      image,
      fontStack,
      fontPx,
      ink,
      strokeWidth: 0,
    };
  }

  const host = getMeasureHost();
  host.replaceChildren(svg);

  const glyphBoxes = [];
  const operatorBoxes = [];
  const drawnSymbolBoxes = [];
  const barBoxes = [];
  let hasLeftovers = false;

  try {
    const rootInv = svg.getScreenCTM().inverse();
    const main = svg.querySelector(':scope > g') || svg.querySelector('g');
    if (!main) throw new Error('公式结构异常');

    main.querySelectorAll('path[data-c]').forEach((el) => {
      const data = el.getAttribute('data-c');
      if (!data) return;
      const cp = parseInt(data, 16);
      if (!Number.isFinite(cp)) return;
      const raw = rawDisplayChar(cp);
      const sym = raw ? SYMBOL_ALIASES[raw] || raw : null;
      if (sym && DRAWN_SYMBOLS.has(sym)) {
        const box = transformBox(el, svg, rootInv);
        el.remove();
        if (box.w >= 0.5 && box.h >= 0.5) drawnSymbolBoxes.push({ ch: sym, ...box });
        return;
      }
      const ch = mapCodepoint(cp);
      if (ch === null) return;
      const box = transformBox(el, svg, rootInv);
      // 大号括号 / 大型运算符保留 TeX 路径，避免被 Excalifont 放大后线条变粗。
      if (box.h > LARGE_GLYPH_EM * 1000 || box.w > 3200) return;
      el.remove();
      if (!ch.trim() || box.w < 0.5 || box.h < 0.5) return;
      if (LINE_OPERATORS.has(ch)) {
        operatorBoxes.push({ ch, ...box });
        return;
      }
      glyphBoxes.push({ ch, ...box });
    });

    // \text{...}：拉丁走 Excalifont，中文回退 Xiaolai（与 Excalidraw 一致）
    main.querySelectorAll('text').forEach((el) => {
      const ch = el.textContent || '';
      const box = transformBox(el, svg, rootInv);
      el.remove();
      if (!ch.trim() || box.w < 0.5 || box.h < 0.5) return;
      glyphBoxes.push({ ch, ...box });
    });

    main.querySelectorAll('rect').forEach((el) => {
      const box = transformBox(el, svg, rootInv);
      el.remove();
      if (box.w < 0.1 || box.h < 0.1) return;
      barBoxes.push(box);
    });

    hasLeftovers = Boolean(
      main.querySelector('path, rect, line, polyline, polygon, circle, ellipse, text, use'),
    );

    if (roughness > 0 && hasLeftovers) {
      let defs = svg.querySelector('defs');
      if (!defs) {
        defs = document.createElementNS(SVG_NS, 'defs');
        svg.insertBefore(defs, svg.firstChild);
      }
      const filterId = 'ts-rough';
      const wobble = (36 * roughness).toFixed(2);
      const seedInt = Math.abs(Math.trunc(seed)) % 997;
      defs.insertAdjacentHTML(
        'beforeend',
        `<filter id="${filterId}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
          `<feTurbulence type="fractalNoise" baseFrequency="0.0032" numOctaves="2" seed="${seedInt}" result="ts-noise"/>` +
          `<feDisplacementMap in="SourceGraphic" in2="ts-noise" scale="${wobble}" xChannelSelector="R" yChannelSelector="G"/>` +
          `</filter>`,
      );
      main.setAttribute('stroke-width', String(Math.min(22, 11 * roughness)));
      main.setAttribute('stroke-linejoin', 'round');
      main.setAttribute('stroke-linecap', 'round');
      const wrapper = document.createElementNS(SVG_NS, 'g');
      main.replaceWith(wrapper);
      const filtered = document.createElementNS(SVG_NS, 'g');
      filtered.setAttribute('filter', `url(#${filterId})`);
      filtered.appendChild(main);
      wrapper.appendChild(filtered);
    }
  } finally {
    host.replaceChildren();
  }

  const mc = getMeasureCtx();
  mc.font = `100px ${fontStack}`;

  const glyphs = [];
  for (const box of glyphBoxes) {
    const m = mc.measureText(box.ch);
    const inkW = m.actualBoundingBoxLeft + m.actualBoundingBoxRight;
    const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    if (!(inkW > 0.01) || !(inkH > 0.01)) continue;

    // MeasureText 是 100px 字号下的像素值；换算成 MathJax 的 1000 units/em。
    const natW = inkW * 10;
    const natH = inkH * 10;
    const ratioX = box.w / natW;
    const ratioY = box.h / natH;

    let sx;
    let sy;
    let centerVertical = false;
    if (BRACKET_GLYPHS.has(box.ch)) {
      sy = Math.min(MAX_GLYPH_SCALE, ratioY);
      sx = Math.min(MAX_GLYPH_SCALE, ratioX * 1.2);
    } else if (CENTERED_FONT_OPERATORS.has(box.ch)) {
      const s = Math.min(MAX_GLYPH_SCALE, Math.max(ratioX, ratioY));
      sx = s;
      sy = s;
      centerVertical = true;
    } else {
      // 字母 / 数字：限制最大放大倍数，避免横纵各自拉伸导致笔画变粗。
      sy = Math.min(MAX_GLYPH_SCALE, ratioY);
      sx = Math.min(MAX_GLYPH_SCALE, ratioX * 1.12);
    }
    if (!(sx > 0.01) || !(sy > 0.01)) continue;

    const targetX = (box.x - vb[0]) * scale;
    const targetY = (box.y - vb[1]) * scale;
    const targetW = box.w * scale;
    const targetH = box.h * scale;
    const drawnW = natW * sx * scale;
    const drawnH = natH * sy * scale;
    const x = targetX + (targetW - drawnW) / 2;
    const y = centerVertical
      ? targetY + (targetH - drawnH) / 2
      : targetY + targetH - drawnH;

    glyphs.push({
      ch: box.ch,
      x,
      y,
      sx,
      sy,
      inkLeft: m.actualBoundingBoxLeft,
      inkAscent: m.actualBoundingBoxAscent,
      k: fontPx / 100,
    });
  }

  const baseStrokeWidth = Math.max(1.2, fontPx * 0.08 * (0.85 + 0.15 * roughness));
  const strokeForScale = (scaleFactor) => {
    const clamped = Math.max(0.55, Math.min(1.1, scaleFactor));
    return Math.max(1.15, baseStrokeWidth * clamped);
  };
  const bars = [];
  let opIndex = 0;
  const nextSeed = () => {
    const value = ((Math.abs(Math.trunc(seed)) + opIndex * 131 + 17) % 2147483646) + 1;
    opIndex += 1;
    return value;
  };
  const roughOpts = (sw) => ({
    roughness: Math.max(0.1, roughness * 0.95),
    bowing: 1.05,
    stroke: ink,
    strokeWidth: sw,
    seed: nextSeed(),
  });
  const pushSegment = (ax, ay, bx, by, sw) => {
    if (roughness > 0) {
      bars.push({
        kind: 'rough',
        drawable: generator.line(ax, ay, bx, by, roughOpts(sw)),
        strokeWidth: sw,
      });
    } else {
      bars.push({ kind: 'seg', x1: ax, y1: ay, x2: bx, y2: by, strokeWidth: sw });
    }
  };
  const pushPolyline = (points, sw) => {
    if (roughness > 0) {
      bars.push({
        kind: 'rough',
        drawable: generator.linearPath(points, roughOpts(sw)),
        strokeWidth: sw,
      });
    } else {
      for (let i = 0; i < points.length - 1; i += 1) {
        pushSegment(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], sw);
      }
    }
  };
  const pushCurve = (points, sw) => {
    if (roughness > 0) {
      bars.push({
        kind: 'rough',
        drawable: generator.curve(points, roughOpts(sw)),
        strokeWidth: sw,
      });
    } else {
      bars.push({ kind: 'curve', points, strokeWidth: sw });
    }
  };

  for (const box of operatorBoxes) {
    const x0 = (box.x - vb[0]) * scale;
    const x1 = (box.x + box.w - vb[0]) * scale;
    const y0 = (box.y - vb[1]) * scale;
    const y1 = (box.y + box.h - vb[1]) * scale;
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const h = y1 - y0;
    const nominal = OPERATOR_NOMINAL[box.ch] || [600, 600];
    const opScale =
      box.ch === '<' || box.ch === '>'
        ? box.h / nominal[1]
        : box.w / nominal[0];
    const sw = strokeForScale(opScale);
    if (box.ch === '−' || box.ch === '-') {
      pushSegment(x0, my, x1, my, sw);
    } else if (box.ch === '=') {
      pushSegment(x0, y0 + h * 0.19, x1, y0 + h * 0.19, sw);
      pushSegment(x0, y0 + h * 0.81, x1, y0 + h * 0.81, sw);
    } else if (box.ch === '+') {
      pushSegment(x0, my, x1, my, sw);
      pushSegment(mx, y0, mx, y1, sw);
    } else if (box.ch === '<' || box.ch === '>') {
      const topX = box.ch === '<' ? x1 : x0;
      const midX = box.ch === '<' ? x0 : x1;
      pushPolyline(
        [
          [topX, y0],
          [midX, my],
          [topX, y1],
        ],
        sw,
      );
    }
  }

  for (const box of drawnSymbolBoxes) {
    const x0 = (box.x - vb[0]) * scale;
    const x1 = (box.x + box.w - vb[0]) * scale;
    const y0 = (box.y - vb[1]) * scale;
    const y1 = (box.y + box.h - vb[1]) * scale;
    const w = x1 - x0;
    const h = y1 - y0;
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    const ch = box.ch;
    const nominal = SYMBOL_NOMINAL[ch] || [700, 500];
    const isArrow =
      ch === '→' ||
      ch === '←' ||
      ch === '↔' ||
      ch === '⇒' ||
      ch === '⇐' ||
      ch === '⇔' ||
      ch === '↦';
    const sw = strokeForScale(isArrow ? h / nominal[1] : w / nominal[0]);
    const wave = (yc, amp) => [
      [x0, yc],
      [x0 + w * 0.25, yc - amp],
      [mx, yc],
      [x0 + w * 0.75, yc + amp],
      [x1, yc],
    ];

    if (ch === '≤' || ch === '≥') {
      const topX = ch === '≤' ? x1 : x0;
      const midX = ch === '≤' ? x0 : x1;
      pushPolyline(
        [
          [topX, y0 + h * 0.02],
          [midX, y0 + h * 0.38],
          [topX, y0 + h * 0.74],
        ],
        sw,
      );
      pushSegment(x0, y0 + h * 0.91, x1, y0 + h * 0.91, sw);
    } else if (ch === '≠') {
      pushSegment(x0, y0 + h * 0.36, x1, y0 + h * 0.36, sw);
      pushSegment(x0, y0 + h * 0.64, x1, y0 + h * 0.64, sw);
      pushSegment(x0 + w * 0.16, y0 + h * 0.95, x1 - w * 0.14, y0 + h * 0.05, sw);
    } else if (ch === '≈') {
      pushCurve(wave(y0 + h * 0.32, h * 0.11), sw);
      pushCurve(wave(y0 + h * 0.68, h * 0.11), sw);
    } else if (ch === '≡') {
      pushSegment(x0, y0 + h * 0.22, x1, y0 + h * 0.22, sw);
      pushSegment(x0, y0 + h * 0.5, x1, y0 + h * 0.5, sw);
      pushSegment(x0, y0 + h * 0.78, x1, y0 + h * 0.78, sw);
    } else if (ch === '∼') {
      pushCurve(wave(my, h * 0.34), sw);
    } else if (isArrow) {
      const mapsto = ch === '↦';
      const double = ch === '⇒' || ch === '⇐' || ch === '⇔';
      const both = ch === '↔' || ch === '⇔';
      const toLeft = ch === '←' || ch === '⇐' || both;
      const toRight = ch === '→' || ch === '⇒' || both || mapsto;
      const headLen = Math.min(w * (both ? 0.26 : 0.32), h * 0.58);
      const headHalf = h * 0.44;
      if (mapsto) {
        const barX = x0 + w * 0.12;
        pushSegment(barX, y0 + h * 0.02, barX, y1 - h * 0.02, sw);
        pushSegment(barX, my, x1, my, sw);
      } else if (double) {
        const off = h * 0.11;
        pushSegment(x0, my - off, x1, my - off, sw);
        pushSegment(x0, my + off, x1, my + off, sw);
      } else {
        pushSegment(x0, my, x1, my, sw);
      }
      if (toRight) {
        pushPolyline(
          [
            [x1 - headLen, my - headHalf],
            [x1, my],
            [x1 - headLen, my + headHalf],
          ],
          sw,
        );
      }
      if (toLeft) {
        pushPolyline(
          [
            [x0 + headLen, my - headHalf],
            [x0, my],
            [x0 + headLen, my + headHalf],
          ],
          sw,
        );
      }
    }
  }

  barBoxes.forEach((box, i) => {
    const x = (box.x - vb[0]) * scale;
    const y = (box.y - vb[1]) * scale;
    const w = box.w * scale;
    const h = box.h * scale;
    // MathJax 的分数线 / 根号横线原始厚度为 60 units；按比例还原上下标里的细线。
    const barScale = Math.min(box.w, box.h) / 60;
    const sw = strokeForScale(barScale);
    if (roughness > 0) {
      const opts = {
        roughness: Math.max(0.1, roughness * 0.95),
        bowing: 1.05,
        stroke: ink,
        strokeWidth: sw,
        seed: ((Math.abs(Math.trunc(seed)) + i * 97) % 2147483646) + 1,
      };
      const drawable =
        h < w * 0.3
          ? generator.line(x, y + h / 2, x + w, y + h / 2, opts)
          : w < h * 0.3
            ? generator.line(x + w / 2, y, x + w / 2, y + h, opts)
            : generator.rectangle(x, y, w, h, opts);
      bars.push({ kind: 'rough', drawable, strokeWidth: sw });
    } else {
      bars.push({ kind: 'rect', x, y, w, h });
    }
  });

  let image = null;
  if (hasLeftovers) {
    svg.removeAttribute('style');
    svg.setAttribute('width', String(Math.max(1, Math.ceil(width * renderScale))));
    svg.setAttribute('height', String(Math.max(1, Math.ceil(height * renderScale))));
    svg.setAttribute('style', `color:${ink}`);
    image = await loadSvgImage(svg);
  }

  return {
    tex,
    display,
    width,
    height,
    ascent,
    descent,
    glyphs,
    bars,
    image,
    fontStack,
    fontPx,
    ink,
    strokeWidth: baseStrokeWidth,
  };
}

export function drawPreparedMath(ctx, prepared, x, yTop, fit = 1) {
  if (!prepared) return;
  ctx.save();
  ctx.translate(x, yTop);
  if (fit !== 1) ctx.scale(fit, fit);

  if (prepared.image) {
    ctx.drawImage(prepared.image, 0, 0, prepared.width, prepared.height);
  }

  for (const bar of prepared.bars) {
    if (bar.kind === 'rect') {
      ctx.fillStyle = prepared.ink;
      ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
    } else if (bar.kind === 'seg') {
      ctx.strokeStyle = prepared.ink;
      ctx.lineWidth = bar.strokeWidth || prepared.strokeWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(bar.x1, bar.y1);
      ctx.lineTo(bar.x2, bar.y2);
      ctx.stroke();
    } else if (bar.kind === 'curve') {
      const pts = bar.points;
      ctx.strokeStyle = prepared.ink;
      ctx.lineWidth = bar.strokeWidth || prepared.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i += 1) {
        const xc = (pts[i][0] + pts[i + 1][0]) / 2;
        const yc = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
    } else {
      drawRoughDrawable(ctx, bar.drawable, prepared.ink, bar.strokeWidth || prepared.strokeWidth);
    }
  }

  for (const g of prepared.glyphs) {
    drawGlyph(ctx, g, prepared.fontStack, prepared.ink);
  }

  ctx.restore();
}
