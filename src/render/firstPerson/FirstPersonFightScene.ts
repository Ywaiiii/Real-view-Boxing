import * as THREE from 'three';
import type { FightSnapshot, GameEvent, TrainingModeData } from '../../game/core/types';
import type { GameSession } from '../../game/session/GameSession';
import type { GloveRuntime } from '../../vision/glove/GloveRuntime';
import type { GloveSide } from '../../vision/glove/GloveTracker';
import { buildArena, type Arena3D } from './arena3d';
import { BagRig3D } from './bag3d';
import { Effects3D, type EffectAnchors3D, type ShakeSample } from './effects3d';
import { PlayerGloves3D } from './gloves3d';
import { clamp01, easeInOutCubic } from './helpers3d';
import {
  CAMERA_EYE_Y,
  CAMERA_EYE_Z,
  CAMERA_FOV,
  CAMERA_LOOK_X,
  CAMERA_LOOK_Y,
  CAMERA_LOOK_Z,
} from './layout3d';
import { OpponentRig } from './opponent3d';

export interface FirstPersonFightSceneOptions {
  reduceMotion?: boolean;
  /** CAMERA 模式的第一人称拳套数据源（由 VisionLoop 逐帧写入） */
  gloveRuntime?: GloveRuntime | null;
}

const DODGE_LATERAL = 0.46;
const DODGE_DUCK_Y = 0.42;
const DODGE_BACK_Z = 0.2;
const DODGE_ROLL = 0.085;

/**
 * Three.js 第一人称拳击场景：与 2D FightScene 完全对称——只读 GameSession 的快照与事件队列。
 * 相机即玩家双眼：闪避时横移/下潜并带轻微侧倾，受击后仰，被 KO 时倒下；
 * 对手/沙袋/拳台用程序化低模 3D 呈现；CAMERA 模式下玩家双拳由 PlayerGloves3D 按 GloveRuntime 实时驱动。
 */
export class FirstPersonFightScene {
  private readonly session: GameSession;
  private readonly reduceMotion: boolean;
  private readonly gloveRuntime: GloveRuntime | null;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly canvas: HTMLCanvasElement;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly arena: Arena3D;
  private readonly opponent: OpponentRig | null = null;
  private readonly bag: BagRig3D | null = null;
  private readonly effects: Effects3D;
  private readonly gloves: PlayerGloves3D | null = null;

  private readonly resizeObserver: ResizeObserver;

  private pendingEvents: GameEvent[] = [];
  private unsubscribes: Array<() => void> = [];
  private lastElapsedMs = 0;
  private animTime = 0;
  private cleanedUp = false;
  private running = false;
  private rafId = 0;
  private lastFrameAt = 0;

  private playerKo = 0;
  private lastPlayerHand: GloveSide | null = null;

  private readonly opponentAnchor = new THREE.Vector3(0, 1.45, -2.3);
  private readonly playerAnchor = new THREE.Vector3();
  private readonly anchors: EffectAnchors3D;
  private readonly shake: ShakeSample = { x: 0, y: 0, roll: 0 };

  constructor(parent: HTMLElement, session: GameSession, options: FirstPersonFightSceneOptions = {}) {
    this.session = session;
    this.reduceMotion = options.reduceMotion ?? false;
    this.gloveRuntime = options.gloveRuntime ?? null;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x04050a, 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.setAttribute('data-engine', 'three');
    parent.appendChild(renderer.domElement);
    this.canvas = renderer.domElement;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05060a);
    this.scene.fog = new THREE.FogExp2(0x05060a, 0.038);

