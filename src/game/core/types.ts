export type Side = 'left' | 'right';
export type DodgeDirection = 'left' | 'right' | 'duck';
export type GuardLevel = 'none' | 'half' | 'full';
export type PunchKind = 'straight' | 'hook';
export type Difficulty = 'rookie' | 'contender' | 'champion';
export type InputMode = 'camera' | 'keyboard';
export type FighterId = 'player' | 'opponent';
export type FightOutcome = 'win' | 'lose' | 'draw';
export type FinishReason = 'ko' | 'timeUp' | 'complete';
export type GameModeId = 'classic' | 'training' | 'defense' | 'combo' | 'survival' | 'rhythm';

export type FighterStatus = 'idle' | 'attack' | 'dodge' | 'hitstun' | 'guardBroken' | 'ko';

export interface ComboMove {
  hand: Side;
  kind: PunchKind;
}

export interface InputFrame {
  punches: Side[];
  hooks: Side[];
  dodge: DodgeDirection | null;
  guard: GuardLevel;
  /**
   * 本帧出拳的速度估计（直拳/勾拳共用，单位：躯干长度/秒）。
   * CAMERA 使用识别器输出的真实 3D 腕速；键盘按按键节奏估算；未提供时引擎使用默认值。
   */
  punchSpeed?: number;
  /**
   * 本帧出拳动作对应的识别事件 ID（左右各一，可选）。
   * CAMERA 来源携带识别器生成的唯一动作 ID，用于追溯与去重；键盘来源不提供。
   */
  strikeIds?: Partial<Record<Side, string>>;
}

export type TrainingQuality = 'clean' | 'glance';
export type DefenseResultKind = 'full' | 'half' | 'dodge' | 'hit' | 'guardBreak';
export type RhythmRating = 'perfect' | 'good' | 'miss';

export interface TrainingModeData {
  kind: 'training';
  durationMs: number;
  /** 沙袋回摆剩余时间（ms），0 表示已回正可干净命中 */
  bagSwingLeftMs: number;
  bagReboundMs: number;
  punchesThrown: number;
  punchesLanded: number;
  bestSpeed: number;
  avgSpeed: number;
  lastSpeed: number;
  lastQuality: TrainingQuality | null;
  lastScoreGain: number;
  lastEventAtMs: number;
  lastEventSerial: number;
}

export interface IncomingAttackInfo {
  hand: Side;
  kind: PunchKind;
  /** 0..1 前摇进度 */
  progress: number;
  windupMs: number;
  totalMs: number;
}

export interface DefenseModeData {
  kind: 'defense';
  durationMs: number;
  incoming: IncomingAttackInfo | null;
  streak: number;
  maxStreak: number;
  successes: number;
  fails: number;
  totalAttacks: number;
  blocksFull: number;
  blocksHalf: number;
  dodges: number;
  lastResult: DefenseResultKind | null;
  lastScoreGain: number;
  lastResultAtMs: number;
  lastResultSerial: number;
}

export interface SurvivalModeData {
  kind: 'survival';
  wave: number;
  survivedMs: number;
  incoming: IncomingAttackInfo | null;
  streak: number;
  maxStreak: number;
  successes: number;
  fails: number;
  totalAttacks: number;
  blocksFull: number;
  blocksHalf: number;
  dodges: number;
  lastResult: DefenseResultKind | null;
  lastScoreGain: number;
  lastResultAtMs: number;
  lastResultSerial: number;
}

export interface ComboModeData {
  kind: 'combo';
  /** 当前组合序号（0 起） */
  round: number;
  totalRounds: number;
  sequence: ComboMove[];
  /** 已正确完成的步数 */
  step: number;
  streak: number;
  maxStreak: number;
  mistakes: number;
  combosDone: number;
  lastOutcome: 'correct' | 'wrong' | 'clear' | null;
  lastOutcomeAtMs: number;
  lastOutcomeSerial: number;
}

export interface RhythmCueSnapshot {
  id: number;
  beat: number;
  timeMs: number;
  hand: Side;
  kind: PunchKind;
  state: 'pending' | 'hit' | 'miss';
  rating: RhythmRating | null;
  deltaMs: number;
}

export interface RhythmLastResult {
  rating: RhythmRating;
  hand: Side;
  kind: PunchKind;
  deltaMs: number;
  atMs: number;
  serial: number;
}

export interface RhythmModeData {
  kind: 'rhythm';
  bpm: number;
  beatMs: number;
  beatIndex: number;
  /** 当前拍内进度 0..1 */
  beatPhase: number;
  totalMs: number;
  cues: RhythmCueSnapshot[];
  perfect: number;
  good: number;
  miss: number;
  streak: number;
  maxStreak: number;
  accuracy: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  lastResult: RhythmLastResult | null;
}

export type ModeSnapshotData =
  | { kind: 'classic' }
  | TrainingModeData
  | DefenseModeData
  | SurvivalModeData
  | ComboModeData
  | RhythmModeData;

