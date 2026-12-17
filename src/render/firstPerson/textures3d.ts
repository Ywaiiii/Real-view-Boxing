import * as THREE from 'three';

export const DISPLAY_FONT = 'Anton, Impact, "Arial Black", sans-serif';
export const CONDENSED_FONT = '"Barlow Condensed", "Arial Narrow", sans-serif';

function create2d(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布用于 3D 贴图');
  return { canvas, ctx };
}

export function toTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** 软辉光（火花/粒子） */
export function createGlowTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTexture(canvas);
}

/** 冲击波圆环 */
export function createRingTexture(size = 256): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(size, size);
  const c = size / 2;
  const base = size * 0.41;
  const passes: Array<[number, number]> = [
    [size * 0.14, 0.16],
    [size * 0.085, 0.42],
    [size * 0.04, 1],
  ];
  ctx.strokeStyle = '#ffffff';
  for (const [width, alpha] of passes) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(c, c, base, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return toTexture(canvas);
}

/** 命中四角星闪光 */
export function createStarTexture(size = 256): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(size, size);
  const c = size / 2;
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, 'rgba(255,255,255,0.85)');
  glow.addColorStop(0.35, 'rgba(255,255,255,0.28)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  const outer = size * 0.47;
  const inner = outer * 0.16;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const radius = i % 2 === 0 ? outer : inner;
    const x = c + Math.cos(angle) * radius;
    const y = c + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  return toTexture(canvas);
}

/** 拳手/沙袋脚下的柔和投影 */
export function createBlobShadowTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.72)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.42)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTexture(canvas);
}

/** 拳台帆布：地垫纹理（中心圆环 + 品牌字样，顶部朝向远端） */
export function createMatTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(1024, 1024);
  const bg = ctx.createRadialGradient(512, 420, 60, 512, 512, 720);
  bg.addColorStop(0, '#2a2e38');
  bg.addColorStop(0.55, '#1a1d24');
  bg.addColorStop(1, '#0d0f13');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 1024);

  // 细碎颗粒质感
  let seed = 20261217;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 1600; i += 1) {
    const x = rand() * 1024;
    const y = rand() * 1024;
    const s = 1 + rand() * 2.6;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, s, s);
  }

  // 边线：红角 / 琥珀角
  ctx.lineWidth = 12;
  ctx.strokeStyle = 'rgba(143,31,28,0.9)';
  ctx.strokeRect(34, 34, 956, 956);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(217,164,65,0.7)';
  ctx.strokeRect(58, 58, 908, 908);

  // 中心圆环与品牌字样（放在对手身后的远端地面，正面可见）
  const cy = 300;
  ctx.lineWidth = 14;
  ctx.strokeStyle = 'rgba(185,50,44,0.92)';
  ctx.beginPath();
  ctx.arc(512, cy, 320, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(217,164,65,0.8)';
  ctx.beginPath();
  ctx.arc(512, cy, 286, 0, Math.PI * 2);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(244,242,237,0.82)';
  ctx.font = `400 118px ${DISPLAY_FONT}`;
  ctx.fillText('REAL BOXING', 512, cy - 12);
  ctx.fillStyle = 'rgba(217,164,65,0.85)';
  ctx.font = `700 42px ${CONDENSED_FONT}`;
  ctx.fillText('M A I N   E V E N T', 512, cy + 78);

  return toTexture(canvas);
}

