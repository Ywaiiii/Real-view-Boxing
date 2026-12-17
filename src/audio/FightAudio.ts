import type { GameEvent } from '../game/core/types';

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

export type FightAudioState = 'uninitialized' | 'running' | 'suspended' | 'unsupported' | 'closed';

interface ToneOptions {
  type: OscillatorType;
  freq: number;
  endFreq?: number;
  at: number;
  duration: number;
  gain: number;
  attack?: number;
}

interface NoiseOptions {
  at: number;
  duration: number;
  gain: number;
  filter: BiquadFilterType;
  freq: number;
  endFreq?: number;
  q?: number;
  attack?: number;
}

/**
 * 拳击音效：全部由 Web Audio API 实时合成（无外部音频文件、无网络请求）。
 * 与战斗引擎解耦：只消费 GameEvent 事件流；AudioContext 需由用户手势解锁，
 * 未解锁 / 浏览器不支持时静默跳过，绝不抛错影响对局。
 */
export class FightAudio {
  private readonly volume: number;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private disposed = false;
  private suspendedByPause = false;

  constructor(volume = 0.55) {
    this.volume = volume;
  }

  get state(): FightAudioState {
    if (this.disposed) return 'closed';
    if (!this.ctx) return resolveAudioContextCtor() ? 'uninitialized' : 'unsupported';
    return this.ctx.state === 'running' ? 'running' : 'suspended';
  }

