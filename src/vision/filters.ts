import type { ActionRecognizerConfig } from './config';

/** 一阶低通滤波系数：cutoffHz 截止频率，dtSec 帧间隔（秒） */
export function smoothingAlpha(cutoffHz: number, dtSec: number): number {
  const safeCutoff = Math.max(cutoffHz, 1e-4);
  const tau = 1 / (2 * Math.PI * safeCutoff);
  return dtSec / (dtSec + tau);
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * One Euro 滤波：静止时强平滑抑制关键点抖动，高速运动时自动提高截止频率降低迟滞。
 * 实例复用，filter() 不产生任何新对象。
 */
export class OneEuroFilter {
  private started = false;
  private rawPrev = 0;
  private valuePrev = 0;
  private derivPrev = 0;
  private timePrev = 0;

  reset(): void {
    this.started = false;
  }

  filter(
    value: number,
    timestampMs: number,
    minCutoff: number,
    beta: number,
    derivCutoff: number,
  ): number {
    if (!this.started) {
      this.started = true;
      this.rawPrev = value;
      this.valuePrev = value;
      this.derivPrev = 0;
      this.timePrev = timestampMs;
      return value;
    }

    const dtSec = Math.max((timestampMs - this.timePrev) / 1000, 1e-4);
    const rawDeriv = (value - this.rawPrev) / dtSec;
    const aDeriv = smoothingAlpha(derivCutoff, dtSec);
    this.derivPrev = aDeriv * rawDeriv + (1 - aDeriv) * this.derivPrev;

    const cutoff = minCutoff + beta * Math.abs(this.derivPrev);
    const a = smoothingAlpha(cutoff, dtSec);
    this.valuePrev = a * value + (1 - a) * this.valuePrev;
    this.rawPrev = value;
    this.timePrev = timestampMs;
    return this.valuePrev;
  }
}

export type OneEuroConfig = Pick<
  ActionRecognizerConfig,
  'filterMinCutoff' | 'filterBeta' | 'filterDerivativeCutoff'
>;

/** 预分配的一组 OneEuro 滤波器，避免每帧创建实例 */
export class OneEuroBank {
  private readonly filters: OneEuroFilter[];

  constructor(size: number) {
    this.filters = Array.from({ length: size }, () => new OneEuroFilter());
  }

  reset(): void {
    for (const filter of this.filters) filter.reset();
  }

  resetAt(index: number): void {
    this.filters[index]?.reset();
  }

  apply(index: number, value: number, timestampMs: number, cfg: OneEuroConfig): number {
    const filter = this.filters[index];
    if (!filter) return value;
    return filter.filter(
      value,
      timestampMs,
      cfg.filterMinCutoff,
      cfg.filterBeta,
      cfg.filterDerivativeCutoff,
    );
  }
}

/** 指数滑动平均系数：tauMs 时间常数 */
export function emaAlpha(dtMs: number, tauMs: number): number {
  if (tauMs <= 0) return 1;
  return 1 - Math.exp(-dtMs / tauMs);
}

/** 以阈值为中心的边际得分：等于阈值时 0.5，超过 span 后封顶 1 */
export function marginScore(value: number, threshold: number, span: number): number {
  if (span <= 1e-6) return value >= threshold ? 1 : 0;
  return clamp01(0.5 + (0.5 * (value - threshold)) / span);
}
