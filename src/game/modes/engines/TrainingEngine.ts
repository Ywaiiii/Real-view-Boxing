import { BOXING_RULES, PLAYER_NAME } from '../../core/rules';
import type {
  FightOutcome,
  FightSnapshot,
  FightStats,
  FighterId,
  FinishReason,
  GameEvent,
  InputFrame,
  TrainingModeData,
  TrainingQuality,
} from '../../core/types';
import { BoxerActor } from '../boxer';
import { TRAINING_BAG_REBOUND_MS, TRAINING_DURATION_MS } from '../constants';
import type { ModeEngine, ModeEngineOptions, ModeStepResult } from '../types';
import { buildSnapshot, createEmptyStats, normalizePunchSpeed, round2 } from './shared';

const BAG_NAME = 'HEAVY BAG';
/** 擦碰只造成很少的展示性反馈，不计入命中与伤害 */
const GLANCE_DAMAGE = 2;

/**
 * 沙袋训练：限时 30 秒攻击不会还手的重型沙袋。
 * - 每拳开始即计出拳次数，命中瞬间判定：
 *   沙袋回摆中（距上次干净命中不足回摆时长）→ 擦碰 glance：不计命中、重置连击；
 *   回正状态 → 干净命中：直拳 10 / 勾拳 13 × 连击倍率 + 拳速加成；
 * - 拳速取 InputFrame.punchSpeed：CAMERA 为真实 3D 腕速，键盘为按键节奏估算。
 */
export class TrainingEngine implements ModeEngine {
  readonly mode = 'training' as const;

  private readonly difficulty: ModeEngineOptions['difficulty'];
  private readonly player = new BoxerActor({ id: 'player', name: PLAYER_NAME });
  private readonly bag = new BoxerActor({ id: 'opponent', name: BAG_NAME });

  private elapsedMs = 0;
  private phase: 'fighting' | 'finished' = 'fighting';
  private outcome: FightOutcome | null = null;
  private winner: FighterId | null = null;
  private finishReason: FinishReason | null = null;
  private readonly stats: FightStats = createEmptyStats();

  private bagSwingUntilMs = -1;
  private lastQuality: TrainingQuality | null = null;
  private lastSpeed = 0;
  private lastScoreGain = 0;
  private lastEventAtMs = 0;
  private lastEventSerial = 0;
  private bestSpeed = 0;
  private speedSum = 0;
  private speedSamples = 0;
  private activeSpeed = 0;

  private snapshot: FightSnapshot;

  constructor(options: ModeEngineOptions) {
    this.difficulty = options.difficulty;
    this.snapshot = this.buildCurrentSnapshot();
  }

  step(playerInput: InputFrame, dtMs: number): ModeStepResult {
    const events: GameEvent[] = [];
    if (this.phase === 'finished' || dtMs <= 0) {
      return { snapshot: this.snapshot, events };
    }

    const prevElapsed = this.elapsedMs;
    this.elapsedMs = Math.min(TRAINING_DURATION_MS, prevElapsed + dtMs);
    const stepDt = this.elapsedMs - prevElapsed;
    const nowMs = this.elapsedMs;

    this.player.advance(stepDt, nowMs);
    this.bag.advance(stepDt, nowMs);

    if (nowMs < TRAINING_DURATION_MS) {
      const started = this.player.applyInput(playerInput, nowMs);
      if (started) {
        this.stats.punchesThrown += 1;
        this.activeSpeed = normalizePunchSpeed(playerInput.punchSpeed);
        events.push({
          type: 'punchStart',
          by: 'player',
          hand: started.hand,
          kind: started.kind,
          windupMs: started.windupMs,
          totalMs: started.totalMs,
          atMs: nowMs,
          ...(started.actionId !== undefined ? { actionId: started.actionId } : {}),
        });
      }
    }

    const strike = this.player.takePendingHit();
    if (strike) {
      this.resolveStrike(strike.hand, strike.kind, nowMs, events);
    }

    this.player.cleanup();
    this.bag.cleanup();

    if (nowMs >= TRAINING_DURATION_MS) {
      this.finish(events);
    }

    this.snapshot = this.buildCurrentSnapshot();
    return { snapshot: this.snapshot, events };
  }

  getSnapshot(): FightSnapshot {
    return this.snapshot;
  }

  // ---------------------------------------------------------------- internal

