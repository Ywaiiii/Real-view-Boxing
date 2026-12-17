import {
  RHYTHM_BEAT_MS,
  RHYTHM_CUE_STRIDE,
  RHYTHM_FIRST_CUE_BEAT,
  RHYTHM_TOTAL_BEATS,
} from '../game/modes/constants';

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

const BEAT_SEC = RHYTHM_BEAT_MS / 1000;
const SCHEDULE_AHEAD_SEC = 0.25;
const LEAD_IN_SEC = 0.08;
const TICK_MS = 60;

/**
 * 节奏模式程序化伴奏：100 BPM 的鼓点 + 拍点提示音，全部由 Web Audio 实时合成。
 * 以 AudioContext 自身时钟排程（lookahead 25ms），暂停时上下文挂起、时间自然冻结，
 * 恢复后节拍从原位置继续，与冻结的引擎计时保持对齐；音频不可用时全程静默。
 */
export class RhythmMusic {
  private readonly volume: number;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private disposed = false;
  private suspendedByPause = false;

  private armed = false;
  private startCtxTime = 0;
  private nextBeat = 0;
  private timer: number | null = null;

  constructor(volume = 0.32) {
    this.volume = volume;
  }

  get state(): 'uninitialized' | 'running' | 'suspended' | 'unsupported' | 'closed' {
    if (this.disposed) return 'closed';
    if (!this.ctx) return resolveAudioContextCtor() ? 'uninitialized' : 'unsupported';
    return this.ctx.state === 'running' ? 'running' : 'suspended';
  }

  /** 在用户手势中调用：创建 / 唤醒音频上下文 */
  unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended' && !this.suspendedByPause) {
      try {
        const resuming = ctx.resume() as Promise<void> | undefined;
        if (resuming && typeof resuming.catch === 'function') resuming.catch(() => {});
      } catch {
        // 忽略解锁失败：保持静音
      }
    }
    this.ensureTimer();
  }

  /** 从第 0 拍开始播放节拍循环（重复调用等价于重新开始） */
  start(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    this.armed = true;
    this.nextBeat = 0;
    this.startCtxTime = ctx ? ctx.currentTime + LEAD_IN_SEC : 0;
    this.ensureTimer();
  }

  stop(): void {
    this.armed = false;
    this.nextBeat = 0;
    this.clearTimer();
  }

  suspend(): void {
    if (this.disposed) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.suspendedByPause = true;
    try {
      const suspending = ctx.suspend() as Promise<void> | undefined;
      if (suspending && typeof suspending.catch === 'function') suspending.catch(() => {});
    } catch {
      // 挂起失败不影响暂停语义
    }
  }

  resume(): void {
    if (this.disposed || !this.suspendedByPause) return;
    this.suspendedByPause = false;
    this.unlock();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.armed = false;
    this.suspendedByPause = false;
    this.clearTimer();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    if (!ctx) return;
    try {
      void ctx.close().catch(() => {});
    } catch {
      // 已关闭的上下文再次 close 会抛错，忽略
    }
  }

  // ---------------------------------------------------------------- internal

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.volume;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.noiseBuffer = this.createNoise(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoise(ctx: AudioContext): AudioBuffer | null {
    try {
      const length = Math.max(1, Math.floor(ctx.sampleRate * 0.2));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      return buffer;
    } catch {
      return null;
    }
  }

  private ensureTimer(): void {
    if (this.timer !== null || this.disposed) return;
    if (typeof window === 'undefined') return;
    this.timer = window.setInterval(() => this.pump(), TICK_MS);
  }

  private clearTimer(): void {
    if (this.timer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.timer);
    }
    this.timer = null;
  }

  private pump(): void {
    if (this.disposed || !this.armed) return;
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || ctx.state !== 'running') return;

    try {
      const horizon = ctx.currentTime + SCHEDULE_AHEAD_SEC;
      while (
        this.nextBeat < RHYTHM_TOTAL_BEATS &&
        this.startCtxTime + this.nextBeat * BEAT_SEC <= horizon
      ) {
        const at = this.startCtxTime + this.nextBeat * BEAT_SEC;
        if (at >= ctx.currentTime - 0.04) {
          this.scheduleBeat(ctx, master, at, this.nextBeat);
        }
        this.nextBeat += 1;
      }
    } catch {
      // 调度失败时保持静音，不影响对局
    }
  }

  private scheduleBeat(ctx: AudioContext, out: GainNode, at: number, beat: number): void {
    const barStart = beat % 4 === 0;
    const isCueBeat =
      beat >= RHYTHM_FIRST_CUE_BEAT &&
      beat <= RHYTHM_TOTAL_BEATS - 2 &&
      (beat - RHYTHM_FIRST_CUE_BEAT) % RHYTHM_CUE_STRIDE === 0;

    // 底鼓
    this.tone(ctx, out, {
      type: 'sine',
      freq: barStart ? 132 : 108,
      endFreq: barStart ? 44 : 52,
      at,
      duration: barStart ? 0.2 : 0.13,
      gain: barStart ? 0.62 : 0.4,
      attack: 0.003,
    });
    // 踩镲
    this.noise(ctx, out, {
      at,
      duration: 0.035,
      gain: barStart ? 0.12 : 0.08,
      freq: 7200,
      attack: 0.002,
    });
    if (barStart) {
      // 小节低音
      this.tone(ctx, out, {
        type: 'triangle',
        freq: 110,
        endFreq: 82,
        at,
        duration: 0.34,
        gain: 0.22,
      });
    }
    if (isCueBeat) {
      // 拍点提示音：提示玩家在这一拍完成出拳
      this.tone(ctx, out, {
        type: 'triangle',
        freq: barStart ? 1320 : 990,
        at,
        duration: 0.09,
        gain: 0.18,
        attack: 0.003,
      });
    }
  }

  private tone(
    ctx: AudioContext,
    out: GainNode,
    options: {
      type: OscillatorType;
      freq: number;
      endFreq?: number;
      at: number;
      duration: number;
      gain: number;
      attack?: number;
    },
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const end = options.at + options.duration;
    const attack = options.attack ?? 0.006;
    osc.type = options.type;
    osc.frequency.setValueAtTime(Math.max(1, options.freq), options.at);
    if (options.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, options.endFreq), end);
    }
    g.gain.setValueAtTime(0.0001, options.at);
    g.gain.linearRampToValueAtTime(options.gain, options.at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(g);
    g.connect(out);
    osc.start(options.at);
    osc.stop(end + 0.03);
  }

  private noise(
    ctx: AudioContext,
    out: GainNode,
    options: { at: number; duration: number; gain: number; freq: number; attack?: number },
  ): void {
    const buffer = this.noiseBuffer;
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(Math.max(10, options.freq), options.at);
    const g = ctx.createGain();
    const attack = options.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, options.at);
    g.gain.linearRampToValueAtTime(options.gain, options.at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, options.at + options.duration);
    source.connect(filter);
    filter.connect(g);
    g.connect(out);
    source.start(options.at);
    source.stop(options.at + options.duration + 0.03);
  }
}
