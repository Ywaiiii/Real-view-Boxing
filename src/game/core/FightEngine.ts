import {
  BOXING_RULES,
  DIFFICULTY_PROFILES,
  PLAYER_NAME,
  SIM_STEP_MS,
  type DifficultyProfile,
} from './rules';
import type {
  AttackSnapshot,
  AttackState,
  Difficulty,
  DodgeDirection,
  DodgeSnapshot,
  DodgeState,
  FightOutcome,
  FightSnapshot,
  FightStats,
  FighterId,
  FighterSnapshot,
  FighterState,
  FighterStatus,
  FinishReason,
  GameEvent,
  GuardLevel,
  InputFrame,
  PunchKind,
  Side,
} from './types';

export interface FightEngineOptions {
  difficulty: Difficulty;
}

export interface FightInputs {
  player: InputFrame;
  opponent: InputFrame;
}

export interface StepResult {
  events: GameEvent[];
  snapshot: FightSnapshot;
}

const OTHER: Record<FighterId, FighterId> = { player: 'opponent', opponent: 'player' };
const HIT_FLASH_MS = 180;
const STRIKE_PHASE_MS = 100;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function createFighter(id: FighterId): FighterState {
  return {
    id,
    hp: BOXING_RULES.maxHp,
    maxHp: BOXING_RULES.maxHp,
    stamina: BOXING_RULES.maxStamina,
    maxStamina: BOXING_RULES.maxStamina,
    state: 'idle',
    stateElapsedMs: 0,
    stateDurationMs: 0,
    guardLevel: 'none',
    attack: null,
    dodge: null,
    lastStaminaSpendAtMs: 0,
    lastHitAtMs: -1_000_000,
    combo: { lastHand: null, lastHitAtMs: -1_000_000, hits: 0 },
    pendingPunch: null,
    score: 0,
    actionSerial: 0,
  };
}

function createStats(): FightStats {
  return {
    punchesThrown: 0,
    punchesLanded: 0,
    blocks: 0,
    dodges: 0,
    maxCombo: 0,
    damageDealt: 0,
    damageTaken: 0,
  };
}

/**
 * 纯逻辑拳击战斗引擎。
 * - 固定步长推进；给定相同的初始状态与输入序列，结果完全确定。
 * - 不依赖 React / Phaser / DOM，AI 也必须通过 InputFrame 驱动。
 */
export class FightEngine {
  readonly difficulty: Difficulty;
  readonly profile: DifficultyProfile;

  private readonly fighters: Record<FighterId, FighterState>;
  private stats: FightStats;
  private elapsedMs = 0;
  private phase: 'fighting' | 'finished' = 'fighting';
  private outcome: FightOutcome | null = null;
  private winner: FighterId | null = null;
  private finishReason: FinishReason | null = null;

  constructor(options: FightEngineOptions) {
    this.difficulty = options.difficulty;
    this.profile = DIFFICULTY_PROFILES[options.difficulty];
    this.fighters = {
      player: createFighter('player'),
      opponent: createFighter('opponent'),
    };
    this.stats = createStats();
  }

  step(inputs: FightInputs, dtMs: number = SIM_STEP_MS): StepResult {
    const events: GameEvent[] = [];
    if (this.phase === 'finished') {
      return { events, snapshot: this.getSnapshot() };
    }

    const prev = this.elapsedMs;
    const next = Math.min(BOXING_RULES.roundDurationMs, prev + dtMs);
    const stepDt = next - prev;
    if (stepDt <= 0) {
      return { events, snapshot: this.getSnapshot() };
    }
    this.elapsedMs = next;

    this.advanceTimers(this.fighters.player, stepDt, next);
    this.advanceTimers(this.fighters.opponent, stepDt, next);

    if (next < BOXING_RULES.roundDurationMs) {
      this.applyInput(this.fighters.player, inputs.player, next, events);
      this.applyInput(this.fighters.opponent, inputs.opponent, next, events);
    }

    this.resolveAttacks(next, events);
    this.cleanupActions();
    this.markKnockouts();
    this.finalizeIfNeeded(next, events);

    return { events, snapshot: this.getSnapshot() };
  }

