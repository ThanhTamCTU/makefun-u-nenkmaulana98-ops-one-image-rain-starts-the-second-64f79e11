import { deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Col = [number, number, number, number];
type Pt = [number, number];

const col = (r: number, g: number, b: number, a = 1): Col => [r, g, b, a];
const hex = (h: string, a = 1): Col => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
};
const mix = (c1: Col, c2: Col, t: number): Col => [
  c1[0] + (c2[0] - c1[0]) * t,
  c1[1] + (c2[1] - c1[1]) * t,
  c1[2] + (c2[2] - c1[2]) * t,
  c1[3] + (c2[3] - c1[3]) * t,
];

const SS = 2;
const DW = 1024;
const DH = 1024;
const W = DW * SS;
const H = DH * SS;
const buf = new Uint8ClampedArray(W * H * 4);

function put(bx: number, by: number, c: Col): void {
  if (bx < 0 || by < 0 || bx >= W || by >= H) return;
  const i = (by * W + bx) * 4;
  const a = c[3];
  if (a <= 0) return;
  if (a >= 1) {
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
    buf[i + 3] = 255;
    return;
  }
  const da = buf[i + 3] / 255;
  const oa = a + da * (1 - a);
  if (oa <= 0) return;
  buf[i] = (c[0] * a + buf[i] * da * (1 - a)) / oa;
  buf[i + 1] = (c[1] * a + buf[i + 1] * da * (1 - a)) / oa;
  buf[i + 2] = (c[2] * a + buf[i + 2] * da * (1 - a)) / oa;
  buf[i + 3] = oa * 255;
}

function fillCircle(cx: number, cy: number, r: number, c: Col): void {
  const x0 = Math.max(0, Math.floor((cx - r) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + r) * SS));
  const y0 = Math.max(0, Math.floor((cy - r) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + r) * SS));
  const r2 = r * r;
  for (let by = y0; by <= y1; by++) {
    const dy = (by + 0.5) / SS - cy;
    for (let bx = x0; bx <= x1; bx++) {
      const dx = (bx + 0.5) / SS - cx;
      if (dx * dx + dy * dy <= r2) put(bx, by, c);
    }
  }
}

function fillEllipse(cx: number, cy: number, rx: number, ry: number, c: Col): void {
  const x0 = Math.max(0, Math.floor((cx - rx) * SS));
  const x1 = Math.min(W - 1, Math.ceil((cx + rx) * SS));
  const y0 = Math.max(0, Math.floor((cy - ry) * SS));
  const y1 = Math.min(H - 1, Math.ceil((cy + ry) * SS));
  for (let by = y0; by <= y1; by++) {
    const dy = ((by + 0.5) / SS - cy) / ry;
    for (let bx = x0; bx <= x1; bx++) {
      const dx = ((bx + 0.5) / SS - cx) / rx;
      if (dx * dx + dy * dy <= 1) put(bx, by, c);
    }
  }
}

function fillPoly(pts: Pt[], c: Col): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const by0 = Math.max(0, Math.floor(minY * SS));
  const by1 = Math.min(H - 1, Math.ceil(maxY * SS));
  const n = pts.length;
  for (let by = by0; by <= by1; by++) {
    const yc = (by + 0.5) / SS;
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % n];
      if ((y0 > yc) !== (y1 > yc)) xs.push(x0 + ((yc - y0) * (x1 - x0)) / (y1 - y0));
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const bx0 = Math.max(0, Math.ceil(xs[k] * SS - 0.5));
      const bx1 = Math.min(W - 1, Math.floor(xs[k + 1] * SS - 0.5));
      for (let bx = bx0; bx <= bx1; bx++) put(bx, by, c);
    }
  }
}

function stampLine(x0: number, y0: number, x1: number, y1: number, r: number, c: Col): void {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(0.8, r * 0.45)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fillCircle(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r, c);
  }
}

function strokePts(pts: Pt[], r: number, c: Col): void {
  for (let i = 0; i + 1 < pts.length; i++) {
    stampLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], r, c);
  }
}

function shape(pts: Pt[], fillC: Col, outlineC: Col, r: number): void {
  strokePts(pts, r, outlineC);
  fillPoly(pts, fillC);
}

