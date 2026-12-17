import type { GameObjects, Scene } from 'phaser';
import type { FighterId, FighterSnapshot, GuardLevel } from '../../game/core/types';
import { FLOOR_Y, OPPONENT_X, PLAYER_X } from './layout';

interface RigPalette {
  skin: number;
  skinShade: number;
  skinHi: number;
  trunks: number;
  trunksShade: number;
  trim: number;
  gloves: number;
  gloveShade: number;
  gloveHi: number;
  boots: number;
  sole: number;
  hair: number;
  accent: number;
}

const PALETTES: Record<FighterId, RigPalette> = {
  player: {
    skin: 0xe2a273,
    skinShade: 0xb57550,
    skinHi: 0xf7cba0,
    trunks: 0xe3262f,
    trunksShade: 0x94151a,
    trim: 0xf4f2ed,
    gloves: 0xff4b44,
    gloveShade: 0xb01d1e,
    gloveHi: 0xffb6ae,
    boots: 0x1a1c20,
    sole: 0xc9ccd2,
    hair: 0x17191d,
    accent: 0xf4f2ed,
  },
  opponent: {
    skin: 0xc98d61,
    skinShade: 0x996744,
    skinHi: 0xe9b98f,
    trunks: 0x24272e,
    trunksShade: 0x14161a,
    trim: 0xd9a441,
    gloves: 0xd9a441,
    gloveShade: 0x94701f,
    gloveHi: 0xf6cc78,
    boots: 0x101114,
    sole: 0xd9a441,
    hair: 0x0e0f12,
    accent: 0xd9a441,
  },
};

/** 出拳拖影：每个采样点的存活时间（秒） */
const TRAIL_LIFE = 0.17;
const TRAIL_MAX = 14;

interface TrailPoint {
  x: number;
  y: number;
  life: number;
}

interface ArmPose {
  handX: number;
  handY: number;
  elbowX: number;
  elbowY: number;
}

interface Pose {
  bodyX: number;
  bodyY: number;
  headDx: number;
  headDy: number;
  lead: ArmPose;
  rear: ArmPose;
  /** 0..1：对手出拳前摇进度，非前摇时为 null */
  telegraph: number | null;
  invuln: boolean;
  stars: boolean;
}

interface CurState {
  bodyX: number;
  bodyY: number;
  headDx: number;
  headDy: number;
  lhx: number;
  lhy: number;
  lex: number;
  ley: number;
  rhx: number;
  rhy: number;
  rex: number;
  rey: number;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function lerpArm(a: ArmPose, b: ArmPose, k: number): ArmPose {
  return {
    handX: lerp(a.handX, b.handX, k),
    handY: lerp(a.handY, b.handY, k),
    elbowX: lerp(a.elbowX, b.elbowX, k),
    elbowY: lerp(a.elbowY, b.elbowY, k),
  };
}

function drawLimb(
  g: GameObjects.Graphics,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  color: number,
  alpha = 1,
): void {
  g.lineStyle(width, color, alpha);
  g.lineBetween(x1, y1, x2, y2);
  g.fillStyle(color, alpha);
  g.fillCircle(x1, y1, width / 2);
  g.fillCircle(x2, y2, width / 2);
}

/**
 * 程序化绘制的拳手：只读取 FighterSnapshot，在本地坐标（脚底为原点、+x 朝向对手）重绘。
 * 对手通过容器 scaleX = -1 镜像复用同一套绘制。
 */
export class BoxerRig {
  private readonly id: FighterId;
  private readonly palette: RigPalette;
  private readonly container: GameObjects.Container;
  private readonly gfx: GameObjects.Graphics;
  private readonly baseY = FLOOR_Y;
  private cur: CurState;
  private readonly trails: Record<'left' | 'right', TrailPoint[]> = { left: [], right: [] };

  private koTimer = 0;
  private wasKo = false;
  private flash = 0;
  private prevHitFlash = 0;