  getSnapshot(): FightSnapshot {
    const now = this.elapsedMs;
    const player = this.fighters.player;
    const opponent = this.fighters.opponent;
    return {
      phase: this.phase,
      elapsedMs: now,
      timeLeftMs: Math.max(0, BOXING_RULES.roundDurationMs - now),
      roundDurationMs: BOXING_RULES.roundDurationMs,
      player: this.toFighterSnapshot(player, PLAYER_NAME, now),
      opponent: this.toFighterSnapshot(opponent, this.profile.opponentName, now),
      playerScore: player.score,
      opponentScore: opponent.score,
      stats: { ...this.stats },
      outcome: this.outcome,
      winner: this.winner,
      finishReason: this.finishReason,
      difficulty: this.difficulty,
    };
  }

  // ---------------------------------------------------------------- timers

  private advanceTimers(fighter: FighterState, dtMs: number, nowMs: number): void {
    if (fighter.state !== 'ko') {
      const sinceSpend = nowMs - fighter.lastStaminaSpendAtMs;
      if (sinceSpend >= BOXING_RULES.staminaRegenDelayMs) {
        const regen = (BOXING_RULES.staminaRegenPerSec * dtMs) / 1000;
        fighter.stamina = Math.min(fighter.maxStamina, fighter.stamina + regen);
      }
    }

    if (fighter.state === 'attack' && fighter.attack) {
      fighter.attack.elapsedMs += dtMs;
    } else if (fighter.state === 'dodge' && fighter.dodge) {
      fighter.dodge.elapsedMs += dtMs;
    } else if (fighter.state === 'hitstun' || fighter.state === 'guardBroken') {
      fighter.stateElapsedMs += dtMs;
      if (fighter.stateElapsedMs >= fighter.stateDurationMs) {
        fighter.state = 'idle';
        fighter.stateElapsedMs = 0;
        fighter.stateDurationMs = 0;
      }
    }
  }

  // ---------------------------------------------------------------- inputs

  private applyInput(
    fighter: FighterState,
    input: InputFrame,
    nowMs: number,
    events: GameEvent[],
  ): void {
    if (fighter.state === 'ko') return;

    if (fighter.state === 'guardBroken') {
      fighter.guardLevel = 'none';
      fighter.pendingPunch = null;
      return;
    }

    fighter.guardLevel = input.guard;

    if (fighter.pendingPunch && nowMs - fighter.pendingPunch.atMs > BOXING_RULES.punch.bufferMs) {
      fighter.pendingPunch = null;
    }
    if (input.hooks.length > 0) {
      const hand = input.hooks[input.hooks.length - 1];
      if (hand) {
        fighter.pendingPunch = {
          hand,
          kind: 'hook',
          atMs: nowMs,
          actionId: input.strikeIds?.[hand],
        };
      }
    } else if (input.punches.length > 0) {
      const hand = input.punches[input.punches.length - 1];
      if (hand) {
        fighter.pendingPunch = {
          hand,
          kind: 'straight',
          atMs: nowMs,
          actionId: input.strikeIds?.[hand],
        };
      }
    }

    if (fighter.state !== 'idle') return;

    if (fighter.pendingPunch) {
      const { hand, kind, actionId } = fighter.pendingPunch;
      fighter.pendingPunch = null;
      const rule = kind === 'hook' ? BOXING_RULES.hook : BOXING_RULES.punch;
      if (fighter.stamina >= rule.staminaCost) {
        this.startAttack(fighter, hand, kind, nowMs, events, actionId);
        return;
      }
    }

    if (input.dodge && fighter.stamina >= BOXING_RULES.dodge.staminaCost) {
      this.startDodge(fighter, input.dodge, nowMs);
    }
  }