function limb(pts: Pt[], halfw: number, c: Col, outlineC: Col, r: number): void {
  strokePts(pts, halfw + r, outlineC);
  strokePts(pts, halfw, c);
}

function rectOutline(x: number, y: number, w: number, h: number, fillC: Col, outlineC: Col, r: number): void {
  fillCircle(x + r, y + r, r, outlineC);
  fillCircle(x + w - r, y + r, r, outlineC);
  fillCircle(x + r, y + h - r, r, outlineC);
  fillCircle(x + w - r, y + h - r, r, outlineC);
  stampLine(x + r, y, x + w - r, y, r, outlineC);
  stampLine(x + w, y + r, x + w, y + h - r, r, outlineC);
  stampLine(x + w - r, y + h, x + r, y + h, r, outlineC);
  stampLine(x, y + h - r, x, y + r, r, outlineC);
  fillPoly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], fillC);
}

function arcPts(cx: number, cy: number, r: number, a0deg: number, a1deg: number, steps = 24): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((a0deg + ((a1deg - a0deg) * i) / steps) * Math.PI) / 180;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

function qbez(p0: Pt, p1: Pt, p2: Pt, t: number): Pt {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
  ];
}

function qbezPts(p0: Pt, p1: Pt, p2: Pt, n = 8): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i <= n; i++) pts.push(qbez(p0, p1, p2, i / n));
  return pts;
}

function ellipsePts(cx: number, cy: number, rx: number, ry: number, n = 48): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i * 360 * Math.PI) / (180 * n);
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

function splashStar(x: number, y: number, s: number, c: Col): void {
  fillPoly(
    [
      [x, y - s],
      [x + s * 0.32, y - s * 0.32],
      [x + s, y],
      [x + s * 0.32, y + s * 0.32],
      [x, y + s],
      [x - s * 0.32, y + s * 0.32],
      [x - s, y],
      [x - s * 0.32, y - s * 0.32],
    ],
    c,
  );
}

