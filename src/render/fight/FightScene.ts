import { Scene } from 'phaser';
import type { FightSnapshot, GameEvent, TrainingModeData } from '../../game/core/types';
import type { GameSession } from '../../game/session/GameSession';
import type { GloveRuntime } from '../../vision/glove/GloveRuntime';
import { Arena } from './Arena';
import { BagRig } from './BagRig';
import { BoxerRig } from './BoxerRig';
import { FightEffects } from './effects';
import { FirstPersonGloves } from './FirstPersonGloves';
import { FIGHT_SCENE_KEY, HIT_ANCHORS } from './layout';

export interface FightSceneOptions {
  reduceMotion?: boolean;
  /** CAMERA 模式的第一人称拳套数据源（由 VisionLoop 逐帧写入）；不传则不启用第一人称拳套层 */
  gloveRuntime?: GloveRuntime | null;
}

/**
 * 拳台场景：与引擎解耦，只读取 GameSession 的快照与事件队列。
 * 暂停时仍持续渲染，但角色与特效动画随冻结的 dt 静止；KO 倒地动画在结算后继续播放。
 * TRAINING 模式用重型沙袋（BagRig）替代对手拳手，其余模式复用 BoxerRig。
 * CAMERA 模式下叠加 FirstPersonGloves：渲染循环每帧读取最新手腕样本，不等识别结果、不等引擎状态。
 */
export class FightScene extends Scene {
  private readonly session: GameSession;
  private readonly reduceMotion: boolean;
  private readonly gloveRuntime: GloveRuntime | null;

  private arena!: Arena;
  private rigPlayer!: BoxerRig;
  private rigOpponent: BoxerRig | null = null;
  private bag: BagRig | null = null;
  private effects!: FightEffects;
  private gloves: FirstPersonGloves | null = null;

  private pendingEvents: GameEvent[] = [];
  private unsubscribes: Array<() => void> = [];
  private lastElapsedMs = 0;
  private animTime = 0;
  private cleanedUp = false;

  constructor(session: GameSession, options: FightSceneOptions = {}) {
    super({ key: FIGHT_SCENE_KEY });
    this.session = session;
    this.reduceMotion = options.reduceMotion ?? false;
    this.gloveRuntime = options.gloveRuntime ?? null;
  }

  create(): void {
    this.cleanedUp = false;
    const snapshot = this.session.getSnapshot();
    const mode = snapshot.mode ?? 'classic';

    this.arena = new Arena(this);
    this.rigPlayer = new BoxerRig(this, 'player');
    this.rigPlayer.reset(snapshot.player);

    this.rigOpponent = null;
    this.bag = null;
    if (mode === 'training') {
      this.bag = new BagRig(this);
      this.bag.reset();
    } else {
      this.rigOpponent = new BoxerRig(this, 'opponent');
      this.rigOpponent.reset(snapshot.opponent);
    }
    this.effects = new FightEffects(this, this.reduceMotion);
    this.gloves = this.gloveRuntime
      ? new FirstPersonGloves(this, this.gloveRuntime, { reduceMotion: this.reduceMotion })
      : null;

    this.pendingEvents = [];
    this.animTime = 0;
    this.lastElapsedMs = snapshot.elapsedMs;

    this.unsubscribes.push(
      this.session.onEvent((event) => {
        if (this.pendingEvents.length < 96) this.pendingEvents.push(event);
      }),
    );

    this.events.once('shutdown', this.handleShutdown, this);
    this.events.once('destroy', this.handleShutdown, this);

    this.arena.updateShadows(snapshot.player, snapshot.opponent, 0, false);
  }

  update(_time: number, delta: number): void {
    if (!this.effects) return;

    const snapshot = this.session.getSnapshot();
    const paused = this.session.getStatus() === 'paused';

    if (snapshot.elapsedMs + 200 < this.lastElapsedMs) {
      this.applyRestart(snapshot);
    }
    this.lastElapsedMs = snapshot.elapsedMs;

    const dtMs = paused ? 0 : Math.min(Math.max(delta, 0), 50);
    const dtSec = dtMs / 1000;
    if (!paused) this.animTime += dtSec;

    // CAMERA 模式：玩家真实出拳由第一人称拳套层跟随手腕呈现，侧面模型不播预设出拳动画
    const cameraGloves = this.gloves !== null && this.session.getInputMode() === 'camera';
    this.rigPlayer.suppressAttackAnim = cameraGloves;

    this.rigPlayer.update(snapshot.player, dtMs, this.animTime, this.reduceMotion);
    if (this.bag) {
      const training: TrainingModeData | null =
        snapshot.modeData && snapshot.modeData.kind === 'training' ? snapshot.modeData : null;
      this.bag.update(snapshot.opponent, training, dtMs, this.animTime, this.reduceMotion);
    } else if (this.rigOpponent) {
      this.rigOpponent.update(snapshot.opponent, dtMs, this.animTime, this.reduceMotion);
    }
    this.arena.updateShadows(snapshot.player, snapshot.opponent, this.animTime, !this.reduceMotion);

    const events = this.pendingEvents.splice(0, this.pendingEvents.length);
    for (const event of events) {
      this.effects.handleEvent(event, HIT_ANCHORS);
    }
    this.effects.update(dtSec);

    const comboActive =
      snapshot.phase === 'fighting' &&
      snapshot.player.comboHits >= 2 &&
      snapshot.player.comboExpiresInMs > 0;
    this.effects.setCombo(
      comboActive ? snapshot.player.comboHits : 0,
      snapshot.player.comboMultiplier,
    );

    // 第一人称拳套：每渲染帧独立更新，只读 GloveRuntime 的最新样本（含短时外推），
    // 与识别器是否完成判定、引擎是否进入攻击状态完全无关
    if (this.gloves) this.gloves.update(performance.now(), cameraGloves);
  }

  private applyRestart(snapshot: FightSnapshot): void {
    this.animTime = 0;
    this.pendingEvents = [];
    this.effects.clear();
    if (this.gloves) this.gloves.reset();
    this.rigPlayer.reset(snapshot.player);
    if (this.bag) this.bag.reset();
    if (this.rigOpponent) this.rigOpponent.reset(snapshot.opponent);
  }

  private handleShutdown(): void {
    if (this.cleanedUp) return;
    this.cleanedUp = true;
    for (const unsub of this.unsubscribes) unsub();
    this.unsubscribes = [];
    this.pendingEvents = [];
    if (this.gloves) {
      this.gloves.destroy();
      this.gloves = null;
    }
  }
}