  /** 在用户手势（点击 / 按键）或页面已有用户激活时调用 */
  unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'suspended') return;
    try {
      const resuming = ctx.resume() as Promise<void> | undefined;
      if (resuming && typeof resuming.catch === 'function') resuming.catch(() => {});
    } catch {
      // 忽略解锁失败：保持静音不影响对局
    }
  }

  play(event: GameEvent): void {
    if (this.disposed) return;
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master || ctx.state !== 'running') return;
    try {
      this.schedule(ctx, master, event, ctx.currentTime + 0.001);
    } catch {
      // 单个音效调度失败不影响战斗
    }
  }

  /** 对局暂停时挂起音频上下文，停止一切发声与调度 */
  suspend(): void {
    if (this.disposed) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.suspendedByPause = true;
    try {
      const suspending = ctx.suspend() as Promise<void> | undefined;
      if (suspending && typeof suspending.catch === 'function') suspending.catch(() => {});
    } catch {
      // 挂起失败不影响暂停语义：play() 只在 running 状态下调度
    }
  }

  /** 对局恢复时重新唤醒音频上下文（仅唤醒由暂停挂起的上下文） */
  resume(): void {
    if (this.disposed || !this.suspendedByPause) return;
    this.suspendedByPause = false;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'suspended') return;
    try {
      const resuming = ctx.resume() as Promise<void> | undefined;
      if (resuming && typeof resuming.catch === 'function') resuming.catch(() => {});
    } catch {
      // 恢复失败时保持静音，不抛错影响对局
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.suspendedByPause = false;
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
      const length = Math.max(1, Math.floor(ctx.sampleRate * 0.6));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
      return buffer;
    } catch {
      return null;
    }
  }

  private schedule(ctx: AudioContext, out: GainNode, event: GameEvent, t: number): void {
    switch (event.type) {
      case 'punchStart':
        this.noise(ctx, out, {
          at: t,
          duration: (event.by === 'player' ? 0.13 : 0.18) + (event.kind === 'hook' ? 0.02 : 0),
          gain: event.by === 'player' ? 0.22 : 0.18,
          filter: 'bandpass',
          freq: event.kind === 'hook' ? 720 : 950,
          endFreq: event.kind === 'hook' ? 160 : 220,
          q: event.kind === 'hook' ? 1.4 : 1.1,
        });
        break;
      case 'hit': {
        const hook = event.kind === 'hook';
        if (event.target === 'opponent') {
          this.tone(ctx, out, { type: 'sine', freq: hook ? 152 : 168, endFreq: hook ? 46 : 52, at: t, duration: 0.17, gain: hook ? 0.7 : 0.6 });
          this.noise(ctx, out, { at: t, duration: 0.055, gain: 0.3, filter: 'highpass', freq: 1900 });
          if (hook) {
            this.noise(ctx, out, { at: t, duration: 0.12, gain: 0.22, filter: 'bandpass', freq: 520, endFreq: 150, q: 0.9 });
          }
          if (event.counter) {
            this.tone(ctx, out, { type: 'triangle', freq: 1320, endFreq: 990, at: t + 0.02, duration: 0.16, gain: 0.16 });
          }
        } else {
          this.tone(ctx, out, { type: 'sine', freq: hook ? 112 : 122, endFreq: hook ? 38 : 42, at: t, duration: 0.22, gain: hook ? 0.76 : 0.68 });
          this.noise(ctx, out, { at: t, duration: 0.1, gain: 0.34, filter: 'lowpass', freq: 760, endFreq: 240 });
          if (hook) {
            this.noise(ctx, out, { at: t, duration: 0.13, gain: 0.24, filter: 'bandpass', freq: 460, endFreq: 140, q: 0.9 });
          }
        }
        if (event.lethal) {
          this.tone(ctx, out, { type: 'sawtooth', freq: 240, endFreq: 60, at: t, duration: 0.34, gain: 0.22 });
        }
        break;
      }
      case 'block': {
        if (event.guardBroken) {
          this.noise(ctx, out, { at: t, duration: 0.16, gain: 0.32, filter: 'bandpass', freq: 1200, endFreq: 420, q: 0.9 });
          this.tone(ctx, out, { type: 'square', freq: 300, endFreq: 110, at: t, duration: 0.18, gain: 0.18 });
        } else if (event.guard === 'full') {
          this.noise(ctx, out, { at: t, duration: 0.045, gain: 0.2, filter: 'bandpass', freq: 1500, q: 2.4 });
          this.tone(ctx, out, { type: 'triangle', freq: 640, endFreq: 480, at: t, duration: 0.09, gain: 0.2 });
        } else {
          this.noise(ctx, out, { at: t, duration: 0.05, gain: 0.17, filter: 'bandpass', freq: 1050, q: 2 });
          this.tone(ctx, out, { type: 'triangle', freq: 430, endFreq: 330, at: t, duration: 0.08, gain: 0.15 });
        }
        break;
      }
      case 'guardBreak':
        this.noise(ctx, out, { at: t, duration: 0.26, gain: 0.4, filter: 'bandpass', freq: 900, endFreq: 160, q: 0.8 });
        this.tone(ctx, out, { type: 'sawtooth', freq: 190, endFreq: 55, at: t, duration: 0.3, gain: 0.24 });
        break;
      case 'dodge':
        this.noise(ctx, out, {
          at: t,
          duration: event.by === 'player' ? 0.2 : 0.14,
          gain: event.by === 'player' ? 0.19 : 0.11,
          filter: 'bandpass',
          freq: 480,
          endFreq: 1700,
          q: 1.6,
        });
        break;
      case 'ko':
        this.tone(ctx, out, { type: 'sine', freq: 128, endFreq: 36, at: t, duration: 0.5, gain: 0.76 });
        this.noise(ctx, out, { at: t, duration: 0.3, gain: 0.4, filter: 'lowpass', freq: 620, endFreq: 180 });
        this.bell(ctx, out, t + 0.14, 0.26);
        break;
      case 'timeUp':
        this.bell(ctx, out, t, 0.28);
        this.bell(ctx, out, t + 0.32, 0.22);
        break;
      default:
        break;
    }
  }

  private bell(ctx: AudioContext, out: GainNode, at: number, gain: number): void {
    this.tone(ctx, out, { type: 'sine', freq: 880, at, duration: 1.1, gain, attack: 0.004 });
    this.tone(ctx, out, { type: 'sine', freq: 1320, at, duration: 0.85, gain: gain * 0.55, attack: 0.004 });
    this.tone(ctx, out, { type: 'sine', freq: 1760, at, duration: 0.55, gain: gain * 0.3, attack: 0.004 });
  }

  private tone(ctx: AudioContext, out: GainNode, options: ToneOptions): void {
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

  private noise(ctx: AudioContext, out: GainNode, options: NoiseOptions): void {
    const buffer = this.noiseBuffer;
    if (!buffer) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = options.filter;
    filter.frequency.setValueAtTime(Math.max(10, options.freq), options.at);
    if (options.endFreq !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(10, options.endFreq), options.at + options.duration);
    }
    filter.Q.value = options.q ?? 0.8;
    const g = ctx.createGain();
    const attack = options.attack ?? 0.005;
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
