import type { GameSession } from '../game/session/GameSession';
import type { GloveRuntime } from '../vision/glove/GloveRuntime';
import { SCENE_HEIGHT, SCENE_WIDTH } from './fight/layout';

export interface PhaserGameOptions {
  reduceMotion?: boolean;
  /** CAMERA 模式的第一人称拳套数据源（由 VisionLoop 逐帧写入） */
  gloveRuntime?: GloveRuntime | null;
}

export interface PhaserGameHandle {
  destroy: () => void;
  /** 暂停渲染循环（对局暂停时调用，停止 Phaser 的 rAF 与更新） */
  sleep: () => void;
  /** 恢复渲染循环 */
  wake: () => void;
}

export async function ensureFontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;
  try {
    await Promise.all([
      document.fonts.load('400 64px Anton'),
      document.fonts.load('600 24px "Barlow Condensed"'),
      document.fonts.load('700 24px "Barlow Condensed"'),
    ]);
  } catch {
    // 字体加载失败时继续使用系统回退字体
  }
}

/**
 * 动态加载 Phaser（独立 chunk），创建 1280×720 的 FIT 画布。
 * 返回值负责幂等销毁；调用方在异步等待期间取消时，应立即调用 destroy。
 */
export async function createPhaserGame(
  parent: HTMLElement,
  session: GameSession,
  options: PhaserGameOptions = {},
): Promise<PhaserGameHandle> {
  await ensureFontsReady();

  const PhaserLib = await import('phaser');
  const { FightScene } = await import('./fight/FightScene');

  const scene = new FightScene(session, {
    reduceMotion: options.reduceMotion,
    gloveRuntime: options.gloveRuntime ?? null,
  });

  const game = new PhaserLib.Game({
    type: PhaserLib.AUTO,
    parent,
    width: SCENE_WIDTH,
    height: SCENE_HEIGHT,
    backgroundColor: '#050506',
    banner: false,
    audio: { noAudio: true },
    render: { antialias: true, roundPixels: false },
    scale: {
      mode: PhaserLib.Scale.FIT,
      autoCenter: PhaserLib.Scale.CENTER_BOTH,
      width: SCENE_WIDTH,
      height: SCENE_HEIGHT,
    },
    scene: [scene],
  });

  let destroyed = false;
  return {
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      game.destroy(true);
    },
    sleep: () => {
      if (destroyed) return;
      try {
        game.loop.sleep();
      } catch {
        // 渲染循环尚未启动或已销毁时忽略
      }
    },
    wake: () => {
      if (destroyed) return;
      try {
        game.loop.wake();
      } catch {
        // 渲染循环已销毁时忽略
      }
    },
  };
}