  private startAttack(
    fighter: FighterState,
    hand: Side,
    kind: PunchKind,
    nowMs: number,
    events: GameEvent[],
    actionId?: string,
  ): void {
    const rule = kind === 'hook' ? BOXING_RULES.hook : BOXING_RULES.punch;
    const windupMs = fighter.id === 'player' ? rule.playerWindupMs : this.profile.windupMs;
    const totalMs = windupMs + rule.recoveryMs;
    const attack: AttackState = {
      hand,
      kind,
      elapsedMs: 0,
      hitAtMs: windupMs,
      totalMs,
      resolved: false,
      ...(actionId !== undefined ? { actionId } : {}),
    };

    fighter.state = 'attack';
    fighter.stateElapsedMs = 0;
    fighter.stateDurationMs = totalMs;
    fighter.attack = attack;
    fighter.dodge = null;
    fighter.stamina = Math.max(0, fighter.stamina - rule.staminaCost);
    fighter.lastStaminaSpendAtMs = nowMs;
    fighter.actionSerial += 1;

    if (fighter.id === 'player') {
      this.stats.punchesThrown += 1;
    }

    events.push({
      type: 'punchStart',
      by: fighter.id,
      hand,
      kind,
      windupMs,
      totalMs,
      atMs: nowMs,
      ...(actionId !== undefined ? { actionId } : {}),
    });
  }

  private startDodge(fighter: FighterState, direction: DodgeDirection, nowMs: number): void {
    const dodge: DodgeState = {
      direction,
      elapsedMs: 0,
      totalMs: BOXING_RULES.dodge.totalMs,
      invulnStartMs: BOXING_RULES.dodge.invulnStartMs,
      invulnEndMs: BOXING_RULES.dodge.invulnEndMs,
      rewarded: false,
    };

    fighter.state = 'dodge';
    fighter.stateElapsedMs = 0;
    fighter.stateDurationMs = dodge.totalMs;
    fighter.dodge = dodge;
    fighter.attack = null;
    fighter.pendingPunch = null;
    fighter.stamina = Math.max(0, fighter.stamina - BOXING_RULES.dodge.staminaCost);
    fighter.lastStaminaSpendAtMs = nowMs;
  }

  // ---------------------------------------------------------------- attacks

  private resolveAttacks(nowMs: number, events: GameEvent[]): void {
    interface PendingHit {
      attacker: FighterState;
      defender: FighterState;
      hand: Side;
      kind: PunchKind;
      counter: boolean;
    }

    const pending: PendingHit[] = [];
    const pairs: Array<[FighterId, FighterId]> = [
      ['player', 'opponent'],
      ['opponent', 'player'],
    ];

    for (const [attackerId, defenderId] of pairs) {
      const attacker = this.fighters[attackerId];
      const defender = this.fighters[defenderId];
      const attack = attacker.attack;
      if (
        attacker.state === 'attack' &&
        attack &&
        !attack.resolved &&
        attack.elapsedMs >= attack.hitAtMs
      ) {
        pending.push({
          attacker,
          defender,
          hand: attack.hand,
          kind: attack.kind,
          counter: defender.state === 'attack' && defender.attack !== null && !defender.attack.resolved,
        });
      }
    }

    for (const hit of pending) {
      if (hit.attacker.attack) hit.attacker.attack.resolved = true;
    }

    for (const hit of pending) {
      this.applyAttackHit(hit.attacker, hit.defender, hit.hand, hit.kind, hit.counter, nowMs, events);
    }
  }

