import type { Scene } from 'phaser';
import { SCENE_HEIGHT, SCENE_WIDTH } from './layout';

export const TEXTURE_KEYS = {
  backdrop: 'rb-backdrop',
  vignette: 'rb-vignette',
} as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function sagRope(
  ctx: CanvasRenderingContext2D,
  x1: number,
  x2: number,
  y: number,
  sag: number,
  color: string,
  width: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y);
  ctx.quadraticCurveTo((x1 + x2) / 2, y + sag * 2, x2, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function drawCrowd(ctx: CanvasRenderingContext2D, w: number): void {
  const rand = mulberry32(20261216);

  const hazeTop = ctx.createLinearGradient(0, 300, 0, 372);
  hazeTop.addColorStop(0, 'rgba(6, 7, 9, 0)');
  hazeTop.addColorStop(0.55, 'rgba(6, 7, 9, 0.5)');
  hazeTop.addColorStop(1, 'rgba(6, 7, 9, 0.1)');
  ctx.fillStyle = hazeTop;
  ctx.fillRect(0, 300, w, 74);

  const rows = 5;
  for (let r = 0; r < rows; r += 1) {
    const yBase = 352 + r * 25;
    const scale = 0.78 + r * 0.09;
    for (let i = 0; i < 46; i += 1) {
      const x = (i / 46) * (w + 90) - 45 + (rand() - 0.5) * 28;
      const hgt = (26 + rand() * 18) * scale;
      const rad = (15 + rand() * 8) * scale;
      const yy = yBase + (rand() - 0.5) * 10;
      const tone = 19 + Math.floor(rand() * 10) - r;
      ctx.fillStyle = `rgba(${tone}, ${tone + 1}, ${tone + 3}, ${0.82 + rand() * 0.14})`;
      ctx.beginPath();
      ctx.ellipse(x, yy + hgt * 0.55, rad * 1.95, hgt * 0.72, 0, Math.PI, 0);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, yy - hgt * 0.05, rad, 0, Math.PI * 2);
      ctx.fill();

      if (rand() < 0.2) {
        ctx.strokeStyle = `rgba(244, 242, 237, ${0.05 + rand() * 0.07})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, yy - hgt * 0.05, rad, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    }

    for (let i = 0; i < 16; i += 1) {
      const x = rand() * w;
      const y = yBase - 16 + (rand() - 0.5) * 54;
      const rr = 2 + rand() * 6.5;
      const roll = rand();
      const rgb = roll < 0.38 ? '242, 179, 61' : roll < 0.62 ? '255, 110, 98' : '244, 238, 226';
      ctx.fillStyle = `rgba(${rgb}, ${0.05 + rand() * 0.17})`;
      ctx.beginPath();
      ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const hazeBottom = ctx.createLinearGradient(0, 384, 0, 478);
  hazeBottom.addColorStop(0, 'rgba(6, 7, 9, 0)');
  hazeBottom.addColorStop(1, 'rgba(6, 7, 9, 0.88)');
  ctx.fillStyle = hazeBottom;
  ctx.fillRect(0, 384, w, 96);
}

function drawBackArena(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#15171b');
  base.addColorStop(0.55, '#0b0c0e');
  base.addColorStop(1, '#050506');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);

  let glow = ctx.createRadialGradient(860, 50, 10, 860, 50, 580);
  glow.addColorStop(0, 'rgba(227, 38, 47, 0.34)');
  glow.addColorStop(0.5, 'rgba(227, 38, 47, 0.1)');
  glow.addColorStop(1, 'rgba(227, 38, 47, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  glow = ctx.createRadialGradient(150, 300, 10, 150, 300, 430);
  glow.addColorStop(0, 'rgba(217, 164, 65, 0.16)');
  glow.addColorStop(1, 'rgba(217, 164, 65, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // 顶棚灯束
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const beam = (xTop: number, x1: number, x2: number, yBottom: number, alpha: number): void => {
    const grd = ctx.createLinearGradient(0, -30, 0, yBottom);
    grd.addColorStop(0, `rgba(244, 242, 237, ${alpha})`);
    grd.addColorStop(1, 'rgba(244, 242, 237, 0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.moveTo(xTop, -30);
    ctx.lineTo(x1, yBottom);
    ctx.lineTo(x2, yBottom);
    ctx.closePath();
    ctx.fill();
  };
  beam(640, 300, 980, 560, 0.09);
  beam(300, 40, 560, 520, 0.045);
  beam(990, 760, 1260, 520, 0.05);
  ctx.restore();

  // 场馆背景大字
  ctx.save();
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(244, 242, 237, 0.05)';
  ctx.font = '400 168px Anton, Impact, "Arial Black", sans-serif';
  ctx.fillText('REAL BOXING', w / 2, 262);
  ctx.font = '600 26px "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillStyle = 'rgba(217, 164, 65, 0.24)';
  ctx.fillText('F I G H T   N I G H T   ·   M A I N   E V E N T', w / 2, 302);
  ctx.restore();

  drawCrowd(ctx, w);
}

function drawRing(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const leftPost = 178;
  const rightPost = 1102;
  const postTop = 296;
  const ringBackY = 472;
  const matBackLeft = 196;
  const matBackRight = 1084;

  const drawPost = (x: number, pad: string, padHi: string): void => {
    const pg = ctx.createLinearGradient(x - 14, 0, x + 14, 0);
    pg.addColorStop(0, '#0c0d10');
    pg.addColorStop(0.45, '#40454d');
    pg.addColorStop(1, '#08090b');
    ctx.fillStyle = pg;
    ctx.fillRect(x - 12, postTop, 24, ringBackY - postTop + 14);

    ctx.fillStyle = pad;
    roundRectPath(ctx, x - 17, postTop + 40, 34, 116, 10);
    ctx.fill();
    ctx.fillStyle = padHi;
    roundRectPath(ctx, x - 17, postTop + 40, 12, 116, 8);
    ctx.fill();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(x + 8, postTop + 42, 8, 112);

    ctx.fillStyle = '#555a63';
    ctx.beginPath();
    ctx.arc(x, postTop, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(244, 242, 237, 0.28)';
    ctx.beginPath();
    ctx.arc(x - 4, postTop - 3, 5, 0, Math.PI * 2);
    ctx.fill();
  };

  // 后侧围绳（先画绳子，再画角柱压住绳端）
  const ropes: Array<{ y: number; color: string; hi: string; width: number }> = [
    { y: 388, color: 'rgba(227, 38, 47, 0.92)', hi: 'rgba(255, 140, 128, 0.5)', width: 7 },
    { y: 414, color: 'rgba(214, 206, 192, 0.6)', hi: 'rgba(255, 255, 255, 0.35)', width: 6 },
    { y: 440, color: 'rgba(214, 50, 45, 0.86)', hi: 'rgba(255, 140, 130, 0.4)', width: 7 },
  ];
  for (const rope of ropes) {
    sagRope(ctx, leftPost, rightPost, rope.y + 5, 7, 'rgba(0, 0, 0, 0.5)', rope.width + 4);
    sagRope(ctx, leftPost, rightPost, rope.y, 7, rope.color, rope.width);
    sagRope(ctx, leftPost, rightPost, rope.y - rope.width * 0.26, 6.4, rope.hi, 1.8);
  }

  // 绳扣
  for (const y of [388, 414, 440]) {
    ctx.fillStyle = '#6b717c';
    roundRectPath(ctx, leftPost + 12, y - 8, 16, 16, 4);
    ctx.fill();
    roundRectPath(ctx, rightPost - 28, y - 8, 16, 16, 4);
    ctx.fill();
  }

  drawPost(leftPost, '#c92a25', 'rgba(255, 144, 132, 0.55)');
  drawPost(rightPost, '#d99a2b', 'rgba(255, 228, 164, 0.55)');

  // 拳台地台（透视梯形）
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(matBackLeft, ringBackY);
  ctx.lineTo(matBackRight, ringBackY);
  ctx.lineTo(w + 70, h + 20);
  ctx.lineTo(-70, h + 20);
  ctx.closePath();
  ctx.clip();

  const mat = ctx.createLinearGradient(0, ringBackY, 0, h);
  mat.addColorStop(0, '#23262c');
  mat.addColorStop(0.45, '#15171b');
  mat.addColorStop(1, '#0a0b0d');
  ctx.fillStyle = mat;
  ctx.fillRect(0, ringBackY - 8, w, h);

  // 中央聚光池
  ctx.save();
  ctx.translate(w / 2, 588);
  ctx.scale(1, 0.34);
  const pool = ctx.createRadialGradient(0, 0, 20, 0, 0, 540);
  pool.addColorStop(0, 'rgba(244, 242, 237, 0.17)');
  pool.addColorStop(0.5, 'rgba(244, 242, 237, 0.06)');
  pool.addColorStop(1, 'rgba(244, 242, 237, 0)');
  ctx.fillStyle = pool;
  ctx.beginPath();
  ctx.arc(0, 0, 540, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const redTint = ctx.createRadialGradient(250, 640, 10, 250, 640, 370);
  redTint.addColorStop(0, 'rgba(227, 38, 47, 0.12)');
  redTint.addColorStop(1, 'rgba(227, 38, 47, 0)');
  ctx.fillStyle = redTint;
  ctx.fillRect(0, ringBackY, 640, h);

  const amberTint = ctx.createRadialGradient(1030, 640, 10, 1030, 640, 370);
  amberTint.addColorStop(0, 'rgba(217, 164, 65, 0.09)');
  amberTint.addColorStop(1, 'rgba(217, 164, 65, 0)');
  ctx.fillStyle = amberTint;
  ctx.fillRect(640, ringBackY, 640, h);

  // 地台中央的透视标志
  ctx.save();
  ctx.translate(w / 2, 596);
  ctx.scale(1, 0.27);
  ctx.textAlign = 'center';
  ctx.strokeStyle = 'rgba(244, 242, 237, 0.075)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 182, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 164, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = '400 96px Anton, Impact, sans-serif';
  ctx.fillStyle = 'rgba(244, 242, 237, 0.07)';
  ctx.fillText('REAL BOXING', 0, 34);
  ctx.restore();

  // 地台拼缝
  ctx.strokeStyle = 'rgba(244, 242, 237, 0.03)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i += 1) {
    const y = 504 + i * 48;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const floorShade = ctx.createLinearGradient(0, 640, 0, h);
  floorShade.addColorStop(0, 'rgba(4, 5, 6, 0)');
  floorShade.addColorStop(1, 'rgba(4, 5, 6, 0.55)');
  ctx.fillStyle = floorShade;
  ctx.fillRect(0, 640, w, 80);
  ctx.restore();

  // 台沿
  ctx.fillStyle = '#08090b';
  ctx.fillRect(matBackLeft - 18, ringBackY + 2, matBackRight - matBackLeft + 36, 9);
  ctx.fillStyle = 'rgba(244, 242, 237, 0.2)';
  ctx.fillRect(matBackLeft - 4, ringBackY, matBackRight - matBackLeft + 8, 2);
}

function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createRadialGradient(w / 2, 340, 250, w / 2, 360, 770);
  g.addColorStop(0, 'rgba(4, 4, 6, 0)');
  g.addColorStop(0.62, 'rgba(4, 4, 6, 0.18)');
  g.addColorStop(1, 'rgba(4, 4, 6, 0.74)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const top = ctx.createLinearGradient(0, 0, 0, 150);
  top.addColorStop(0, 'rgba(4, 4, 6, 0.62)');
  top.addColorStop(1, 'rgba(4, 4, 6, 0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, w, 150);

  const bottom = ctx.createLinearGradient(0, h - 170, 0, h);
  bottom.addColorStop(0, 'rgba(4, 4, 6, 0)');
  bottom.addColorStop(1, 'rgba(4, 4, 6, 0.7)');
  ctx.fillStyle = bottom;
  ctx.fillRect(0, h - 170, w, 170);
}

/** 生成场景所需的 CanvasTexture（渐变、观众剪影、拳台、暗角） */
export function createSceneTextures(scene: Scene): void {
  if (!scene.textures.exists(TEXTURE_KEYS.backdrop)) {
    const tex = scene.textures.createCanvas(TEXTURE_KEYS.backdrop, SCENE_WIDTH, SCENE_HEIGHT);
    if (tex) {
      const ctx = tex.getContext();
      drawBackArena(ctx, SCENE_WIDTH, SCENE_HEIGHT);
      drawRing(ctx, SCENE_WIDTH, SCENE_HEIGHT);
      tex.refresh();
    }
  }

  if (!scene.textures.exists(TEXTURE_KEYS.vignette)) {
    const tex = scene.textures.createCanvas(TEXTURE_KEYS.vignette, SCENE_WIDTH, SCENE_HEIGHT);
    if (tex) {
      const ctx = tex.getContext();
      drawVignette(ctx, SCENE_WIDTH, SCENE_HEIGHT);
      tex.refresh();
    }
  }
}