  /**
   * CAMERA 模式下为 true：玩家真实出拳由第一人称拳套层（FirstPersonGloves）跟随真实手腕呈现，
   * 侧面玩家模型不再播放预设的出拳动画，而是保持守备姿态；其他状态（受击/闪避/KO）不受影响。
   */
  suppressAttackAnim = false;

  constructor(scene: Scene, id: FighterId) {
    this.id = id;
    this.palette = PALETTES[id];
    this.container = scene
      .add.container(id === 'player' ? PLAYER_X : OPPONENT_X, this.baseY)
      .setDepth(20);
    this.container.scaleX = id === 'player' ? 1 : -1;
    this.gfx = scene.add.graphics();
    this.container.add(this.gfx);
    this.cur = {
      bodyX: 0,
      bodyY: 3,
      headDx: 0,
      headDy: 0,
      lhx: 86,
      lhy: -222,
      lex: 58,
      ley: -192,
      rhx: 20,
      rhy: -226,
      rex: -10,
      rey: -194,
    };
  }

  reset(fighter: FighterSnapshot): void {
    this.koTimer = 0;
    this.wasKo = false;
    this.flash = 0;
    this.prevHitFlash = 0;
    this.trails.left = [];
    this.trails.right = [];
    this.container.rotation = 0;
    this.container.y = this.baseY;
    const view = this.effectiveFighter(fighter);
    const target = this.computeTarget(view, 0, true);
    this.snapTo(target);
    this.draw(view, target, 0);
  }

  update(fighter: FighterSnapshot, dtMs: number, time: number, reduceMotion: boolean): void {
    const view = this.effectiveFighter(fighter);
    const dtSec = Math.max(0, dtMs) / 1000;
    const target = this.computeTarget(view, time, reduceMotion);

    let speed = 14;
    if (view.state === 'attack') speed = 36;
    else if (view.state === 'dodge') speed = 26;
    else if (view.state === 'hitstun') speed = 44;
    else if (view.state === 'guardBroken') speed = 20;

    const k = dtSec <= 0 ? 0 : 1 - Math.exp(-speed * dtSec);
    const c = this.cur;
    c.bodyX = lerp(c.bodyX, target.bodyX, k);
    c.bodyY = lerp(c.bodyY, target.bodyY, k);
    c.headDx = lerp(c.headDx, target.headDx, k);
    c.headDy = lerp(c.headDy, target.headDy, k);
    c.lhx = lerp(c.lhx, target.lead.handX, k);
    c.lhy = lerp(c.lhy, target.lead.handY, k);
    c.lex = lerp(c.lex, target.lead.elbowX, k);
    c.ley = lerp(c.ley, target.lead.elbowY, k);
    c.rhx = lerp(c.rhx, target.rear.handX, k);
    c.rhy = lerp(c.rhy, target.rear.handY, k);
    c.rex = lerp(c.rex, target.rear.elbowX, k);
    c.rey = lerp(c.rey, target.rear.elbowY, k);

    // 引擎冻结后 hitFlash 不再衰减，表现层用自己的衰减计时
    if (fighter.hitFlash > this.prevHitFlash + 0.001) {
      this.flash = Math.min(1, fighter.hitFlash);
    } else {
      this.flash = Math.max(0, this.flash - dtSec * 5.6);
    }
    this.prevHitFlash = fighter.hitFlash;

    if (fighter.state === 'ko') {
      if (!this.wasKo) {
        this.wasKo = true;
        this.koTimer = 0;
      }
      this.koTimer += dtMs;
      const p = clamp01(this.koTimer / 540);
      const eased = easeOutCubic(p);
      this.container.rotation = -Math.PI * 0.46 * eased;
      this.container.y = this.baseY - Math.sin(Math.PI * p) * 5;
    } else {
      this.wasKo = false;
      this.koTimer = 0;
      this.container.rotation = 0;
      this.container.y = this.baseY;
    }

    const drawPose: Pose = {
      ...target,
      bodyX: c.bodyX,
      bodyY: c.bodyY,
      headDx: c.headDx,
      headDy: c.headDy,
      lead: { handX: c.lhx, handY: c.lhy, elbowX: c.lex, elbowY: c.ley },
      rear: { handX: c.rhx, handY: c.rhy, elbowX: c.rex, elbowY: c.rey },
    };
    this.updateTrails(view, drawPose, dtSec, reduceMotion);
    this.draw(view, drawPose, time);
  }

