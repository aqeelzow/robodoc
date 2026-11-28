// Stylized hepatobiliary schematic for the AR panel. Pure 2D-canvas drawing,
// transparent background, normalized 0..1 coordinates scaled by w/h.

export const ANATOMY_IDS = [
  'liver', 'gallbladder', 'cystic_duct', 'common_hepatic_duct',
  'common_bile_duct', 'cystic_artery', 'hepatic_artery', 'duodenum',
];

// color = [r,g,b]; kind: 'area' (closed, filled) or 'tube' (open, thick stroke)
const SHAPES = {
  liver: {
    kind: 'area', closed: true, color: [150, 190, 210], label: 'Liver', fill: 0.1,
    pts: [[0.1, 0.17], [0.2, 0.08], [0.36, 0.05], [0.5, 0.06], [0.62, 0.11], [0.66, 0.2],
      [0.58, 0.27], [0.5, 0.3], [0.42, 0.26], [0.3, 0.29], [0.18, 0.28], [0.1, 0.23]],
  },
  gallbladder: {
    kind: 'area', closed: true, color: [60, 220, 170], label: 'Gallbladder', fill: 0.22,
    pts: [[0.43, 0.33], [0.46, 0.37], [0.44, 0.44], [0.4, 0.52], [0.34, 0.56], [0.29, 0.52],
      [0.3, 0.44], [0.37, 0.37]],
  },
  cystic_duct: {
    kind: 'tube', color: [190, 230, 80], label: 'Cystic duct', width: 0.014,
    pts: [[0.44, 0.345], [0.46, 0.39], [0.49, 0.43], [0.51, 0.45]],
  },
  common_hepatic_duct: {
    kind: 'tube', color: [190, 230, 80], label: 'Common hepatic duct', width: 0.016,
    pts: [[0.55, 0.26], [0.54, 0.33], [0.52, 0.4], [0.51, 0.45]],
  },
  common_bile_duct: {
    kind: 'tube', color: [190, 230, 80], label: 'Common bile duct', width: 0.018,
    pts: [[0.51, 0.45], [0.52, 0.55], [0.53, 0.66], [0.55, 0.78]],
  },
  hepatic_artery: {
    kind: 'tube', color: [255, 90, 90], label: 'Hepatic artery', width: 0.011,
    pts: [[0.66, 0.84], [0.64, 0.7], [0.62, 0.55], [0.61, 0.42], [0.59, 0.34], [0.55, 0.32],
      [0.5, 0.33]],
  },
  cystic_artery: {
    kind: 'tube', color: [255, 90, 90], label: 'Cystic artery', width: 0.009,
    pts: [[0.5, 0.33], [0.46, 0.4], [0.42, 0.44], [0.38, 0.45]],
  },
  duodenum: {
    kind: 'tube', color: [255, 170, 110], label: 'Duodenum', width: 0.05, fill: 0.16,
    pts: [[0.3, 0.84], [0.42, 0.88], [0.58, 0.87], [0.74, 0.82], [0.86, 0.74]],
  },
};

const CALOT = [[0.44, 0.34], [0.545, 0.275], [0.51, 0.445]];

// label text position (left/right column, y) and the point it points to
const LABELS = {
  liver: { side: 'L', y: 0.1, to: [0.15, 0.15] },
  cystic_duct: { side: 'L', y: 0.29, to: [0.455, 0.37] },
  cystic_artery: { side: 'L', y: 0.47, to: [0.41, 0.435] },
  gallbladder: { side: 'L', y: 0.65, to: [0.33, 0.52] },
  duodenum: { side: 'L', y: 0.92, to: [0.34, 0.855] },
  common_hepatic_duct: { side: 'R', y: 0.16, to: [0.55, 0.28] },
  hepatic_artery: { side: 'R', y: 0.42, to: [0.61, 0.45] },
  common_bile_duct: { side: 'R', y: 0.68, to: [0.535, 0.66] },
};

