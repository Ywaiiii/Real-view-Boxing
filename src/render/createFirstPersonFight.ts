import type { GameSession } from '../game/session/GameSession';
import type { GloveRuntime } from '../vision/glove/GloveRuntime';
import { ensureFontsReady } from './createPhaserGame';

export interface FirstPersonFightOptions {
  reduceMotion?: boolean;
  /** CAMERA 模式的第一人称拳套数据源（由 VisionLoop 逐帧写入） */
  gloveRuntime?: GloveRuntime | null;
}

export interface FirstPersonFightHandle {
  destroy: () => void;
  /** 暂停渲染循环（对局暂停时调用） */
  sleep: () => void;
  /** 恢复渲染循环 */
  wake: () => void;
}

/**
 * 动态加载 Three.js 第一人称战斗场景（独立 chunk，与 Phaser 互不打包在一起）。
 * 返回值负责幂等销毁；调用方在异步等待期间取消时，应立即调用 destroy。
 */
export async function createFirstPersonFight(
  parent: HTMLElement,
  session: GameSession,
  options: FirstPersonFightOptions = {},
): Promise<FirstPersonFightHandle> {
  await ensureFontsReady();
  const { FirstPersonFightScene } = await import('./firstPerson/FirstPersonFightScene');

  const scene = new FirstPersonFightScene(parent, session, {
    reduceMotion: options.reduceMotion,
    gloveRuntime: options.gloveRuntime ?? null,
  });
  await scene.start();

  return {
    destroy: () => scene.destroy(),
    sleep: () => scene.sleep(),
    wake: () => scene.wake(),
  };
}