  /** CAMERA 第一人称拳套生效时，玩家模型不播预设出拳动画（保持守备/受击/闪避/KO） */
  private effectiveFighter(fighter: FighterSnapshot): FighterSnapshot {
    if (!this.suppressAttackAnim || this.id !== 'player' || fighter.state !== 'attack') {
      return fighter;
    }
    return { ...fighter, state: 'idle', attack: null };
  }

  /** 出拳拖影：只在 strike 阶段采样，按固定寿命衰减；reduceMotion 时不产生拖影 */
  private updateTrails(
    fighter: FighterSnapshot,
    pose: Pose,
    dtSec: number,
    reduceMotion: boolean,
  ): void {
    for (const key of ['left', 'right'] as const) {
      const list = this.trails[key];
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const point = list[i];
        if (!point) continue;
        point.life -= dtSec;
        if (point.life <= 0) list.splice(i, 1);
      }
    }

    const attack = fighter.attack;
    if (reduceMotion || fighter.state !== 'attack' || !attack || attack.phase !== 'strike') return;

    const arm = attack.hand === 'left' ? pose.lead : pose.rear;
    const list = this.trails[attack.hand];
    const x = arm.handX + pose.bodyX;
    const y = arm.handY + pose.bodyY;
    const last = list[list.length - 1];
    if (last && Math.hypot(last.x - x, last.y - y) < 3) return;
    list.push({ x, y, life: TRAIL_LIFE });
    if (list.length > TRAIL_MAX) list.shift();
  }

  private drawTrails(): void {
    const g = this.gfx;
    const P = this.palette;
    const arms: Array<['left' | 'right', number, number]> = [
      ['right', P.gloveShade, 0.5],
      ['left', P.gloves, 1],
    ];
    for (const [key, color, strength] of arms) {
      const list = this.trails[key];
      if (list.length === 0) continue;
      for (let i = 0; i < list.length; i += 1) {
        const point = list[i];
        if (!point) continue;
        const frac = clamp01(point.life / TRAIL_LIFE);
        const prev = i > 0 ? list[i - 1] : null;
        if (prev) {
          g.lineStyle(26 * frac, color, 0.3 * frac * strength);
          g.lineBetween(prev.x, prev.y, point.x, point.y);
        }
        g.fillStyle(color, (0.1 + 0.24 * frac) * strength);
        g.fillCircle(point.x, point.y, 15 + 12 * frac);
        g.fillStyle(P.gloveHi, 0.2 * frac * strength);
        g.fillCircle(point.x, point.y, 7 + 5 * frac);
      }
    }
  }

  private snapTo(target: Pose): void {
    this.cur = {
      bodyX: target.bodyX,
      bodyY: target.bodyY,
      headDx: target.headDx,
      headDy: target.headDy,
      lhx: target.lead.handX,
      lhy: target.lead.handY,
      lex: target.lead.elbowX,
      ley: target.lead.elbowY,
      rhx: target.rear.handX,
      rhy: target.rear.handY,
      rex: target.rear.elbowX,
      rey: target.rear.elbowY,
    };
  }

  // ------------------------------------------------------------ pose targets

