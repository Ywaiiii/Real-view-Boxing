import { describe, expect, it, vi } from 'vitest';
import { InputRouter } from '../../src/game/input/InputRouter';
import { KeyboardInputSource } from '../../src/game/input/KeyboardInputSource';
import type { InputSource } from '../../src/game/input/types';
import type { InputMode } from '../../src/game/core/types';

type Listener = (event: FakeKeyEvent) => void;

interface FakeKeyEvent {
  code?: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
  preventDefault?: () => void;
}

class FakeWindow {
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)?.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event: FakeKeyEvent): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function makeKeyboard(onActivity?: () => void) {
  const win = new FakeWindow();
  const source = new KeyboardInputSource({
    onActivity,
    target: win as unknown as Window,
  });
  const keydown = (code: string, extra: Partial<FakeKeyEvent> = {}) =>
    win.dispatch('keydown', { code, preventDefault: vi.fn(), ...extra });
  const keyup = (code: string) => win.dispatch('keyup', { code });
  const blur = () => win.dispatch('blur', {});
  return { source, keydown, keyup, blur };
}

function fakeSource(kind: InputMode): InputSource {
  return {
    kind,
    poll: () => ({ punches: [], hooks: [], dodge: null, guard: 'none' }),
    reset: vi.fn(),
    dispose: vi.fn(),
  };
}

describe('KeyboardInputSource', () => {
  it('J/K 产生左右直拳且在 poll 后清空队列', () => {
    const { source, keydown } = makeKeyboard();
    keydown('KeyJ');
    keydown('KeyK');
    const frame = source.poll();
    expect(frame.punches).toEqual(['left', 'right']);
    expect(frame.guard).toBe('none');
    expect(source.poll().punches).toEqual([]);
  });

  it('U/I 产生左右勾拳，与直拳队列独立且同样在 poll 后清空', () => {
    const { source, keydown } = makeKeyboard();
    keydown('KeyJ');
    keydown('KeyU');
    keydown('KeyI');
    keydown('KeyU', { repeat: true });
    const frame = source.poll();
    expect(frame.punches).toEqual(['left']);
    expect(frame.hooks).toEqual(['left', 'right']);
    const empty = source.poll();
    expect(empty.punches).toEqual([]);
    expect(empty.hooks).toEqual([]);
  });

  it('勾拳组合键不触发，reset / 失焦 / 禁用会同时清空勾拳队列', () => {
    const { source, keydown, blur } = makeKeyboard();
    keydown('KeyU', { ctrlKey: true });
    keydown('KeyI', { altKey: true });
    expect(source.poll().hooks).toEqual([]);

    keydown('KeyU');
    keydown('KeyI');
    blur();
    expect(source.poll().hooks).toEqual([]);

    keydown('KeyU');
    source.setEnabled(false);
    expect(source.poll().hooks).toEqual([]);
    keydown('KeyI');
    expect(source.poll().hooks).toEqual([]);

    source.reset();
    source.setEnabled(true);
    keydown('KeyI');
    expect(source.poll().hooks).toEqual(['right']);
    source.dispose();
  });

  it('Space 按住为完整格挡，H 按住为半格挡，同时按住优先完整格挡', () => {
    const { source, keydown, keyup } = makeKeyboard();
    expect(source.poll().guard).toBe('none');

    keydown('Space');
    expect(source.poll().guard).toBe('full');

    keydown('KeyH');
    expect(source.poll().guard).toBe('full');

    keyup('Space');
    expect(source.poll().guard).toBe('half');

    keyup('KeyH');
    expect(source.poll().guard).toBe('none');
  });

  it('A/D/S 产生闪避方向；长按重复事件不重复入队', () => {
    const { source, keydown } = makeKeyboard();
    keydown('KeyJ');
    keydown('KeyJ', { repeat: true });
    keydown('KeyJ', { repeat: true });
    expect(source.poll().punches).toEqual(['left']);

    keydown('KeyA');
    expect(source.poll().dodge).toBe('left');
    keydown('KeyD');
    expect(source.poll().dodge).toBe('right');
    keydown('KeyS');
    expect(source.poll().dodge).toBe('duck');
  });

  it('组合键与输入框焦点不触发动作', () => {
    const { source, keydown } = makeKeyboard();
    keydown('KeyJ', { ctrlKey: true });
    keydown('KeyK', { metaKey: true });
    const editable = { tagName: 'INPUT', isContentEditable: false };
    const originalHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
    class FakeHTMLElement {
      tagName: string;
      isContentEditable: boolean;
      constructor(tag: string) {
        this.tagName = tag;
        this.isContentEditable = false;
      }
    }
    (globalThis as { HTMLElement?: unknown }).HTMLElement = FakeHTMLElement;
    try {
      const inputEvent = { ...editable };
      Object.setPrototypeOf(inputEvent, FakeHTMLElement.prototype);
      keydown('KeyJ', { target: inputEvent });
    } finally {
      (globalThis as { HTMLElement?: unknown }).HTMLElement = originalHTMLElement;
    }
    expect(source.poll().punches).toEqual([]);
  });

  it('reset / 失焦 / 禁用会清空按住与队列', () => {
    const { source, keydown, blur } = makeKeyboard();
    keydown('Space');
    keydown('KeyJ');
    blur();
    let frame = source.poll();
    expect(frame.guard).toBe('none');
    expect(frame.punches).toEqual([]);

    keydown('Space');
    keydown('KeyK');
    source.setEnabled(false);
    frame = source.poll();
    expect(frame.guard).toBe('none');
    expect(frame.punches).toEqual([]);

    keydown('KeyJ');
    expect(source.poll().punches).toEqual([]);

    source.setEnabled(true);
    keydown('KeyJ');
    expect(source.poll().punches).toEqual(['left']);
    source.dispose();
  });
});