    const rect = parent.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width || 1280));
    const height = Math.max(1, Math.round(rect.height || 720));
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, width / height, 0.05, 60);
    this.camera.position.set(0, CAMERA_EYE_Y, CAMERA_EYE_Z);
    this.camera.lookAt(CAMERA_LOOK_X, CAMERA_LOOK_Y, CAMERA_LOOK_Z);
    this.scene.add(this.camera);

    this.arena = buildArena(this.scene);

    const mode = session.getSnapshot().mode ?? 'classic';
    if (mode === 'training') {
      this.bag = new BagRig3D();
      this.bag.reset();
      this.scene.add(this.bag.root, this.bag.shadow);
    } else {
      this.opponent = new OpponentRig();
      this.opponent.reset();
      this.scene.add(this.opponent.root, this.opponent.shadow);
    }

    this.anchors = { player: this.playerAnchor, opponent: this.opponentAnchor };
    this.effects = new Effects3D(this.camera, this.reduceMotion);

    if (this.gloveRuntime) {
      this.gloves = new PlayerGloves3D(this.gloveRuntime, {
        fov: CAMERA_FOV,
        aspect: this.camera.aspect,
      });
      this.camera.add(this.gloves.group);
    }

    this.pendingEvents = [];
    this.animTime = 0;
    this.lastElapsedMs = session.getSnapshot().elapsedMs;

    this.unsubscribes.push(
      session.onEvent((event) => {
        if (this.pendingEvents.length < 96) this.pendingEvents.push(event);
      }),
    );

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(parent);
    this.handleResize();
  }

  /** 同步绘制首帧并启动渲染循环 */
  start(): Promise<void> {
    if (this.cleanedUp) return Promise.resolve();
    this.handleResize();
    this.renderFrame(0);
    this.lastFrameAt = 0;
    this.running = true;
    this.rafId = requestAnimationFrame(this.tick);
    return Promise.resolve();
  }

  /** 暂停渲染循环（对局暂停时调用）：冻结画面但保留最后一帧 */
  sleep(): void {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  wake(): void {
    if (this.cleanedUp || this.running) return;
    this.running = true;
    this.lastFrameAt = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  destroy(): void {
    if (this.cleanedUp) return;
    this.cleanedUp = true;
    this.sleep();
    for (const unsub of this.unsubscribes) unsub();
    this.unsubscribes = [];
    this.pendingEvents = [];
    this.resizeObserver.disconnect();
    this.gloves?.dispose();
    this.effects.dispose();
    this.opponent?.dispose();
    this.bag?.dispose();
    this.arena.dispose();
    this.scene.remove(this.camera);
    this.camera.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  private tick = (now: number): void => {
    if (!this.running || this.cleanedUp) return;
    const dtMs = this.lastFrameAt > 0 ? Math.min(Math.max(now - this.lastFrameAt, 0), 50) : 0;
    this.lastFrameAt = now;
    this.renderFrame(dtMs);
    if (this.running && !this.cleanedUp) this.rafId = requestAnimationFrame(this.tick);
  };

  private renderFrame(dtMs: number): void {
    const snapshot = this.session.getSnapshot();
    const paused = this.session.getStatus() === 'paused';

    if (snapshot.elapsedMs + 200 < this.lastElapsedMs) {
      this.applyRestart();
    }
    this.lastElapsedMs = snapshot.elapsedMs;

    const dt = paused ? 0 : dtMs / 1000;
    if (!paused) this.animTime += dt;

    this.updateCamera(snapshot, dt);

    if (this.bag) {
      const training: TrainingModeData | null =
        snapshot.modeData && snapshot.modeData.kind === 'training' ? snapshot.modeData : null;
      this.bag.update(snapshot.opponent, training, paused ? 0 : dtMs, this.animTime, this.reduceMotion);
    } else if (this.opponent) {
      this.opponent.update(snapshot.opponent, dt, this.animTime, this.reduceMotion, this.lastPlayerHand);
    }

    this.scene.updateMatrixWorld(true);

    // 特效锚点：对手胸口（或沙袋正面）/ 玩家面前（相机空间前下方）
    if (this.opponent) {
      this.opponent.getChestWorld(this.opponentAnchor);
    } else if (this.bag) {
      this.bag.getAnchorWorld(this.opponentAnchor);
    }
    this.playerAnchor.set(0, -0.12, -0.85).applyMatrix4(this.camera.matrixWorld);

    const events = this.pendingEvents.splice(0, this.pendingEvents.length);
    for (const event of events) {
      if (event.type === 'hit' && event.by === 'player' && event.target === 'opponent') {
        this.lastPlayerHand = event.hand;
      }
      this.effects.handleEvent(event, this.anchors);
    }
    this.effects.update(dt);

    const comboActive =
      snapshot.phase === 'fighting' &&
      snapshot.player.comboHits >= 2 &&
      snapshot.player.comboExpiresInMs > 0;
    this.effects.setCombo(
      comboActive ? snapshot.player.comboHits : 0,
      snapshot.player.comboMultiplier,
    );

    if (this.gloves) {
      // 用真实墙钟（performance.now）而不是 rAF 的帧起始时间戳：姿态年龄 / 外推时长按真实现在时刻计算
      this.gloves.update(performance.now(), this.session.getInputMode() === 'camera');
    }

    this.renderer.render(this.scene, this.camera);
  }

  private applyRestart(): void {
    this.animTime = 0;
    this.pendingEvents = [];
    this.effects.clear();
    if (this.gloves) this.gloves.reset();
    this.bag?.reset();
    this.opponent?.reset();
    this.playerKo = 0;
    this.lastPlayerHand = null;
  }

  private updateCamera(snapshot: FightSnapshot, dt: number): void {
    const player = snapshot.player;
    let x = 0;
    let y = CAMERA_EYE_Y;
    let z = CAMERA_EYE_Z;
    let roll = 0;

    if (!this.reduceMotion) {
      // 轻微呼吸晃动，避免画面死板
      y += Math.sin(this.animTime * 1.3) * 0.006;
      x += Math.sin(this.animTime * 0.8) * 0.008;
    }

    if (player.state === 'dodge' && player.dodge) {
      const dodge = player.dodge;
      const p = clamp01(dodge.elapsedMs / Math.max(1, dodge.totalMs));
      const env = Math.sin(Math.PI * p);
      if (dodge.direction === 'left') {
        x -= DODGE_LATERAL * env;
        z += DODGE_BACK_Z * 0.5 * env;
        roll += DODGE_ROLL * env;
      } else if (dodge.direction === 'right') {
        x += DODGE_LATERAL * env;
        z += DODGE_BACK_Z * 0.5 * env;
        roll -= DODGE_ROLL * env;
      } else {
        y -= DODGE_DUCK_Y * env;
        z += DODGE_BACK_Z * env;
      }
    } else if (player.state === 'hitstun') {
      const k = clamp01(1 - player.stateElapsedMs / Math.max(1, player.stateDurationMs));
      z += 0.16 * k;
      y -= 0.05 * k;
      roll += (this.lastPlayerHand === 'right' ? 1 : -1) * 0.045 * k;
    } else if (player.state === 'guardBroken') {
      const k = clamp01(player.stateElapsedMs / 140);
      const wob = Math.sin(this.animTime * 10.5);
      x += 0.05 * wob * k;
      y -= 0.06 * k;
      roll += 0.07 * wob * k;
    }

    const koTarget = player.state === 'ko' ? 1 : 0;
    this.playerKo += (koTarget - this.playerKo) * (1 - Math.exp(-dt * 4.2));
    const koE = easeInOutCubic(clamp01(this.playerKo));
    y -= 1.0 * koE;
    z += 0.36 * koE;
    roll += 0.62 * koE;

    this.effects.sampleShake(dt, this.shake);
    x += this.shake.x;
    y += this.shake.y;
    roll += this.shake.roll;

    this.camera.position.set(x, y, z);
    this.camera.lookAt(CAMERA_LOOK_X, CAMERA_LOOK_Y, CAMERA_LOOK_Z);
    this.camera.rotateZ(roll);
  }

  private handleResize(): void {
    const parent = this.canvas.parentElement;
    const rect = parent?.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect?.width || 1280));
    const height = Math.max(1, Math.round(rect?.height || 720));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.effects.setAspect(this.camera.aspect);
    this.gloves?.setViewport(THREE.MathUtils.degToRad(this.camera.fov), this.camera.aspect);
  }
}
