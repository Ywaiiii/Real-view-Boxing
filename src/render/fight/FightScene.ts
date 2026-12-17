import { Scene } from 'phaser';
import type { FightSnapshot, GameEvent, TrainingModeData } from '../../game/core/types';
import type { GameSession } from '../../game/session/GameSession';
import { Arena } from './Arena';
import { BagRig } from './BagRig';
import { BoxerRig } from './BoxerRig';
import { FightEffects } from './effects';
import { FIGHT_SCENE_KEY, HIT_ANCHORS } from './layout';

export interface FightSceneOptions {
  reduceMotion?: boolean;
}

/**
 * 拳台场景：与引擎解耦，只读取 GameSession 的快照与事件队列。
 * 暂停时仍持续渲染，但角色与特效动画随冻结的 dt 静止；KO 倒地动画在结算后继续播放。
 * TRAINING 模式用重型沙袋（BagRig）替代对手拳手，其余模式复用 BoxerRig。
 */
export class FightScene extends Scene {
  private readonly session: GameSession;
  private readonly reduceMotion: boolean;

  private arena!: Arena;
  private rigPlayer!: BoxerRig;
  private rigOpponent: BoxerRig | null = null;
  private bag: BagRig | null = null;
  private effects!: FightEffects;

  private pendingEvents: GameEvent[] = [];
  private unsubscribes: Array<() => void> = [];
  private lastElapsedMs = 0;
  private animTime = 0;
  private cleanedUp = false;

  constructor(session: GameSession, options: FightSceneOptions = {}) {
    super({ key: FIGHT_SCENE_KEY });
    this.session = session;
    this.reduceMotion = options.reduceMotion ?? false;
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
  }

  private applyRestart(snapshot: FightSnapshot): void {
    this.animTime = 0;
    this.pendingEvents = [];
    this.effects.clear();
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
  }
}