function teardrop(x: number, y: number, r: number, c: Col, glint: Col | null): void {
  fillPoly(
    [
      [x - r * 0.72, y - r * 0.1],
      [x, y - r * 2.5],
      [x + r * 0.72, y - r * 0.1],
    ],
    c,
  );
  fillCircle(x, y, r, c);
  if (glint) fillCircle(x - r * 0.32, y - r * 0.3, r * 0.3, glint);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OUTLINE = hex('#30243c');
const DARK = hex('#2c3550');

function drawSky(): void {
  const top = hex('#74bfee');
  const bottom = hex('#eaf7ff');
  for (let by = 0; by < H; by++) {
    const t = by / (H - 1);
    const c = mix(top, bottom, Math.min(1, t * 1.25));
    const r = c[0];
    const g = c[1];
    const b = c[2];
    const row = by * W * 4;
    for (let bx = 0; bx < W; bx++) {
      const i = row + bx * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = 255;
    }
  }
}

function drawSun(): void {
  const cx = 112;
  const cy = 128;
  for (let i = 0; i < 10; i++) {
    const a = ((i * 36 + 18) * Math.PI) / 180;
    const tip: Pt = [cx + Math.cos(a) * 104, cy + Math.sin(a) * 104];
    const b1: Pt = [cx + Math.cos(a - 0.16) * 68, cy + Math.sin(a - 0.16) * 68];
    const b2: Pt = [cx + Math.cos(a + 0.16) * 68, cy + Math.sin(a + 0.16) * 68];
    fillPoly([tip, b1, b2], hex('#ffca3a'));
  }
  fillCircle(cx, cy, 65, OUTLINE);
  fillCircle(cx, cy, 60, hex('#ffd23f'));
  strokePts(arcPts(cx - 18, cy - 8, 8, 205, 335), 3, hex('#8a5a00'));
  strokePts(arcPts(cx + 20, cy - 8, 8, 205, 335), 3, hex('#8a5a00'));
  strokePts(arcPts(cx, cy + 8, 19, 30, 150), 3.5, hex('#8a5a00'));
}

function grassTop(x: number): number {
  return 800 + 6 * Math.sin(x * 0.018 + 1.2) + 4 * Math.sin(x * 0.05 + 0.4);
}

function drawGrass(): void {
  const top = hex('#7cc95e');
  const bottom = hex('#49a53c');
  for (let bx = 0; bx < W; bx++) {
    const x = (bx + 0.5) / SS;
    const gy = grassTop(x) * SS;
    for (let by = Math.max(0, Math.floor(gy)); by < H; by++) {
      const t = Math.min(1, (by / SS - grassTop(x)) / 220);
      const c = mix(top, bottom, t);
      const i = (by * W + bx) * 4;
      buf[i] = c[0];
      buf[i + 1] = c[1];
      buf[i + 2] = c[2];
      buf[i + 3] = 255;
    }
  }
  const tuftXs = [40, 180, 320, 470, 610, 760, 880, 990, 260, 540, 930, 60];
  for (const x of tuftXs) {
    const y = grassTop(x) + 10;
    strokePts([[x - 5, y], [x - 2, y - 13]], 2.5, hex('#35822c'));
    strokePts([[x + 4, y], [x + 2, y - 12]], 2.5, hex('#35822c'));
  }
  const flowers: Pt[] = [[40, 880], [300, 940], [985, 895]];
  for (const [fx, fy] of flowers) {
    stampLine(fx, fy, fx, fy + 16, 2, hex('#35822c'));
    for (let i = 0; i < 5; i++) {
      const a = (i * 72 * Math.PI) / 180;
      fillCircle(fx + Math.cos(a) * 5, fy + Math.sin(a) * 5, 3.6, hex('#ffffff'));
    }
    fillCircle(fx, fy, 3.2, hex('#ffd23f'));
  }
}

function drawStormShade(): void {
  fillEllipse(640, 330, 310, 200, hex('#46608c', 0.1));
  fillEllipse(640, 560, 260, 200, hex('#46608c', 0.07));
}

function drawCloud(): void {
  const body: [number, number, number][] = [
    [415, 160, 55],
    [500, 118, 70],
    [605, 95, 82],
    [715, 108, 75],
    [805, 145, 60],
    [860, 180, 42],
    [460, 190, 48],
    [560, 196, 52],
    [665, 200, 55],
    [765, 190, 50],
    [835, 212, 36],
  ];
  const base = hex('#5f6f8d');
  for (const [x, y, r] of body) fillCircle(x, y, r + 6, DARK);
  for (const [x, y, r] of body) fillCircle(x, y, r, base);
  const shade: [number, number, number][] = [
    [480, 200, 28],
    [600, 208, 30],
    [720, 208, 28],
    [820, 196, 24],
  ];
  for (const [x, y, r] of shade) fillCircle(x, y, r, hex('#4c5a76'));
  const lite: [number, number, number][] = [
    [470, 130, 24],
    [560, 92, 28],
    [660, 70, 32],
    [760, 88, 24],
  ];
  for (const [x, y, r] of lite) fillCircle(x, y, r, hex('#7787a3'));
  fillEllipse(585, 148, 13, 16, DARK);
  fillEllipse(585, 140, 14, 10, base);
  fillEllipse(675, 140, 13, 16, DARK);
  fillEllipse(675, 132, 14, 10, base);
  strokePts(qbezPts([600, 192], [634, 206], [668, 184]), 4.5, DARK);
}

function drawPole(x: number): void {
  rectOutline(x - 8, 252, 16, 576, hex('#a9743f'), OUTLINE, 5);
  fillCircle(x, 420, 3.5, hex('#8a5a2b'));
  fillCircle(x, 560, 3, hex('#8a5a2b'));
}

const LINE_P0: Pt = [70, 268];
const LINE_P1: Pt = [510, 420];
const LINE_P2: Pt = [950, 268];

function lineY(x: number): number {
  const t = (x - 70) / 880;
  return 268 + 304 * t * (1 - t);
}

function drawLine(): void {
  const pts: Pt[] = [];
  for (let i = 0; i <= 250; i++) pts.push(qbez(LINE_P0, LINE_P1, LINE_P2, i / 250));
  strokePts(pts, 3.2, hex('#4a3527'));
}

function pin(x: number): void {
  const y = lineY(x);
  rectOutline(x - 5, y - 13, 10, 26, hex('#d9a05b'), OUTLINE, 3);
  fillCircle(x, y - 3, 2, hex('#8a5a2b'));
}

function drawSheet(): void {
  const pts: Pt[] = [
    [255, 318],
    [425, 341],
    [437, 600],
    [405, 617],
    [365, 601],
    [322, 618],
    [283, 603],
    [243, 612],
  ];
  shape(pts, hex('#fbfdfe'), OUTLINE, 5);
  strokePts([[298, 336], [290, 600]], 3, hex('#dbe6ee'));
  strokePts([[342, 342], [338, 606]], 3, hex('#dbe6ee'));
  strokePts([[386, 348], [390, 604]], 3, hex('#dbe6ee'));
  fillEllipse(398, 398, 40, 28, hex('#9cc0dd', 0.5));
  fillEllipse(352, 448, 28, 20, hex('#9cc0dd', 0.45));
  fillEllipse(416, 462, 16, 12, hex('#9cc0dd', 0.4));
}

function drawSocks(): void {
  const sock = (cx: number): void => {
    rectOutline(cx - 10, 344, 20, 72, hex('#ff8fb3'), OUTLINE, 4);
    shape(
      [
        [cx - 12, 408],
        [cx + 10, 408],
        [cx + 10, 436],
        [cx - 20, 441],
        [cx - 24, 424],
      ],
      hex('#ff8fb3'),
      OUTLINE,
      4,
    );
    stampLine(cx - 9, 356, cx + 8, 356, 2.5, hex('#f06d99'));
  };
  sock(451);
  sock(493);
}

function drawTshirt(): void {
  const pts: Pt[] = [
    [575, 342],
    [536, 356],
    [528, 396],
    [564, 408],
    [558, 528],
    [690, 518],
    [684, 408],
    [722, 396],
    [714, 356],
    [700, 330],
  ];
  shape(pts, hex('#f05252'), OUTLINE, 5);
  strokePts(qbezPts([615, 338], [637, 352], [659, 336]), 3, hex('#cf3a3a'));
  strokePts([[600, 356], [596, 512]], 3, hex('#d64040'));
  strokePts([[642, 352], [646, 510]], 3, hex('#d64040'));
}

function drawJeans(): void {
  const pts: Pt[] = [
    [745, 322],
    [845, 300],
    [850, 350],
    [828, 506],
    [798, 510],
    [790, 414],
    [782, 414],
    [774, 510],
    [744, 506],
    [740, 350],
  ];
  shape(pts, hex('#4169d6'), OUTLINE, 5);
  strokePts([[743, 338], [847, 316]], 3, hex('#2f52b0'));
  strokePts([[760, 344], [756, 498]], 2.5, hex('#2f52b0'));
  strokePts([[826, 330], [812, 498]], 2.5, hex('#2f52b0'));
}

function drawDress(): void {
  const pts: Pt[] = [
    [875, 292],
    [940, 271],
    [962, 452],
    [940, 468],
    [918, 454],
    [896, 470],
    [874, 456],
    [852, 448],
  ];
  shape(pts, hex('#ffc93c'), OUTLINE, 5);
  strokePts([[866, 360], [950, 344]], 3, hex('#e8ab1f'));
  strokePts([[890, 372], [880, 450]], 2.5, hex('#e8ab1f'));
  strokePts([[922, 364], [930, 448]], 2.5, hex('#e8ab1f'));
}

function drawPuddle(): void {
  fillEllipse(705, 876, 98, 19, hex('#8ecdf2', 0.95));
  strokePts(ellipsePts(705, 876, 98, 19), 2.5, hex('#63aede'));
  splashStar(668, 872, 7, hex('#eaf7ff'));
  splashStar(742, 880, 6, hex('#eaf7ff'));
}

function drawGroundSplashes(): void {
  const spots: [number, number, number][] = [
    [480, 804, 7],
    [560, 808, 8],
    [660, 812, 9],
    [770, 810, 8],
    [860, 816, 7],
  ];
  for (const [x, y, s] of spots) splashStar(x, y, s, hex('#eaf7ff'));
  teardrop(560, 786, 4, hex('#5db4ec'), null);
  teardrop(660, 790, 3.5, hex('#5db4ec'), null);
  teardrop(770, 788, 4, hex('#5db4ec'), null);
}

function drawRain(): void {
  const rng = mulberry32(20261221);
  const impacts: Pt[] = [
    [400, 337],
    [500, 344],
    [620, 337],
    [790, 312],
    [905, 282],
  ];
  const drops: [number, number, number][] = [];
  for (let i = 0; i < 60 && drops.length < 20; i++) {
    const x = 385 + rng() * 500;
    const y = 250 + rng() * 520;
    if (y > 770) continue;
    let bad = false;
    for (const [ix, iy] of impacts) {
      if (Math.hypot(x - ix, y - iy) < 40) bad = true;
    }
    if (bad) continue;
    drops.push([x, y, 10 + rng() * 9]);
  }
  const fixed: [number, number, number][] = [
    [430, 258, 12],
    [525, 264, 10],
    [612, 254, 13],
    [702, 266, 11],
    [792, 256, 12],
    [868, 264, 10],
  ];
  for (const [x, y, r] of [...fixed, ...drops]) {
    teardrop(x, y, r, hex('#2e9be6'), hex('#bfe4fb', 0.9));
  }
  for (const [x, y] of impacts) splashStar(x, y, 11, hex('#eaf7ff'));
}

function drawOwner(): void {
  fillEllipse(185, 972, 135, 18, hex('#174a17', 0.28));

  limb([[170, 845], [163, 950]], 12, hex('#3b4a7a'), OUTLINE, 4);
  limb([[240, 845], [247, 950]], 12, hex('#3b4a7a'), OUTLINE, 4);
  shape(
    [
      [122, 952],
      [168, 952],
      [168, 972],
      [118, 972],
      [116, 960],
    ],
    hex('#7a4a26'),
    OUTLINE,
    4,
  );
  shape(
    [
      [242, 952],
      [288, 952],
      [292, 962],
      [290, 972],
      [242, 972],
    ],
    hex('#7a4a26'),
    OUTLINE,
    4,
  );

  rectOutline(186, 676, 38, 44, hex('#f2c39b'), OUTLINE, 4);

  const torso: Pt[] = [
    [142, 712],
    [268, 712],
    [280, 850],
    [130, 850],
  ];
  shape(torso, hex('#17b0c4'), OUTLINE, 5);
  strokePts(qbezPts([190, 714], [205, 728], [220, 714], 4), 3, hex('#0f8fa0'));

  limb([[148, 726], [112, 788], [116, 830]], 10, hex('#17b0c4'), OUTLINE, 4);
  limb([[262, 726], [306, 674], [272, 630]], 10, hex('#17b0c4'), OUTLINE, 4);

  fillCircle(205, 595, 91, OUTLINE);
  fillCircle(205, 595, 86, hex('#f2c39b'));

  const hair: Pt[] = [...arcPts(205, 595, 90, 185, 355, 20), [288, 560], [262, 572], [232, 558], [205, 570], [176, 558], [146, 572], [122, 560]];
  fillPoly(hair, hex('#4c3222'));

  fillEllipse(172, 612, 27, 30, OUTLINE);
  fillEllipse(172, 612, 24, 27, hex('#ffffff'));
  fillCircle(177, 601, 10, hex('#241a30'));
  fillEllipse(240, 612, 27, 30, OUTLINE);
  fillEllipse(240, 612, 24, 27, hex('#ffffff'));
  fillCircle(245, 601, 10, hex('#241a30'));

  strokePts([[146, 586], [190, 576]], 5, hex('#3a2a1e'));
  strokePts([[264, 586], [220, 576]], 5, hex('#3a2a1e'));

  fillEllipse(205, 662, 27, 25, OUTLINE);
  fillEllipse(205, 662, 24, 22, hex('#5c2430'));
  fillEllipse(205, 672, 14, 8, hex('#ef7d92'));

  strokePts([[300, 516], [320, 496]], 3.5, OUTLINE);
  strokePts([[314, 552], [338, 544]], 3.5, OUTLINE);
  strokePts([[296, 486], [306, 462]], 3.5, OUTLINE);

  teardrop(108, 540, 9, hex('#7cc7f2'), hex('#d9f0fd', 0.9));
  teardrop(86, 578, 7, hex('#7cc7f2'), hex('#d9f0fd', 0.9));

  const basket: Pt[] = [
    [54, 840],
    [144, 824],
    [134, 902],
    [64, 910],
  ];
  shape(basket, hex('#c98d4e'), OUTLINE, 5);
  fillEllipse(99, 833, 45, 11, hex('#6e4520'));
  strokePts([[60, 860], [138, 846]], 2.5, hex('#a5703a'));
  strokePts([[62, 880], [136, 866]], 2.5, hex('#a5703a'));
  strokePts([[64, 898], [134, 886]], 2.5, hex('#a5703a'));
  strokePts([[52, 842], [146, 824]], 5, hex('#8a5a2b'));
  strokePts(qbezPts([58, 838], [100, 778], [140, 822]), 4, hex('#8a5a2b'));

  fillCircle(117, 838, 14, OUTLINE);
  fillCircle(117, 838, 11, hex('#f2c39b'));
  fillCircle(270, 628, 14, OUTLINE);
  fillCircle(270, 628, 11, hex('#f2c39b'));
}

function drawForeground(): void {
  const tufts: [number, number][] = [
    [130, 972],
    [285, 975],
    [60, 958],
    [330, 966],
  ];
  for (const [x, y] of tufts) {
    strokePts([[x - 6, y], [x - 3, y - 14]], 3, hex('#2f7d2a'));
    strokePts([[x + 5, y], [x + 2, y - 13]], 3, hex('#2f7d2a'));
  }
}

function render(): Uint8ClampedArray {
  drawSky();
  drawSun();
  drawGrass();
  drawStormShade();
  drawCloud();
  drawPole(70);
  drawPole(950);
  drawLine();
  drawSheet();
  drawSocks();
  drawTshirt();
  drawJeans();
  drawDress();
  pin(255);
  pin(425);
  pin(451);
  pin(493);
  pin(575);
  pin(700);
  pin(745);
  pin(845);
  pin(875);
  pin(940);
  drawPuddle();
  drawGroundSplashes();
  drawRain();
  drawOwner();
  drawForeground();

  const out = new Uint8ClampedArray(DW * DH * 4);
  for (let y = 0; y < DH; y++) {
    for (let x = 0; x < DW; x++) {
      const i0 = ((y * 2) * W + x * 2) * 4;
      const i1 = i0 + 4;
      const i2 = ((y * 2 + 1) * W + x * 2) * 4;
      const i3 = i2 + 4;
      const o = (y * DW + x) * 4;
      out[o] = (buf[i0] + buf[i1] + buf[i2] + buf[i3]) >> 2;
      out[o + 1] = (buf[i0 + 1] + buf[i1 + 1] + buf[i2 + 1] + buf[i3 + 1]) >> 2;
      out[o + 2] = (buf[i0 + 2] + buf[i1 + 2] + buf[i2 + 2] + buf[i3 + 2]) >> 2;
      out[o + 3] = 255;
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function encodePng(pixels: Uint8ClampedArray): Uint8Array {
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, DW);
  iv.setUint32(4, DH);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = new Uint8Array(DH * (1 + DW * 4));
  for (let y = 0; y < DH; y++) {
    const ro = y * (1 + DW * 4);
    raw[ro] = 0;
    raw.set(pixels.subarray(y * DW * 4, (y + 1) * DW * 4), ro + 1);
  }
  const idat = deflateSync(raw, { level: 9 });
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, p) => s + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

const png = encodePng(render());

const candidates: string[] = [];
const envOut = process.env.MAKEFUN_OUTPUT_DIR;
if (envOut && envOut.trim() !== '') candidates.push(envOut);
candidates.push('/output');
for (const base of [process.cwd(), '/work']) {
  const dir = join(base, '.worker-contract-output');
  if (existsSync(dir)) candidates.push(dir);
}

const seen = new Set<string>();
let wrote = 0;
for (const dir of candidates) {
  const key = dir.replace(/\/+$/, '') || '/';
  if (seen.has(key)) continue;
  seen.add(key);
  try {
    mkdirSync(dir, { recursive: true });
    const outPath = join(dir, 'entry.png');
    writeFileSync(outPath, png);
    wrote++;
    console.log(`wrote ${outPath} (${png.length} bytes)`);
  } catch (err) {
    console.error(`could not write ${dir}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
if (wrote === 0) {
  console.error('no writable output directory found');
  process.exit(1);
}