export interface AttackState {
  hand: Side;
  kind: PunchKind;
  elapsedMs: number;
  hitAtMs: number;
  totalMs: number;
  resolved: boolean;
  /** 来源识别事件的唯一动作 ID（键盘 / AI 来源为空） */
  actionId?: string;
}

export interface DodgeState {
  direction: DodgeDirection;
  elapsedMs: number;
  totalMs: number;
  invulnStartMs: number;
  invulnEndMs: number;
  /** 本次闪避是否已经判定过一次成功躲闪（只计一次分） */
  rewarded: boolean;
}

export interface ComboTracking {
  lastHand: Side | null;
  lastHitAtMs: number;
  hits: number;
}

export interface FighterState {
  id: FighterId;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  state: FighterStatus;
  stateElapsedMs: number;
  stateDurationMs: number;
  guardLevel: GuardLevel;
  attack: AttackState | null;
  dodge: DodgeState | null;
  lastStaminaSpendAtMs: number;
  lastHitAtMs: number;
  combo: ComboTracking;
  pendingPunch: { hand: Side; kind: PunchKind; atMs: number; actionId?: string } | null;
  score: number;
  /** 供 AI 观察玩家出拳节奏，每次开始出拳自增 */
  actionSerial: number;
}

export interface AttackSnapshot {
  hand: Side;
  kind: PunchKind;
  elapsedMs: number;
  hitAtMs: number;
  totalMs: number;
  resolved: boolean;
  /** 0..1 出拳在命中瞬间的伸展进度，可用于表现层 */
  progress: number;
  phase: 'windup' | 'strike' | 'recover';
  /** 来源识别事件的唯一动作 ID（键盘 / AI 来源为空） */
  actionId?: string;
}

export interface DodgeSnapshot {
  direction: DodgeDirection;
  elapsedMs: number;
  totalMs: number;
  invulnerable: boolean;
}

export interface FighterSnapshot {
  id: FighterId;
  name: string;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  state: FighterStatus;
  stateElapsedMs: number;
  stateDurationMs: number;
  guardLevel: GuardLevel;
  attack: AttackSnapshot | null;
  dodge: DodgeSnapshot | null;
  comboHits: number;
  comboMultiplier: number;
  comboExpiresInMs: number;
  hitFlash: number;
  score: number;
}

export interface FightStats {
  punchesThrown: number;
  punchesLanded: number;
  blocks: number;
  dodges: number;
  maxCombo: number;
  damageDealt: number;
  damageTaken: number;
}

export interface FightSnapshot {
  phase: 'fighting' | 'finished';
  elapsedMs: number;
  timeLeftMs: number;
  roundDurationMs: number;
  player: FighterSnapshot;
  opponent: FighterSnapshot;
  playerScore: number;
  opponentScore: number;
  stats: FightStats;
  outcome: FightOutcome | null;
  winner: FighterId | null;
  finishReason: FinishReason | null;
  difficulty: Difficulty;
  /** 当前游戏模式；旧战斗引擎不填时按 classic 处理 */
  mode?: GameModeId;
  /** 模式专属的实时数据（HUD / 结算 / 持久化使用） */
  modeData?: ModeSnapshotData;
}

interface GameEventBase {
  atMs: number;
}

export type GameEvent =
  | (GameEventBase & {
      type: 'punchStart';
      by: FighterId;
      hand: Side;
      kind: PunchKind;
      windupMs: number;
      totalMs: number;
      /** 来源识别事件的唯一动作 ID（键盘 / AI 来源不携带） */
      actionId?: string;
    })
  | (GameEventBase & {
      type: 'hit';
      by: FighterId;
      target: FighterId;
      hand: Side;
      kind: PunchKind;
      rawDamage: number;
      damage: number;
      counter: boolean;
      comboHits: number;
      comboMultiplier: number;
      scoreGain: number;
      hpAfter: number;
      lethal: boolean;
    })
  | (GameEventBase & {
      type: 'block';
      by: FighterId;
      target: FighterId;
      hand: Side;
      guard: Exclude<GuardLevel, 'none'>;
      rawDamage: number;
      damage: number;
      staminaCost: number;
      guardBroken: boolean;
      scoreGain: number;
    })
  | (GameEventBase & {
      type: 'guardBreak';
      target: FighterId;
      by: FighterId;
    })
  | (GameEventBase & {
      type: 'dodge';
      by: FighterId;
      direction: DodgeDirection;
      attacker: FighterId;
      hand: Side;
      scoreGain: number;
    })
  | (GameEventBase & {
      type: 'ko';
      winner: FighterId | null;
      loser: FighterId | null;
    })
  | (GameEventBase & { type: 'timeUp' })
  | (GameEventBase & {
      type: 'fightEnd';
      outcome: FightOutcome;
      winner: FighterId | null;
      reason: FinishReason;
    });
