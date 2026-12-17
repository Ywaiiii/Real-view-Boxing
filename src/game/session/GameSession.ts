import { SIM_STEP_MS } from '../core/rules';
import type { Difficulty, FightSnapshot, GameEvent, GameModeId, InputMode } from '../core/types';
import { InputRouter } from '../input/InputRouter';
import { KeyboardInputSource } from '../input/KeyboardInputSource';
import type { InputSource } from '../input/types';
import { createModeEngine } from '../modes';
import type { ModeEngine } from '../modes';
import { randomSeed } from '../../shared/rng';

export type SessionStatus = 'running' | 'paused' | 'finished';

export interface GameSessionOptions {
  /** 游戏模式，缺省为经典对战 */
  mode?: GameModeId;
  difficulty: Difficulty;
  /** 期望的初始输入模式；若对应输入源未注册则回退键盘 */
  inputMode?: InputMode;
  /** 可选的视觉输入源（CameraInputSource）；提供后可在 inputMode === 'camera' 下用真实动作事件驱动玩家 */
  cameraSource?: InputSource;
  seed?: number;
}

const MAX_STEPS_PER_FRAME = 5;
const MAX_FRAME_DT_MS = 100;

/**
 * 对局会话：用独立 rAF 累加器以固定 60Hz 推进所选模式的引擎。
 * 与 React / Phaser 解耦：页面与场景只读取快照、订阅事件，不反向修改引擎。
 * 所有模式共用同一套输入接口（InputRouter 产出的 InputFrame）与快照/事件输出协议。
 */
export class GameSession {
  private readonly mode: GameModeId;
  private readonly difficulty: Difficulty;
  private readonly seedBase: number;
  private readonly router: InputRouter;

  private engine: ModeEngine;
  private latestSnapshot: FightSnapshot;

  private status: SessionStatus = 'running';
  private finished = false;
  private destroyed = false;
  private restartCount = 0;
  private inputMode: InputMode = 'keyboard';

  private rafId: number | null = null;
  private lastTs: number | null = null;
  private accumulator = 0;

  private readonly snapshotListeners = new Set<(snapshot: FightSnapshot) => void>();
  private readonly eventListeners = new Set<(event: GameEvent) => void>();
  private readonly statusListeners = new Set<(status: SessionStatus) => void>();
  private readonly inputModeListeners = new Set<(mode: InputMode) => void>();

  constructor(options: GameSessionOptions) {
    this.mode = options.mode ?? 'classic';
    this.difficulty = options.difficulty;
    this.seedBase = options.seed ?? randomSeed();

    this.router = new InputRouter('keyboard', {
      onModeChange: (mode) => {
        this.inputMode = mode;
        for (const listener of this.inputModeListeners) listener(mode);
      },
    });
    this.router.register(
      new KeyboardInputSource({
        onActivity: () => {
          // CAMERA 模式下任何键盘战斗操作都会切到键盘并标记 KEYBOARD ASSIST
          if (this.router.getMode() !== 'keyboard') {
            this.router.setMode('keyboard');
          }
        },
      }),
    );
    if (options.cameraSource && options.cameraSource.kind === 'camera') {
      this.router.register(options.cameraSource);
    }
    const desiredMode = options.inputMode ?? 'keyboard';
    if (desiredMode !== 'keyboard' && this.router.hasSource(desiredMode)) {
      this.router.setMode(desiredMode);
    }
    this.inputMode = this.router.getMode();

    this.engine = this.createEngine();
    this.latestSnapshot = this.engine.getSnapshot();

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  start(): void {
    if (this.destroyed || this.finished) return;
    this.schedule();
  }

  pause(): void {
    if (this.status !== 'running' || this.finished) return;
    this.setStatus('paused');
  }

  resume(): void {
    if (this.status !== 'paused' || this.finished) return;
    this.lastTs = null;
    this.accumulator = 0;
    this.router.setEnabled(true);
    this.status = 'running';
    this.notifyStatus();
    this.schedule();
  }

  restart(): void {
    if (this.destroyed) return;
    this.cancelFrame();
    this.restartCount += 1;
    this.finished = false;
    this.engine = this.createEngine();
    this.latestSnapshot = this.engine.getSnapshot();
    this.accumulator = 0;
    this.lastTs = null;
    this.router.resetAll();
    this.router.setEnabled(true);
    this.status = 'running';
    this.notifyStatus();
    this.notifySnapshot();
    this.schedule();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelFrame();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.router.dispose();
    this.snapshotListeners.clear();
    this.eventListeners.clear();
    this.statusListeners.clear();
    this.inputModeListeners.clear();
  }

  getSnapshot(): FightSnapshot {
    return this.latestSnapshot;
  }

  getStatus(): SessionStatus {
    return this.status;
  }

  getInputMode(): InputMode {
    return this.inputMode;
  }

  getMode(): GameModeId {
    return this.mode;
  }

  subscribe(listener: (snapshot: FightSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  onEvent(listener: (event: GameEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onStatusChange(listener: (status: SessionStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  onInputModeChange(listener: (mode: InputMode) => void): () => void {
    this.inputModeListeners.add(listener);
    return () => this.inputModeListeners.delete(listener);
  }

  // ---------------------------------------------------------------- internal

  private createEngine(): ModeEngine {
    return createModeEngine({
      mode: this.mode,
      difficulty: this.difficulty,
      seed: (this.seedBase + this.restartCount * 7919) >>> 0,
    });
  }

  private schedule(): void {
    if (this.destroyed || this.rafId !== null || this.status !== 'running' || this.finished) return;
    this.rafId = requestAnimationFrame(this.frame);
  }

  private cancelFrame(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly frame = (ts: number): void => {
    this.rafId = null;
    if (this.destroyed || this.status !== 'running') return;

    if (this.lastTs === null) {
      this.lastTs = ts;
    }
    let dt = ts - this.lastTs;
    this.lastTs = ts;
    if (dt < 0) dt = 0;
    if (dt > MAX_FRAME_DT_MS) dt = MAX_FRAME_DT_MS;
    this.accumulator += dt;

    let steps = 0;
    while (
      this.accumulator >= SIM_STEP_MS &&
      steps < MAX_STEPS_PER_FRAME &&
      this.status === 'running' &&
      !this.finished
    ) {
      this.stepOnce();
      this.accumulator -= SIM_STEP_MS;
      steps += 1;
    }
    if (steps === MAX_STEPS_PER_FRAME) {
      this.accumulator = Math.min(this.accumulator, SIM_STEP_MS);
    }

    if (this.status === 'running' && !this.finished) {
      this.schedule();
    }
  };

  private stepOnce(): void {
    const playerFrame = this.router.poll();
    const result = this.engine.step(playerFrame, SIM_STEP_MS);

    this.latestSnapshot = result.snapshot;

    for (const event of result.events) {
      if (event.type === 'fightEnd') {
        this.finished = true;
      }
      for (const listener of this.eventListeners) listener(event);
    }

    if (result.snapshot.phase === 'finished') {
      this.finished = true;
    }

    this.notifySnapshot();

    if (this.finished) {
      this.setStatus('finished');
    }
  }

  private setStatus(status: SessionStatus): void {
    if (this.status === status) return;
    this.status = status;
    if (status !== 'running') {
      this.cancelFrame();
      this.accumulator = 0;
    }
    this.router.setEnabled(status === 'running');
    this.notifyStatus();
  }

  private notifySnapshot(): void {
    for (const listener of this.snapshotListeners) listener(this.latestSnapshot);
  }

  private notifyStatus(): void {
    for (const listener of this.statusListeners) listener(this.status);
  }

  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.pause();
    }
  };
}
