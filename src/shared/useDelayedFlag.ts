import { useEffect, useState } from 'react';

/** 条件持续为真超过 delayMs 后才返回 true（避免瞬时状态导致提示闪烁）；条件变假时立即复位 */
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!active) {
      setReady(false);
      return;
    }
    const timer = window.setTimeout(() => setReady(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);

  return active && ready;
}
