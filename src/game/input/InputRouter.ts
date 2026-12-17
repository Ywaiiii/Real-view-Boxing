import type { InputFrame, InputMode } from '../core/types';
import { EMPTY_INPUT, type InputSource } from './types';

export interface InputRouterOptions {
  /** 输入模式切换时回调（含键盘介入 CAMERA 模式触发的切换） */
  onModeChange?: (mode: InputMode) => void;
}

/**
 * 输入路由：屏蔽来源差异，向战斗核心提供统一的 InputFrame。
 * 键盘源始终注册；视觉源（CameraInputSource）由对局按需注入，两者输出完全同构的 InputFrame。
 */
export class InputRouter {
  private readonly sources = new Map<InputMode, InputSource>();
  private activeMode: InputMode;
  private readonly onModeChange?: (mode: InputMode) => void;

  constructor(initialMode: InputMode, options: InputRouterOptions = {}) {
    this.activeMode = initialMode;
    this.onModeChange = options.onModeChange;
  }

  register(source: InputSource): void {
    this.sources.set(source.kind, source);
  }

  getMode(): InputMode {
    return this.activeMode;
  }

  hasSource(mode: InputMode): boolean {
    return this.sources.has(mode);
  }

  setMode(mode: InputMode): boolean {
    if (!this.sources.has(mode)) return false;
    if (this.activeMode !== mode) {
      this.activeMode = mode;
      this.resetAll();
      this.onModeChange?.(mode);
    }
    return true;
  }

  setEnabled(enabled: boolean): void {
    for (const source of this.sources.values()) {
      source.setEnabled?.(enabled);
    }
    if (!enabled) this.resetAll();
  }

  poll(): InputFrame {
    const source = this.sources.get(this.activeMode);
    if (!source) return { ...EMPTY_INPUT, punches: [], hooks: [] };
    return source.poll();
  }

  resetAll(): void {
    for (const source of this.sources.values()) {
      source.reset();
    }
  }

  dispose(): void {
    for (const source of this.sources.values()) {
      source.dispose();
    }
    this.sources.clear();
  }
}
