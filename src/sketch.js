import rough from 'roughjs/bundled/rough.esm.js';

export const roughGenerator = rough.generator();

export function drawRoughDrawable(ctx, drawable, ink, defaultWidth) {
  for (const set of drawable.sets) {
    if (set.type !== 'path' && set.type !== 'fillPath' && set.type !== 'fillSketch') continue;
    ctx.beginPath();
    for (const op of set.ops) {
      const d = op.data;
      if (op.op === 'move') ctx.moveTo(d[0], d[1]);
      else if (op.op === 'bcurveTo') {
        ctx.bezierCurveTo(d[0], d[1], d[2], d[3], d[4], d[5]);
      } else if (op.op === 'lineTo') ctx.lineTo(d[0], d[1]);
    }
    if (set.type === 'path') {
      ctx.strokeStyle = ink;
      ctx.lineWidth = set.strokeWidth || defaultWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else {
      ctx.fillStyle = ink;
      ctx.fill();
    }
  }
}