  private applyAttackHit(
    attacker: FighterState,
    defender: FighterState,
    hand: Side,
    kind: PunchKind,
    counter: boolean,
    nowMs: number,
    events: GameEvent[],
  ): void {
    const punch = BOXING_RULES.punch;
    const attackRule = kind === 'hook' ? BOXING_RULES.hook : punch;

    // 连击：窗口内且左右手交替才算连续连击，同手命中重置为第 1 击
    const alternates =
      attacker.combo.lastHand !== null &&
      attacker.combo.lastHand !== hand &&
      nowMs - attacker.combo.lastHitAtMs <= punch.comboWindowMs &&
      attacker.combo.hits > 0;
    const comboHits = alternates ? attacker.combo.hits + 1 : 1;
    const comboMultiplier = 1 + Math.min(punch.comboMaxBonus, punch.comboStepBonus * (comboHits - 1));
    const counterMultiplier = counter ? punch.counterMultiplier : 1;
    const totalMultiplier = comboMultiplier * counterMultiplier;
    const rawDamage = round1(attackRule.damage * totalMultiplier);

    // 1) 闪避无敌
    const dodge = defender.dodge;
    if (
      defender.state === 'dodge' &&
      dodge &&
      dodge.elapsedMs >= dodge.invulnStartMs &&
      dodge.elapsedMs <= dodge.invulnEndMs
    ) {
      let scoreGain = 0;
      if (!dodge.rewarded) {
        dodge.rewarded = true;
        scoreGain = BOXING_RULES.dodge.score;
        defender.score += scoreGain;
        if (defender.id === 'player') {
          this.stats.dodges += 1;
        }
      }
      events.push({
        type: 'dodge',
        by: defender.id,
        direction: dodge.direction,
        attacker: attacker.id,
        hand,
        scoreGain,
        atMs: nowMs,
      });
      return;
    }

    // 2) 格挡（仅待机状态且按住防守时生效）
    if (defender.state === 'idle' && defender.guardLevel !== 'none') {
      const guard = defender.guardLevel;
      const rule = BOXING_RULES.guard[guard];
      const staminaCost = rule.staminaCost;

      if (defender.stamina >= staminaCost) {
        defender.stamina = Math.max(0, defender.stamina - staminaCost);
        defender.lastStaminaSpendAtMs = nowMs;
        const damage = round1(rawDamage * rule.damageMultiplier);
        defender.hp = Math.max(0, round1(defender.hp - damage));
        defender.lastHitAtMs = nowMs;
        const scoreGain = BOXING_RULES.guard.blockScore;
        defender.score += scoreGain;
        if (defender.id === 'player') {
          this.stats.blocks += 1;
          this.stats.damageTaken = round1(this.stats.damageTaken + damage);
        }
        events.push({
          type: 'block',
          by: attacker.id,
          target: defender.id,
          hand,
          guard,
          rawDamage,
          damage,
          staminaCost,
          guardBroken: false,
          scoreGain,
          atMs: nowMs,
        });
        if (defender.hp <= 0) {
          this.knockOutFighter(defender);
        }
        return;
      }

      // 体力不足以支付格挡消耗 → 破防
      const damage = round1(rawDamage * BOXING_RULES.guard.guardBreakDamageMultiplier);
      defender.stamina = 0;
      defender.lastStaminaSpendAtMs = nowMs;
      defender.hp = Math.max(0, round1(defender.hp - damage));
      defender.lastHitAtMs = nowMs;
      defender.state = 'guardBroken';
      defender.stateElapsedMs = 0;
      defender.stateDurationMs = BOXING_RULES.guard.guardBreakStunMs;
      defender.attack = null;
      defender.dodge = null;
      defender.pendingPunch = null;
      defender.guardLevel = 'none';
      if (defender.id === 'player') {
        this.stats.damageTaken = round1(this.stats.damageTaken + damage);
      }
      events.push({
        type: 'block',
        by: attacker.id,
        target: defender.id,
        hand,
        guard,
        rawDamage,
        damage,
        staminaCost,
        guardBroken: true,
        scoreGain: 0,
        atMs: nowMs,
      });
      events.push({
        type: 'guardBreak',
        target: defender.id,
        by: attacker.id,
        atMs: nowMs,
      });
      if (defender.hp <= 0) {
        this.knockOutFighter(defender);
      }
      return;
    }

    // 3) 干净命中
    defender.hp = Math.max(0, round1(defender.hp - rawDamage));
    defender.lastHitAtMs = nowMs;
    defender.attack = null;
    defender.dodge = null;
    defender.pendingPunch = null;

    const lethal = defender.hp <= 0;
    if (lethal) {
      this.knockOutFighter(defender);
    } else {
      defender.state = 'hitstun';
      defender.stateElapsedMs = 0;
      defender.stateDurationMs = BOXING_RULES.hitstunMs;
    }

    attacker.combo = {
      lastHand: hand,
      lastHitAtMs: nowMs,
      hits: comboHits,
    };

    const scoreGain =
      Math.round(BOXING_RULES.score.hitBase * totalMultiplier) +
      (counter ? punch.counterBonusScore : 0);
    attacker.score += scoreGain;

    if (attacker.id === 'player') {
      this.stats.punchesLanded += 1;
      this.stats.damageDealt = round1(this.stats.damageDealt + rawDamage);
      this.stats.maxCombo = Math.max(this.stats.maxCombo, comboHits);
    }
    if (defender.id === 'player') {
      this.stats.damageTaken = round1(this.stats.damageTaken + rawDamage);
    }

    events.push({
      type: 'hit',
      by: attacker.id,
      target: defender.id,
      hand,
      kind,
      rawDamage,
      damage: rawDamage,
      counter,
      comboHits,
      comboMultiplier,
      scoreGain,
      hpAfter: defender.hp,
      lethal,
      atMs: nowMs,
    });
  }