  private computeTarget(fighter: FighterSnapshot, time: number, reduceMotion: boolean): Pose {
    const seed = this.id === 'player' ? 0 : 1.7;
    const bob = reduceMotion ? 0 : Math.sin(time * 2.3 + seed) * 2.4;

    let bodyX = 0;
    let bodyY = 3 + bob;
    let headDx = 0;
    let headDy = 0;
    let lead: ArmPose = { handX: 86, handY: -222, elbowX: 58, elbowY: -192 };
    let rear: ArmPose = { handX: 20, handY: -226, elbowX: -10, elbowY: -194 };
    let telegraph: number | null = null;
    let invuln = false;
    let stars = false;

    const applyGuard = (level: GuardLevel): void => {
      if (level === 'full') {
        bodyX = -2;
        bodyY = 10 + bob * 0.5;
        lead = { handX: 64, handY: -290, elbowX: 56, elbowY: -220 };
        rear = { handX: 36, handY: -294, elbowX: 14, elbowY: -222 };
      } else if (level === 'half') {
        bodyY = 7 + bob * 0.5;
        lead = { handX: 54, handY: -286, elbowX: 50, elbowY: -218 };
        rear = { handX: 10, handY: -230, elbowX: -12, elbowY: -196 };
      }
    };

    if (fighter.state === 'idle') {
      applyGuard(fighter.guardLevel);
    } else if (fighter.state === 'attack' && fighter.attack) {
      const a = fighter.attack;
      const attackingLead = a.hand === 'left';
      if (a.phase === 'windup') {
        bodyX = attackingLead ? -7 : -9;
        bodyY = 4;
        if (attackingLead) {
          lead = { handX: 26, handY: -258, elbowX: 28, elbowY: -214 };
          rear = { handX: 26, handY: -286, elbowX: 8, elbowY: -222 };
        } else {
          rear = { handX: -22, handY: -252, elbowX: -34, elbowY: -212 };
          lead = { handX: 56, handY: -284, elbowX: 48, elbowY: -220 };
        }
        if (this.id === 'opponent') telegraph = a.progress;
      } else {
        let ext = 1;
        if (a.phase === 'recover') {
          const strikeEnd = a.hitAtMs + 100;
          const recoverSpan = Math.max(1, a.totalMs - strikeEnd);
          ext = 1 - clamp01((a.elapsedMs - strikeEnd) / recoverSpan);
        }
        if (a.kind === 'hook') {
          // 勾拳：拳头从本侧抬高，沿水平弧线绕过体侧摆向中线（肘部外展、身体拧转前压）
          const arc = Math.sin(Math.PI * ext);
          if (attackingLead) {
            const rest: ArmPose = { handX: 44, handY: -246, elbowX: 20, elbowY: -206 };
            const full: ArmPose = { handX: 138, handY: -272, elbowX: 82, elbowY: -236 };
            lead = lerpArm(rest, full, ext);
            lead.handY += 18 * arc;
            lead.elbowX += 12 * arc;
            rear = { handX: 34, handY: -286, elbowX: 12, elbowY: -222 };
            bodyX = 13 * ext;
            bodyY = 4 + 3 * ext;
          } else {
            const rest: ArmPose = { handX: -22, handY: -242, elbowX: -40, elbowY: -204 };
            const full: ArmPose = { handX: 132, handY: -270, elbowX: 78, elbowY: -236 };
            rear = lerpArm(rest, full, ext);
            rear.handY += 18 * arc;
            rear.elbowX += 12 * arc;
            lead = { handX: 58, handY: -282, elbowX: 50, elbowY: -220 };
            bodyX = 15 * ext;
            bodyY = 4 + 3 * ext;
          }
        } else if (attackingLead) {
          const rest: ArmPose = { handX: 70, handY: -236, elbowX: 50, elbowY: -200 };
          const full: ArmPose = { handX: 158, handY: -250, elbowX: 106, elbowY: -234 };
          lead = lerpArm(rest, full, ext);
          rear = { handX: 34, handY: -286, elbowX: 12, elbowY: -222 };
          bodyX = 16 * ext;
          bodyY = 4 + 2 * ext;
        } else {
          const rest: ArmPose = { handX: 16, handY: -240, elbowX: -10, elbowY: -200 };
          const full: ArmPose = { handX: 166, handY: -244, elbowX: 100, elbowY: -236 };
          rear = lerpArm(rest, full, ext);
          lead = { handX: 58, handY: -282, elbowX: 50, elbowY: -220 };
          bodyX = 19 * ext;
          bodyY = 4 + 2 * ext;
        }
      }
    } else if (fighter.state === 'dodge' && fighter.dodge) {
      const d = fighter.dodge;
      const p = clamp01(d.elapsedMs / Math.max(1, d.totalMs));
      const env = Math.sin(Math.PI * p) * (reduceMotion ? 0.6 : 1);
      invuln = d.invulnerable;
      if (d.direction === 'left') {
        bodyX = -52 * env;
        bodyY = 6 + 14 * env;
        headDx = -6 * env;
        lead = { handX: 66, handY: -252, elbowX: 50, elbowY: -206 };
        rear = { handX: 6, handY: -256, elbowX: -14, elbowY: -208 };
      } else if (d.direction === 'right') {
        bodyX = 30 * env;
        bodyY = 6 + 34 * env;
        headDx = 8 * env;
        lead = { handX: 62, handY: -268, elbowX: 52, elbowY: -214 };
        rear = { handX: 22, handY: -268, elbowX: 0, elbowY: -214 };
      } else {
        bodyX = -4 * env;
        bodyY = 6 + 62 * env;
        headDy = 6 * env;
        lead = { handX: 60, handY: -258, elbowX: 48, elbowY: -212 };
        rear = { handX: 12, handY: -262, elbowX: -10, elbowY: -212 };
      }
    } else if (fighter.state === 'hitstun') {
      const p = clamp01(fighter.stateElapsedMs / Math.max(1, fighter.stateDurationMs));
      const kick = Math.sin(Math.PI * p);
      bodyX = -16 * kick;
      bodyY = 6 + 2 * kick;
      headDx = -10 * kick;
      headDy = 3 * kick;
      lead = { handX: 76, handY: -232 + 8 * kick, elbowX: 54, elbowY: -200 };
      rear = { handX: 2, handY: -228 + 10 * kick, elbowX: -14, elbowY: -198 };
    } else if (fighter.state === 'guardBroken') {
      const wob = reduceMotion ? 0 : Math.sin(time * 26) * 1;
      bodyX = wob * 6;
      bodyY = 12;
      headDx = wob * 3;
      headDy = 4;
      lead = { handX: 58, handY: -186, elbowX: 44, elbowY: -172 };
      rear = { handX: 2, handY: -178, elbowX: -12, elbowY: -168 };
      stars = true;
    } else if (fighter.state === 'ko') {
      bodyY = 0;
      lead = { handX: 74, handY: -204, elbowX: 52, elbowY: -182 };
      rear = { handX: -4, handY: -198, elbowX: -14, elbowY: -180 };
    }

    return { bodyX, bodyY, headDx, headDy, lead, rear, telegraph, invuln, stars };
  }

