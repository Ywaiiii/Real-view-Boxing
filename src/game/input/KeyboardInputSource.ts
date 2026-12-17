import type { DodgeDirection, InputFrame, Side } from '../core/types';
import type { InputSource } from './types';

const PUNCH_KEYS: Record<string, Side> = {
  KeyJ: 'left',
  KeyK: 'right',
};

const HOOK_KEYS: Record<string, Side> = {
  KeyU: 'left',
  KeyI: 'right',
};

const DODGE_KEYS: Record<string, DodgeDirection> = {
  KeyA: 'left',
  KeyD: 'right',
  KeyS: 'duck',
};

const GUARD_KEYS = new Set(['Space', 'KeyH']);
const GAMEPLAY_KEYS = new Set([
  'KeyJ',
  'KeyK',
  'KeyU',
  'KeyI',
  'KeyA',
  'KeyD',
  'KeyS',
  'Space',
  'KeyH',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export interface KeyboardSourceOptions {
  onActivity?: () => void;
  target?: Window;
}

/**
 * 键盘输入源：输出与未来视觉识别完全一致的 InputFrame。
 * 出拳/闪避在 keydown 时入队，格挡按按住状态每 tick 计算。
 */
export class KeyboardInputSource implements InputSource {
  readonly kind = 'keyboard' as const;

  private readonly target: Window;
  private readonly onActivity?: () => void;
  private readonly held = new Set<string>();
  private punchQueue: Side[] = [];
  private hookQueue: Side[] = [];
  private dodgeQueue: DodgeDirection | null = null;
  private pendingSpeed: number | null = null;
  private lastStrikeAt: number | null = null;
  private enabled = true;
  private disposed = false;

  constructor(options: KeyboardSourceOptions = {}) {
    this.target = options.target ?? window;
    this.onActivity = options.onActivity;
    this.target.addEventListener('keydown', this.handleKeyDown);
    this.target.addEventListener('keyup', this.handleKeyUp);
    this.target.addEventListener('blur', this.handleBlur);
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.held.clear();
      this.punchQueue = [];
      this.hookQueue = [];
      this.dodgeQueue = null;
    }
  }

  poll(): InputFrame {
    const guard: InputFrame['guard'] = this.held.has('Space')
      ? 'full'
      : this.held.has('KeyH')
        ? 'half'
        : 'none';
    const hasStrike = this.punchQueue.length > 0 || this.hookQueue.length > 0;
    const frame: InputFrame = {
      punches: this.punchQueue,
      hooks: this.hookQueue,
      dodge: this.dodgeQueue,
      guard,
    };
    if (hasStrike && this.pendingSpeed !== null) {
      frame.punchSpeed = this.pendingSpeed;
    }
    this.punchQueue = [];
    this.hookQueue = [];
    this.dodgeQueue = null;
    this.pendingSpeed = null;
    return frame;
  }

  reset(): void {
    this.held.clear();
    this.punchQueue = [];
    this.hookQueue = [];
    this.dodgeQueue = null;
    this.pendingSpeed = null;
    this.lastStrikeAt = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.target.removeEventListener('keydown', this.handleKeyDown);
    this.target.removeEventListener('keyup', this.handleKeyUp);
    this.target.removeEventListener('blur', this.handleBlur);
    this.reset();
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isEditableTarget(event.target)) return;
    const code = event.code;
    if (!GAMEPLAY_KEYS.has(code)) return;

    // 空格默认会滚动页面，游戏内需要拦截
    if (code === 'Space') event.preventDefault();

    if (event.repeat) {
      if (GUARD_KEYS.has(code)) this.held.add(code);
      return;
    }

    this.onActivity?.();

    if (GUARD_KEYS.has(code)) {
      this.held.add(code);
    }

    const punch = PUNCH_KEYS[code];
    if (punch) {
      this.recordStrike();
      this.punchQueue.push(punch);
      return;
    }

    const hook = HOOK_KEYS[code];
    if (hook) {
      this.recordStrike();
      this.hookQueue.push(hook);
      return;
    }

    const dodge = DODGE_KEYS[code];
    if (dodge) {
      this.dodgeQueue = dodge;
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.held.delete(event.code);
  };

  /** 按连续出拳的按键间隔估算拳速（躯干/秒），仅用于训练/节奏等模式展示与速度加成 */
  private recordStrike(): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let speed = 1.6;
    if (this.lastStrikeAt !== null) {
      const interval = Math.max(80, now - this.lastStrikeAt);
      speed = Math.min(2.6, Math.max(0.8, 2.6 - (interval / 1000) * 1.6));
    }
    this.lastStrikeAt = now;
    this.pendingSpeed = Math.round(speed * 100) / 100;
  }

  private readonly handleBlur = (): void => {
    this.reset();
  };
}