  private knockOutFighter(fighter: FighterState): void {
    fighter.hp = 0;
    fighter.state = 'ko';
    fighter.stateElapsedMs = 0;
    fighter.stateDurationMs = 0;
    fighter.attack = null;
    fighter.dodge = null;
    fighter.pendingPunch = null;
    fighter.guardLevel = 'none';
  }

  private cleanupActions(): void {
    for (const fighter of [this.fighters.player, this.fighters.opponent]) {
      if (fighter.state === 'attack' && fighter.attack) {
        if (fighter.attack.elapsedMs >= fighter.attack.totalMs) {
          fighter.state = 'idle';
          fighter.attack = null;
          fighter.stateElapsedMs = 0;
          fighter.stateDurationMs = 0;
        }
      } else if (fighter.state === 'dodge' && fighter.dodge) {
        if (fighter.dodge.elapsedMs >= fighter.dodge.totalMs) {
          fighter.state = 'idle';
          fighter.dodge = null;
          fighter.stateElapsedMs = 0;
          fighter.stateDurationMs = 0;
        }
      }
    }
  }

  private markKnockouts(): void {
    for (const fighter of [this.fighters.player, this.fighters.opponent]) {
      if (fighter.hp <= 0 && fighter.state !== 'ko') {
        this.knockOutFighter(fighter);
      }
    }
  }

  // ---------------------------------------------------------------- finish

  private finalizeIfNeeded(nowMs: number, events: GameEvent[]): void {
    const player = this.fighters.player;
    const opponent = this.fighters.opponent;
    const playerDead = player.hp <= 0;
    const opponentDead = opponent.hp <= 0;

    if (playerDead || opponentDead) {
      let winner: FighterId | null = null;
      if (!playerDead && opponentDead) winner = 'player';
      if (playerDead && !opponentDead) winner = 'opponent';
      const loser: FighterId | null = winner ? OTHER[winner] : null;

      events.push({ type: 'ko', winner, loser, atMs: nowMs });
      if (winner) {
        this.fighters[winner].score += BOXING_RULES.score.koBonus;
      }
      this.finish(winner, 'ko', nowMs, events);
      return;
    }

    if (this.elapsedMs >= BOXING_RULES.roundDurationMs) {
      events.push({ type: 'timeUp', atMs: nowMs });
      let winner: FighterId | null = null;
      if (player.hp > opponent.hp) {
        winner = 'player';
      } else if (opponent.hp > player.hp) {
        winner = 'opponent';
      } else if (player.score > opponent.score) {
        winner = 'player';
      } else if (opponent.score > player.score) {
        winner = 'opponent';
      }

      if (winner) {
        this.fighters[winner].score += BOXING_RULES.score.timeWinBonus;
      }
      this.finish(winner, 'timeUp', nowMs, events);
    }
  }