  // ---------------------------------------------------------------- drawing

  private draw(fighter: FighterSnapshot, pose: Pose, time: number): void {
    const g = this.gfx;
    const P = this.palette;
    g.clear();

    this.drawTrails();

    const bx = pose.bodyX;
    const by = pose.bodyY;

    // ---- 腿部 ----
    const hipY = -150 + by * 0.85;
    const hipLead = { x: bx * 0.5 + 18, y: hipY };
    const hipRear = { x: bx * 0.5 - 18, y: hipY };
    const footLead = { x: 48, y: -7 };
    const footRear = { x: -48, y: -7 };
    const bend = 8 + Math.max(0, by) * 0.42;
    const kneeLead = {
      x: (hipLead.x + footLead.x) / 2 + bend,
      y: (hipLead.y + footLead.y) / 2 - 2,
    };
    const kneeRear = {
      x: (hipRear.x + footRear.x) / 2 - 3 + bend * 0.7,
      y: (hipRear.y + footRear.y) / 2 - 2,
    };

    drawLimb(g, hipRear.x, hipRear.y, kneeRear.x, kneeRear.y, 30, P.skinShade);
    drawLimb(g, kneeRear.x, kneeRear.y, footRear.x, footRear.y - 12, 25, P.skinShade);
    this.drawBoot(footRear.x - 4, false);

    drawLimb(g, hipLead.x, hipLead.y, kneeLead.x, kneeLead.y, 31, P.skin);
    drawLimb(g, kneeLead.x, kneeLead.y, footLead.x, footLead.y - 12, 26, P.skin);
    g.fillStyle(P.skinHi, 0.22);
    g.fillCircle(kneeLead.x + 2, kneeLead.y - 2, 10);
    this.drawBoot(footLead.x + 2, true);

    // ---- 躯干 ----
    const cx = bx;
    const topY = -252 + by;
    g.fillStyle(P.skinShade, 1);
    g.fillRect(cx - 12, -274 + by, 26, 34);
    g.fillStyle(P.skin, 1);
    g.fillRoundedRect(cx - 54, topY, 108, 102, 30);
    g.fillStyle(P.skinShade, 0.42);
    g.fillRoundedRect(cx - 54, topY + 56, 108, 46, 24);
    g.fillStyle(P.skinHi, 0.32);
    g.fillRoundedRect(cx - 36, topY + 8, 28, 62, 14);
    g.lineStyle(3, P.skinShade, 0.65);
    g.lineBetween(cx - 6, topY + 46, cx + 36, topY + 42);
    g.lineBetween(cx + 14, topY + 62, cx + 14, topY + 86);

    // ---- 短裤 ----
    const trunkTop = -190 + by * 0.92;
    g.fillStyle(P.trunks, 1);
    g.fillRoundedRect(cx - 43, trunkTop, 86, 88, 22);
    g.fillStyle(P.trunksShade, 0.55);
    g.fillRoundedRect(cx - 43, trunkTop + 58, 86, 30, 16);
    g.fillStyle(P.trim, 0.92);
    g.fillRoundedRect(cx + 20, trunkTop + 18, 10, 60, 5);
    g.fillStyle(P.trim, 1);
    g.fillRoundedRect(cx - 41, trunkTop - 10, 82, 20, 8);
    g.fillStyle(P.trunksShade, 0.55);
    g.fillRect(cx - 41, trunkTop + 7, 82, 3);
    g.fillStyle(P.accent, 1);
    g.fillRect(cx - 8, trunkTop - 8, 16, 16);

    // ---- 头部 ----
    const hx = cx + 6 + pose.headDx;
    const hy = -298 + by + pose.headDy;
    g.fillStyle(P.hair, 1);
    g.fillCircle(hx - 4, hy - 4, 34);
    g.fillStyle(P.skin, 1);
    g.fillEllipse(hx + 5, hy + 3, 58, 62);
    g.fillStyle(P.skinShade, 0.45);
    g.fillEllipse(hx - 4, hy + 18, 38, 24);
    g.fillStyle(P.skinShade, 1);
    g.fillCircle(hx - 12, hy + 5, 8);
    g.fillStyle(P.hair, 1);
    g.fillEllipse(hx - 4, hy - 20, 56, 30);
    g.fillStyle(0x141518, 1);
    g.fillCircle(hx + 16, hy - 3, 3.4);
    g.lineStyle(3.5, P.hair, 0.95);
    g.lineBetween(hx + 8, hy - 12, hx + 26, hy - 8);
    g.fillStyle(P.skinShade, 1);
    g.fillTriangle(hx + 28, hy + 1, hx + 39, hy + 11, hx + 26, hy + 12);
    g.lineStyle(2.6, P.skinShade, 0.95);
    g.lineBetween(hx + 17, hy + 21, hx + 29, hy + 19);
    g.fillStyle(P.accent, 0.95);
    g.fillRoundedRect(hx - 8, hy - 17, 42, 9, 4);

    // ---- 手臂 ----
    const shoulderLead = { x: cx + 42, y: topY + 16 };
    const shoulderRear = { x: cx - 34, y: topY + 16 };
    this.drawArm(pose.rear, shoulderRear, P.skinShade, P.gloveShade, bx, by);
    this.drawArm(pose.lead, shoulderLead, P.skin, P.gloves, bx, by);

    // ---- 状态叠加 ----
    if (pose.invuln) {
      const pulse = 0.5 + 0.28 * Math.sin(time * 20);
      g.lineStyle(3.5, 0x86e8ff, pulse);
      g.strokeCircle(cx, -186 + by, 108);
      g.lineStyle(2, 0x86e8ff, pulse * 0.5);
      g.strokeCircle(cx, -186 + by, 120);
    }

    if (this.flash > 0.02) {
      g.fillStyle(0xff8072, this.flash * 0.34);
      g.fillCircle(cx + 4, -212 + by, 100);
      g.fillStyle(0xffe1dc, this.flash * 0.22);
      g.fillCircle(cx + 4, -212 + by, 54);
    }

    if (pose.telegraph !== null) {
      const arm = fighter.attack?.hand === 'left' ? pose.lead : pose.rear;
      const tx = arm.handX + bx;
      const ty = arm.handY + by;
      const p = clamp01(pose.telegraph);
      const r = 36 + 12 * p;
      const a = 0.35 + 0.45 * p;
      g.lineStyle(4, 0xd9a441, a);
      g.strokeCircle(tx, ty, r);
      g.lineStyle(2, 0xd9a441, a * 0.55);
      g.strokeCircle(tx, ty, r + 11);
      g.fillStyle(0xffd166, a);
      g.fillTriangle(tx + r + 17, ty, tx + r + 5, ty - 9, tx + r + 5, ty + 9);
    }

    if (pose.stars) {
      for (let i = 0; i < 3; i += 1) {
        const a = time * 5 + (i * Math.PI * 2) / 3;
        const sx = cx + Math.cos(a) * 38;
        const sy = -338 + by + Math.sin(a) * 10;
        g.fillStyle(0xd9a441, 0.92);
        g.fillTriangle(sx, sy - 9, sx + 7, sy, sx, sy + 9);
        g.fillTriangle(sx, sy - 9, sx - 7, sy, sx, sy + 9);
      }
    }
  }

