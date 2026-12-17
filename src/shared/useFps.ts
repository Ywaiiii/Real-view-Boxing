import { useEffect, useState } from 'react';

/**
 * 通过 requestAnimationFrame 采样真实渲染帧率（默认每 500ms 更新一次）。
 * 仅用于界面展示，不参与游戏逻辑；卸载时自动取消 rAF。
 */
export function useFps(sampleMs = 500): number {
  const [fps, setFps] = useState(0);

  useEffect(() => {
    let rafId = 0;
    let alive = true;
    let frames = 0;
    let windowStart = performance.now();
    let lastTick = windowStart;

    const tick = (now: number) => {
      if (!alive) return;
      rafId = requestAnimationFrame(tick);
      // 标签页切到后台再回来时时间跳变，重新开窗避免算出异常帧率
      if (now - lastTick > 250) {
        windowStart = now;
        frames = 0;
        lastTick = now;
        return;
      }
      lastTick = now;
      frames += 1;
      const elapsed = now - windowStart;
      if (elapsed >= sampleMs) {
        setFps(Math.max(0, Math.round((frames * 1000) / elapsed)));
        frames = 0;
        windowStart = now;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, [sampleMs]);

  return fps;
}
