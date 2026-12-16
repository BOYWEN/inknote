import { roughGenerator, drawRoughDrawable } from './sketch.js';

export const NUMBERLINE_HEIGHT = 72;

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

export function normalizeNumberLine(props) {
  const src = props || {};
  const min = Number.isFinite(src.min) ? src.min : -5;
  let max = Number.isFinite(src.max) ? src.max : 5;
  let step = Number.isFinite(src.step) ? src.step : 1;
  if (max <= min) max = min + 1;
  if (step <= 0) step = 1;
  if ((max - min) / step > 400) step = (max - min) / 400;
  const labelEvery = Number.isFinite(src.labelEvery)
    ? Math.max(1, Math.round(src.labelEvery))
    : 1;
  const decimals = Number.isFinite(src.decimals)
    ? clamp(Math.round(src.decimals), 0, 4)
    : 0;
  const arrows =
    src.arrows === 'both' || src.arrows === 'right' || src.arrows === 'none'
      ? src.arrows
      : 'both';
  return { min, max, step, labelEvery, decimals, arrows };
}

export function numberLineTicks(props) {
  const { min, max, step, labelEvery } = normalizeNumberLine(props);
  const ticks = [];
  const from = Math.ceil(min / step - 1e-9);
  const to = Math.floor(max / step + 1e-9);
  for (let k = from; k <= to; k += 1) {
    ticks.push({ v: k * step, k, major: k % labelEvery === 0 });
  }
  return ticks;
}

export function formatTick(v, decimals) {
  const s = v.toFixed(decimals);
  return /^-0(\.0+)?$/.test(s) ? s.slice(1) : s;
}

export function drawNumberLine(ctx, el, x, y, fontStack) {
  const props = normalizeNumberLine(el);
  const { min, max, step, decimals, arrows } = props;
  const axisY = y + 26;
  const ax0 = x + 18;
  const ax1 = x + el.w - 18;
  const span = max - min;
  const X = (v) => ax0 + ((v - min) / span) * (ax1 - ax0);
  const sw = Math.max(1.5, el.fontSize * 0.07);

  const leftEnd = ax0 - (arrows === 'both' ? 14 : 0);
  const rightEnd = ax1 + (arrows !== 'none' ? 14 : 0);

  const lines = [];
  lines.push([
    [leftEnd, axisY],
    [rightEnd, axisY],
  ]);

  const ticks = numberLineTicks(props);
  for (const t of ticks) {
    const tx = X(t.v);
    const len = t.major ? 9 : 6;
    lines.push([
      [tx, axisY - len],
      [tx, axisY + len],
    ]);
  }

  const wingLen = 10;
  const wingAngle = (25 * Math.PI) / 180;
  const pushArrow = (tipX, dir) => {
    // dir = 1 表示朝右，-1 表示朝左
    const base = dir > 0 ? Math.PI : 0;
    const a1 = base + wingAngle;
    const a2 = base - wingAngle;
    const p1 = [tipX + Math.cos(a1) * wingLen, axisY + Math.sin(a1) * wingLen];
    const p2 = [tipX + Math.cos(a2) * wingLen, axisY + Math.sin(a2) * wingLen];
    lines.push([
      [tipX, axisY],
      p1,
    ]);
    lines.push([
      [tipX, axisY],
      p2,
    ]);
  };
  if (arrows === 'both') pushArrow(leftEnd, -1);
  if (arrows !== 'none') pushArrow(rightEnd, 1);

  const flat = el.roughness === 0;
  if (flat) {
    ctx.save();
    ctx.strokeStyle = el.ink;
    ctx.lineWidth = sw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const line of lines) {
      ctx.moveTo(line[0][0], line[0][1]);
      for (let i = 1; i < line.length; i += 1) ctx.lineTo(line[i][0], line[i][1]);
    }
    ctx.stroke();
    ctx.restore();
  } else {
    const rough = Math.max(0.1, el.roughness * 0.95);
    lines.forEach((line, i) => {
      const options = {
        roughness: rough,
        bowing: 1.05,
        stroke: el.ink,
        strokeWidth: sw,
        seed: el.seed + i * 31,
        disableMultiStroke: true,
      };
      const drawable =
        line.length === 2
          ? roughGenerator.line(line[0][0], line[0][1], line[1][0], line[1][1], options)
          : roughGenerator.linearPath(line, options);
      drawRoughDrawable(ctx, drawable, el.ink, sw);
    });
  }

  ctx.save();
  ctx.font = `${el.fontSize}px ${fontStack}`;
  ctx.fillStyle = el.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const baseline = axisY + 12 + el.fontSize * 0.9;
  let lastRight = null;
  for (const t of ticks) {
    if (!t.major) continue;
    const label = formatTick(t.v, decimals);
    const tx = X(t.v);
    const half = ctx.measureText(label).width / 2;
    const left = tx - half;
    if (lastRight !== null && left < lastRight + 4) continue;
    ctx.fillText(label, tx, baseline);
    lastRight = tx + half;
  }
  ctx.restore();
}