  private drawArm(
    arm: ArmPose,
    shoulder: { x: number; y: number },
    skinColor: number,
    gloveColor: number,
    bx: number,
    by: number,
  ): void {
    const g = this.gfx;
    const P = this.palette;
    const sx = shoulder.x;
    const sy = shoulder.y;
    const ex = arm.elbowX + bx;
    const ey = arm.elbowY + by;
    const hx = arm.handX + bx;
    const hy = arm.handY + by;

    drawLimb(g, sx, sy, ex, ey, 25, skinColor);
    drawLimb(g, ex, ey, hx, hy, 22, skinColor);
    g.fillStyle(P.skinShade, 0.3);
    g.fillCircle(ex, ey, 10);

    const dx = ex - hx;
    const dy = ey - hy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    drawLimb(g, hx + ux * 38, hy + uy * 38, hx + ux * 12, hy + uy * 12, 31, P.trim);

    g.fillStyle(gloveColor, 1);
    g.fillCircle(hx, hy, 27);
    g.fillStyle(P.gloveShade, 1);
    g.fillCircle(hx - 13 - uy * 4, hy + 14, 12);
    g.fillStyle(P.gloveHi, 0.5);
    g.fillCircle(hx + 8, hy - 8, 10);
    g.fillStyle(P.gloveHi, 0.28);
    g.fillCircle(hx - 2, hy - 14, 7);
    g.lineStyle(2.5, P.gloveShade, 0.55);
    g.beginPath();
    g.arc(hx, hy, 18, -0.4, 1.4);
    g.strokePath();
  }

  private drawBoot(x: number, front: boolean): void {
    const g = this.gfx;
    const P = this.palette;
    const tone = front ? 1 : 0.86;
    g.fillStyle(P.boots, tone);
    g.fillCircle(x, -24, 17);
    g.fillRoundedRect(x - 18, -34, 38, 30, 12);
    g.fillEllipse(x + 22, -11, 42, 24);
    g.fillStyle(P.sole, front ? 0.9 : 0.5);
    g.fillEllipse(x + 20, -1, 48, 8);
    g.fillStyle(P.accent, front ? 0.9 : 0.55);
    g.fillRect(x - 8, -26, 16, 4);
  }
}
