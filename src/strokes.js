import { roughGenerator, drawRoughDrawable } from './sketch.js';

function round1(v) {
  return Math.round(v * 10) / 10;
}

export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function finishStroke(tool, points, color, width) {
  if (!points || !points.length) return null;
  const free = tool === 'pen' || tool === 'highlighter';
  let pts;
  if (free) {
    pts = points.slice();
  } else {
    if (points.length < 2) return null;
    pts = [points[0], points[points.length - 1]];
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of pts) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  const w = maxX - minX;
  const h = maxY - minY;

  if (free) {
    let total = 0;
    for (let i = 1; i < pts.length; i += 1) {
      total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    if (total < 2) return null;
  } else if (tool === 'rect') {
    if (w < 4 || h < 4) return null;
  } else {
    const len = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    if (len < 2) return null;
  }

  return {
    x: minX,
    y: minY,
    w,
    h,
    points: pts.map(([px, py]) => [round1(px - minX), round1(py - minY)]),
  };
}

export function drawStroke(ctx, el, x, y) {
  const pts = el.points.map(([px, py]) => [x + px, y + py]);
  if (!pts.length) return;

  if (el.tool === 'pen' || el.tool === 'highlighter') {
    ctx.save();
    ctx.strokeStyle = el.color;
    ctx.lineWidth = el.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (el.tool === 'highlighter') {
      ctx.globalAlpha = 0.35;
      ctx.globalCompositeOperation = 'multiply';
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    if (pts.length === 1) {
      ctx.lineTo(pts[0][0] + 0.01, pts[0][1]);
    } else {
      for (let i = 1; i < pts.length - 1; i += 1) {
        const xc = (pts[i][0] + pts[i + 1][0]) / 2;
        const yc = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], xc, yc);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (pts.length < 2) return;
  const p0 = pts[0];
  const p1 = pts[pts.length - 1];
  const options = {
    roughness: 1,
    bowing: 0.8,
    stroke: el.color,
    strokeWidth: el.width,
    seed: el.seed,
    disableMultiStroke: true,
  };

  if (el.tool === 'rect') {
    const rx = Math.min(p0[0], p1[0]);
    const ry = Math.min(p0[1], p1[1]);
    const rw = Math.abs(p1[0] - p0[0]);
    const rh = Math.abs(p1[1] - p0[1]);
    const drawable = roughGenerator.rectangle(rx, ry, rw, rh, options);
    drawRoughDrawable(ctx, drawable, el.color, el.width);
    return;
  }

  const main = roughGenerator.line(p0[0], p0[1], p1[0], p1[1], options);
  drawRoughDrawable(ctx, main, el.color, el.width);

  if (el.tool === 'arrow') {
    const wingLen = Math.max(10, el.width * 4);
    const halfAngle = (25 * Math.PI) / 180;
    const back = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) + Math.PI;
    for (const [index, sign] of [
      [1, 1],
      [2, -1],
    ]) {
      const a = back + sign * halfAngle;
      const wx = p1[0] + Math.cos(a) * wingLen;
      const wy = p1[1] + Math.sin(a) * wingLen;
      const wing = roughGenerator.line(p1[0], p1[1], wx, wy, {
        ...options,
        seed: el.seed + index,
      });
      drawRoughDrawable(ctx, wing, el.color, el.width);
    }
  }
}

export function hitTestStroke(el, px, py, tol) {
  const pts = el.points;
  if (!pts || !pts.length) return false;
  const lx = px - el.x;
  const ly = py - el.y;

  if (el.tool === 'pen' || el.tool === 'highlighter') {
    const r = Math.max(el.width / 2, tol);
    if (pts.length === 1) return Math.hypot(lx - pts[0][0], ly - pts[0][1]) <= r;
    for (let i = 0; i < pts.length - 1; i += 1) {
      if (
        distToSegment(lx, ly, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= r
      ) {
        return true;
      }
    }
    return false;
  }

  if (el.tool === 'line' || el.tool === 'arrow') {
    const p0 = pts[0];
    const p1 = pts[pts.length - 1];
    if (pts.length === 1) return Math.hypot(lx - p0[0], ly - p0[1]) <= tol;
    return distToSegment(lx, ly, p0[0], p0[1], p1[0], p1[1]) <= tol;
  }

  if (el.tool === 'rect') {
    const w = el.w;
    const h = el.h;
    const d = Math.min(
      distToSegment(lx, ly, 0, 0, w, 0),
      distToSegment(lx, ly, w, 0, w, h),
      distToSegment(lx, ly, w, h, 0, h),
      distToSegment(lx, ly, 0, h, 0, 0),
    );
    return d <= tol;
  }

  return false;
}
