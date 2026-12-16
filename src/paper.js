export const PAPER_SIZES = {
  A4: { label: 'A4', mm: [210, 297] },
  A5: { label: 'A5', mm: [148, 210] },
  B5: { label: 'B5', mm: [182, 257] },
  Letter: { label: 'Letter', mm: [215.9, 279.4] },
  A3: { label: 'A3', mm: [297, 420] },
};

export const PAPER_STYLES = ['white', 'dots', 'grid', 'warm'];

function mmOf(paper) {
  const spec = PAPER_SIZES[paper && paper.size] || PAPER_SIZES.A4;
  return spec.mm;
}

export function paperMm(paper) {
  const [wMm, hMm] = mmOf(paper);
  return paper && paper.orientation === 'landscape' ? [hMm, wMm] : [wMm, hMm];
}

export function pageSize(paper) {
  const [wMm, hMm] = paperMm(paper);
  return {
    w: Math.round((wMm * 96) / 25.4),
    h: Math.round((hMm * 96) / 25.4),
  };
}

export function drawPaper(ctx, width, height, style) {
  const base = style === 'warm' ? '#fffcf3' : '#ffffff';
  ctx.save();
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  if (style === 'dots') {
    const step = 24;
    ctx.fillStyle = '#d8d6e2';
    for (let y = step; y < height; y += step) {
      for (let x = step; x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (style === 'grid') {
    const step = 28;
    ctx.strokeStyle = '#e9e7f1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = step; y < height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}