/** 远景观众席与顶灯光晕 */
export function createCrowdTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(1024, 512);
  const bg = ctx.createLinearGradient(0, 0, 0, 512);
  bg.addColorStop(0, '#0a0d15');
  bg.addColorStop(0.5, '#0c1018');
  bg.addColorStop(1, '#040507');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 512);

  // 顶部灯束
  const beams = [220, 512, 800];
  for (const bx of beams) {
    const beam = ctx.createRadialGradient(bx, 0, 0, bx, 0, 300);
    beam.addColorStop(0, 'rgba(210,224,255,0.34)');
    beam.addColorStop(0.35, 'rgba(160,180,230,0.12)');
    beam.addColorStop(1, 'rgba(120,140,200,0)');
    ctx.fillStyle = beam;
    ctx.fillRect(bx - 300, 0, 600, 360);
  }

  let seed = 987654321;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const palette = ['#121724', '#171d2c', '#0f131d', '#1c2333', '#151a26'];

  // 观众剪影：一排排人形暗影
  for (let row = 0; row < 9; row += 1) {
    const y = 250 + row * 30;
    const r = 12 + row * 1.6;
    for (let x = -10; x < 1034; x += r * (1.5 + rand() * 0.7)) {
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)] ?? '#141924';
      ctx.beginPath();
      ctx.ellipse(x, y + rand() * 8, r * 0.72, r * 0.95, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.beginPath();
      ctx.ellipse(x, y - r * 1.05, r * 0.42, r * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();
      // 零星举起的手机/荧光点
      if (rand() < 0.06) {
        ctx.fillStyle = rand() < 0.5 ? 'rgba(255,209,102,0.5)' : 'rgba(134,232,255,0.4)';
        ctx.beginPath();
        ctx.arc(x + r * 0.3, y - r * 1.5, 1.8 + rand() * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 散景光点
  for (let i = 0; i < 70; i += 1) {
    const x = rand() * 1024;
    const y = 60 + rand() * 260;
    const radius = 2 + rand() * 7;
    ctx.fillStyle = rand() < 0.35 ? 'rgba(255,196,120,0.20)' : 'rgba(150,190,255,0.16)';
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // 底部压暗，和拳台边缘融合
  const floorFade = ctx.createLinearGradient(0, 380, 0, 512);
  floorFade.addColorStop(0, 'rgba(4,5,7,0)');
  floorFade.addColorStop(1, 'rgba(4,5,7,0.95)');
  ctx.fillStyle = floorFade;
  ctx.fillRect(0, 380, 1024, 132);

  return toTexture(canvas);
}

/** 远端悬挂横幅 */
export function createBannerTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(1024, 256);
  ctx.clearRect(0, 0, 1024, 256);
  ctx.fillStyle = 'rgba(8,9,12,0.9)';
  ctx.fillRect(6, 6, 1012, 244);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#8f1f1c';
  ctx.strokeRect(12, 12, 1000, 232);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(217,164,65,0.8)';
  ctx.strokeRect(26, 26, 972, 204);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f4f2ed';
  ctx.font = `400 118px ${DISPLAY_FONT}`;
  ctx.fillText('REAL BOXING', 512, 106);
  ctx.fillStyle = '#d9a441';
  ctx.font = `700 40px ${CONDENSED_FONT}`;
  ctx.fillText('F I G H T   N I G H T   ·   M A I N   E V E N T', 512, 198);
  return toTexture(canvas);
}

/** 沙袋补丁标签 */
export function createBagLabelTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = create2d(512, 160);
  ctx.clearRect(0, 0, 512, 160);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `400 96px ${DISPLAY_FONT}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#1a0908';
  ctx.strokeText('HEAVY BAG', 256, 86);
  ctx.fillStyle = '#f2d9b4';
  ctx.fillText('HEAVY BAG', 256, 86);
  return toTexture(canvas);
}

export interface TextCanvasOptions {
  color: string;
  /** 画布内部栅格化用的字号（像素） */
  fontPx: number;
  fontFamily?: string;
  fontWeight?: number;
  strokeColor?: string;
  strokePx?: number;
}

/** 把一行文字画进独立画布（用于 3D 飘字 / 连击呼号） */
export function drawTextCanvas(text: string, options: TextCanvasOptions): HTMLCanvasElement {
  const {
    color,
    fontPx,
    fontFamily = DISPLAY_FONT,
    fontWeight = 400,
    strokeColor = '#050506',
    strokePx = Math.max(4, Math.round(fontPx * 0.16)),
  } = options;
  const font = `${fontWeight} ${fontPx}px ${fontFamily}`;
  const probe = document.createElement('canvas').getContext('2d');
  let textWidth = text.length * fontPx * 0.62;
  if (probe) {
    probe.font = font;
    textWidth = probe.measureText(text).width;
  }
  const pad = Math.ceil(strokePx * 0.9) + 8;
  const width = Math.min(2048, Math.max(8, Math.ceil(textWidth + pad * 2)));
  const height = Math.ceil(fontPx * 1.28 + pad * 2);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = strokePx;
    ctx.strokeStyle = strokeColor;
    ctx.strokeText(text, width / 2, height / 2 + fontPx * 0.04);
    ctx.fillStyle = color;
    ctx.fillText(text, width / 2, height / 2 + fontPx * 0.04);
  }
  return canvas;
}
