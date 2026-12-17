import type { GloveRuntime } from './glove/GloveRuntime';

declare global {
  interface Window {
    /** 仅 DEV：当前页面使用的拳套运行时（同步实验室 / CAMERA 对局），供自动化测试读取真实测量数据 */
    __rbGloveRuntime?: GloveRuntime;
  }
}

export {};