  private resolveStrike(
    hand: InputFrame['punches'][number],
    kind: 'straight' | 'hook',
    nowMs: number,
    events: GameEvent[],
  ): void {
    const speed = this.activeSpeed;
    const swinging = nowMs < this.bagSwingUntilMs;

    if (swinging) {
      this.lastQuality = 'glance';
      this.lastSpeed = round2(speed);
      this.lastScoreGain = 0;
      this.lastEventAtMs = nowMs;
      this.lastEventSerial += 1;
      this.player.resetCombo();
      // 擦碰：仅反馈性受击闪光，不算命中、不得分、不重置沙袋回摆
      this.bag.reactHit(nowMs, 90);
      events.push({
        type: 'hit',
        by: 'player',
        target: 'opponent',
        hand,
        kind,
        rawDamage: GLANCE_DAMAGE,
        damage: GLANCE_DAMAGE,
        counter: false,
        comboHits: 1,
        comboMultiplier: 1,
        scoreGain: 0,
        hpAfter: this.bag.hp,
        lethal: false,
        atMs: nowMs,
      });
      return;
    }

    this.stats.punchesLanded += 1;
    const combo = this.player.registerHit(hand, nowMs);
    this.stats.maxCombo = Math.max(this.stats.maxCombo, combo.hits);

    const base = kind === 'hook' ? BOXING_RULES.hook.damage : BOXING_RULES.punch.damage;
    const damage = Math.round(base * combo.multiplier * 10) / 10;
    const speedBonus = Math.round(speed * 4);
    const scoreGain =
      Math.round(BOXING_RULES.score.hitBase * combo.multiplier) + speedBonus;

    this.player.score += scoreGain;
    this.stats.damageDealt = Math.round((this.stats.damageDealt + damage) * 10) / 10;
    this.bagSwingUntilMs = nowMs + TRAINING_BAG_REBOUND_MS;
    this.bag.reactHit(nowMs, 140);

    this.bestSpeed = Math.max(this.bestSpeed, speed);
    this.speedSum += speed;
    this.speedSamples += 1;
    this.lastQuality = 'clean';
    this.lastSpeed = round2(speed);
    this.lastScoreGain = scoreGain;
    this.lastEventAtMs = nowMs;
    this.lastEventSerial += 1;

    // 沙袋不会掉血：hpAfter 保持满值，表现层依据 hit 事件播放受击与回摆
    events.push({
      type: 'hit',
      by: 'player',
      target: 'opponent',
      hand,
      kind,
      rawDamage: base,
      damage,
      counter: false,
      comboHits: combo.hits,
      comboMultiplier: combo.multiplier,
      scoreGain,
      hpAfter: this.bag.hp,
      lethal: false,
      atMs: nowMs,
    });
  }

  private finish(events: GameEvent[]): void {
    this.phase = 'finished';
    this.outcome = 'win';
    this.winner = 'player';
    this.finishReason = 'timeUp';
    events.push({ type: 'timeUp', atMs: this.elapsedMs });
    events.push({
      type: 'fightEnd',
      outcome: 'win',
      winner: 'player',
      reason: 'timeUp',
      atMs: this.elapsedMs,
    });
  }

  private buildCurrentSnapshot(): FightSnapshot {
    const nowMs = this.elapsedMs;
    const avgSpeed = this.speedSamples > 0 ? this.speedSum / this.speedSamples : 0;
    const modeData: TrainingModeData = {
      kind: 'training',
      durationMs: TRAINING_DURATION_MS,
      bagSwingLeftMs: Math.max(0, Math.round(this.bagSwingUntilMs - nowMs)),
      bagReboundMs: TRAINING_BAG_REBOUND_MS,
      punchesThrown: this.stats.punchesThrown,
      punchesLanded: this.stats.punchesLanded,
      bestSpeed: round2(this.bestSpeed),
      avgSpeed: round2(avgSpeed),
      lastSpeed: this.lastSpeed,
      lastQuality: this.lastQuality,
      lastScoreGain: this.lastScoreGain,
      lastEventAtMs: this.lastEventAtMs,
      lastEventSerial: this.lastEventSerial,
    };
    return buildSnapshot({
      mode: 'training',
      modeData,
      difficulty: this.difficulty,
      elapsedMs: nowMs,
      timeLeftMs: TRAINING_DURATION_MS - nowMs,
      roundDurationMs: TRAINING_DURATION_MS,
      player: this.player,
      opponent: this.bag,
      stats: this.stats,
      outcome: this.outcome,
      winner: this.winner,
      finishReason: this.finishReason,
      phase: this.phase,
    });
  }
}

export { BAG_NAME };