describe('InputRouter 与键盘介入回退', () => {
  it('在 CAMERA 模式下按键盘战斗键会切换到键盘模式，并保留这次按键动作', () => {
    const modes: InputMode[] = [];
    const router = new InputRouter('keyboard', {
      onModeChange: (mode) => modes.push(mode),
    });
    const camera = fakeSource('camera');
    const win = new FakeWindow();
    const keyboard = new KeyboardInputSource({
      target: win as unknown as Window,
      onActivity: () => {
        if (router.getMode() !== 'keyboard') router.setMode('keyboard');
      },
    });
    router.register(camera);
    router.register(keyboard);

    expect(router.setMode('camera')).toBe(true);
    expect(router.getMode()).toBe('camera');
    expect(modes).toEqual(['camera']);

    win.dispatch('keydown', { code: 'KeyJ', preventDefault: vi.fn() });
    expect(router.getMode()).toBe('keyboard');
    expect(modes).toEqual(['camera', 'keyboard']);
    expect(router.poll().punches).toEqual(['left']);
    expect(camera.reset).toHaveBeenCalled();

    // 未注册的输入源不能切换
    expect(router.setMode('camera')).toBe(true);
    keyboard.dispose();
    router.dispose();
  });

  it('禁用时清空输入且不向后传递', () => {
    const router = new InputRouter('keyboard');
    const win = new FakeWindow();
    const keyboard = new KeyboardInputSource({ target: win as unknown as Window });
    router.register(keyboard);
    win.dispatch('keydown', { code: 'KeyJ', preventDefault: vi.fn() });
    router.setEnabled(false);
    const frame = router.poll();
    expect(frame.punches).toEqual([]);
    expect(frame.guard).toBe('none');
    win.dispatch('keydown', { code: 'Space', preventDefault: vi.fn() });
    expect(router.poll().guard).toBe('none');
    router.dispose();
  });

  it('未注册任何输入源时返回空帧而不抛错', () => {
    const router = new InputRouter('keyboard');
    expect(router.poll()).toEqual({ punches: [], hooks: [], dodge: null, guard: 'none' });
    expect(router.setMode('camera')).toBe(false);
    router.dispose();
  });
});