function trace(ctx, pts, closed, w, h) {
  const P = pts.map(([x, y]) => [x * w, y * h]);
  const n = P.length;
  ctx.beginPath();
  if (closed) {
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const s = mid(P[n - 1], P[0]);
    ctx.moveTo(s[0], s[1]);
    for (let i = 0; i < n; i++) {
      const m = mid(P[i], P[(i + 1) % n]);
      ctx.quadraticCurveTo(P[i][0], P[i][1], m[0], m[1]);
    }
    ctx.closePath();
  } else {
    ctx.moveTo(P[0][0], P[0][1]);
    for (let i = 1; i < n - 1; i++) {
      const m = [(P[i][0] + P[i + 1][0]) / 2, (P[i][1] + P[i + 1][1]) / 2];
      ctx.quadraticCurveTo(P[i][0], P[i][1], i === n - 2 ? P[n - 1][0] : m[0], i === n - 2 ? P[n - 1][1] : m[1]);
    }
    if (n === 2) ctx.lineTo(P[1][0], P[1][1]);
  }
}

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, Math.min(1, a)).toFixed(3)})`;

export function drawAnatomy(ctx, w, h, { highlight = [], t = 0 } = {}) {
  const hl = new Set(highlight);
  const any = hl.size > 0;
  const pulse = 0.7 + 0.3 * Math.sin(t * 4);
  const line = Math.max(1, h / 300);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Calot's triangle, only when its boundary ducts/vessel are highlighted
  if (hl.has('cystic_duct') || hl.has('cystic_artery')) {
    trace(ctx, CALOT, true, w, h);
    ctx.shadowBlur = 0;
    ctx.fillStyle = `rgba(255,220,120,${(0.14 + 0.08 * Math.sin(t * 4)).toFixed(3)})`;
    ctx.fill();
    ctx.setLineDash([line * 3, line * 3]);
    ctx.strokeStyle = 'rgba(255,225,140,0.55)';
    ctx.lineWidth = line;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // dim-first draw order so highlighted structures sit on top
  const order = [...ANATOMY_IDS].sort((a, b) => hl.has(a) - hl.has(b));
  for (const id of order) {
    const s = SHAPES[id];
    const on = hl.has(id);
    const k = on ? pulse : any ? 0.3 : 1;
    ctx.shadowColor = on ? rgba(s.color, 1) : 'rgba(0,0,0,0)';
    ctx.shadowBlur = on ? h * 0.025 : 0;
    if (s.kind === 'area') {
      trace(ctx, s.pts, true, w, h);
      ctx.fillStyle = rgba(s.color, (on ? s.fill * 2.6 : s.fill) * (any && !on ? 0.5 : 1));
      ctx.fill();
      ctx.strokeStyle = on ? rgba(s.color, k) : `rgba(190,240,255,${(0.7 * k).toFixed(3)})`;
      ctx.lineWidth = on ? line * 2.6 : line;
      ctx.stroke();
    } else {
      const tw = s.width * h;
      trace(ctx, s.pts, false, w, h);
      ctx.strokeStyle = rgba(s.color, (on ? 0.55 : s.fill || 0.28) * (on ? k : any ? 0.5 : 1));
      ctx.lineWidth = tw + (on ? line * 2 : 0);
      ctx.stroke();
      ctx.shadowBlur = on ? h * 0.025 : 0;
      ctx.strokeStyle = on ? rgba([255, 255, 255], k) : `rgba(200,245,255,${(0.65 * k).toFixed(3)})`;
      ctx.lineWidth = on ? line * 2 : line;
      trace(ctx, s.pts, false, w, h);
      ctx.stroke();
    }
  }

  // labels with leader lines
  ctx.shadowBlur = 0;
  const fs = Math.max(8, Math.round(h * 0.042));
  ctx.font = `${fs}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';
  const pad = w * 0.02;
  for (const id of ANATOMY_IDS) {
    const L = LABELS[id];
    const on = hl.has(id);
    const a = on ? 1 : any ? 0.35 : 0.8;
    const text = SHAPES[id].label;
    const tw = (ctx.measureText && ctx.measureText(text).width) || text.length * fs * 0.55;
    const ty = L.y * h;
    const left = L.side === 'L';
    const tx = left ? pad : w - pad;
    ctx.textAlign = left ? 'left' : 'right';
    ctx.fillStyle = on ? `rgba(255,255,255,${a})` : `rgba(170,225,240,${a})`;
    ctx.fillText(text, tx, ty);
    const x0 = left ? tx + tw + 4 : tx - tw - 4;
    ctx.strokeStyle = on ? 'rgba(255,255,255,0.85)' : `rgba(150,215,235,${(a * 0.6).toFixed(3)})`;
    ctx.lineWidth = line;
    ctx.beginPath();
    ctx.moveTo(x0, ty);
    ctx.lineTo(L.to[0] * w, L.to[1] * h);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.arc(L.to[0] * w, L.to[1] * h, line * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