  private finish(winner: FighterId | null, reason: FinishReason, nowMs: number, events: GameEvent[]): void {
    if (this.phase === 'finished') return;
    this.phase = 'finished';
    this.winner = winner;
    this.finishReason = reason;
    this.outcome = winner === 'player' ? 'win' : winner === 'opponent' ? 'lose' : 'draw';

    // 结束后冻结输入相关状态
    for (const fighter of [this.fighters.player, this.fighters.opponent]) {
      fighter.pendingPunch = null;
      fighter.guardLevel = 'none';
    }

    events.push({
      type: 'fightEnd',
      outcome: this.outcome,
      winner,
      reason,
      atMs: nowMs,
    });
  }

  // ---------------------------------------------------------------- snapshot

  private toFighterSnapshot(fighter: FighterState, name: string, nowMs: number): FighterSnapshot {
    const effectiveGuard: GuardLevel = fighter.state === 'idle' ? fighter.guardLevel : 'none';
    const comboActive =
      fighter.combo.hits > 0 &&
      fighter.combo.lastHitAtMs >= 0 &&
      nowMs - fighter.combo.lastHitAtMs <= BOXING_RULES.punch.comboWindowMs;

    let attack: AttackSnapshot | null = null;
    if (fighter.attack) {
      const a = fighter.attack;
      const phase: AttackSnapshot['phase'] =
        a.elapsedMs < a.hitAtMs ? 'windup' : a.elapsedMs < a.hitAtMs + STRIKE_PHASE_MS ? 'strike' : 'recover';
      attack = {
        hand: a.hand,
        kind: a.kind,
        elapsedMs: a.elapsedMs,
        hitAtMs: a.hitAtMs,
        totalMs: a.totalMs,
        resolved: a.resolved,
        progress: clamp(a.elapsedMs / Math.max(1, a.hitAtMs), 0, 1),
        phase,
        ...(a.actionId !== undefined ? { actionId: a.actionId } : {}),
      };
    }

    let dodge: DodgeSnapshot | null = null;
    if (fighter.dodge) {
      const d = fighter.dodge;
      dodge = {
        direction: d.direction,
        elapsedMs: d.elapsedMs,
        totalMs: d.totalMs,
        invulnerable: d.elapsedMs >= d.invulnStartMs && d.elapsedMs <= d.invulnEndMs,
      };
    }

    const stateDurationMs =
      fighter.state === 'attack' && fighter.attack
        ? fighter.attack.totalMs
        : fighter.state === 'dodge' && fighter.dodge
          ? fighter.dodge.totalMs
          : fighter.stateDurationMs;

    const hitFlash = clamp(1 - (nowMs - fighter.lastHitAtMs) / HIT_FLASH_MS, 0, 1);

    return {
      id: fighter.id,
      name,
      hp: fighter.hp,
      maxHp: fighter.maxHp,
      stamina: fighter.stamina,
      maxStamina: fighter.maxStamina,
      state: fighter.state as FighterStatus,
      stateElapsedMs: fighter.stateElapsedMs,
      stateDurationMs,
      guardLevel: effectiveGuard,
      attack,
      dodge,
      comboHits: comboActive ? fighter.combo.hits : 0,
      comboMultiplier: comboActive
        ? 1 + Math.min(BOXING_RULES.punch.comboMaxBonus, BOXING_RULES.punch.comboStepBonus * (fighter.combo.hits - 1))
        : 1,
      comboExpiresInMs: comboActive
        ? Math.max(0, fighter.combo.lastHitAtMs + BOXING_RULES.punch.comboWindowMs - nowMs)
        : 0,
      hitFlash,
      score: fighter.score,
    };
  }
}
