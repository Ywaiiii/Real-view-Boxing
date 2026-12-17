/**
 * 姿态识别循环性能监控：统计 rAF 循环帧率、真实推理帧率与推理耗时。
 * 写入路径零分配（TypedArray 环形缓冲），读取快照复用同一对象。
 */
export interface PerfSnapshot {
  /** requestAnimationFrame 回调频率（次/秒） */
  loopFps: number;
  /** 实际完成姿态检测的频率（次/秒） */
  detectionFps: number;
  /** 最近若干次姿态推理的平均耗时（毫秒） */
  inferenceMs: number;
  /** 最近若干次姿态推理的最大耗时（毫秒） */
  inferenceMaxMs: number;
  /** 识别器特征计算平均耗时（毫秒） */
  processMs: number;
}

const WINDOW_MS = 1000;
const STAMP_CAPACITY = 240;
const DURATION_CAPACITY = 45;

function ringPush(ring: Float64Array, head: number, value: number): number {
  ring[head] = value;
  return (head + 1) % ring.length;
}

function windowFps(
  stamps: Float64Array,
  head: number,
  count: number,
  now: number,
): number {
  const capacity = stamps.length;
  let inWindow = 0;
  let newest = 0;
  let oldest = 0;
  for (let i = 0; i < count; i += 1) {
    const stamp = stamps[(head - 1 - i + capacity) % capacity] ?? 0;
    if (now - stamp > WINDOW_MS) break;
    if (inWindow === 0) newest = stamp;
    oldest = stamp;
    inWindow += 1;
  }
  if (inWindow < 2) return 0;
  const span = newest - oldest;
  if (span <= 0) return 0;
  return ((inWindow - 1) * 1000) / span;
}

export class PerfMonitor {
  private readonly loopStamps = new Float64Array(STAMP_CAPACITY);
  private loopHead = 0;
  private loopCount = 0;
  private readonly detStamps = new Float64Array(STAMP_CAPACITY);
  private detHead = 0;
  private detCount = 0;
  private readonly infDurations = new Float64Array(DURATION_CAPACITY);
  private readonly procDurations = new Float64Array(DURATION_CAPACITY);
  private durHead = 0;
  private durCount = 0;
  private readonly out: PerfSnapshot = {
    loopFps: 0,
    detectionFps: 0,
    inferenceMs: 0,
    inferenceMaxMs: 0,
    processMs: 0,
  };

  reset(): void {
    this.loopHead = 0;
    this.loopCount = 0;
    this.detHead = 0;
    this.detCount = 0;
    this.durHead = 0;
    this.durCount = 0;
    this.out.loopFps = 0;
    this.out.detectionFps = 0;
    this.out.inferenceMs = 0;
    this.out.inferenceMaxMs = 0;
    this.out.processMs = 0;
  }

  recordLoop(now: number): void {
    this.loopHead = ringPush(this.loopStamps, this.loopHead, now);
    if (this.loopCount < STAMP_CAPACITY) this.loopCount += 1;
  }

  recordDetection(now: number, inferenceMs: number, processMs: number): void {
    this.detHead = ringPush(this.detStamps, this.detHead, now);
    if (this.detCount < STAMP_CAPACITY) this.detCount += 1;
    this.infDurations[this.durHead] = inferenceMs;
    this.procDurations[this.durHead] = processMs;
    this.durHead = (this.durHead + 1) % DURATION_CAPACITY;
    if (this.durCount < DURATION_CAPACITY) this.durCount += 1;
  }

  /** 复用同一快照对象；调用方应在需要持久化时自行拷贝 */
  snapshot(now: number): PerfSnapshot {
    const out = this.out;
    out.loopFps = windowFps(this.loopStamps, this.loopHead, this.loopCount, now);
    out.detectionFps = windowFps(this.detStamps, this.detHead, this.detCount, now);
    if (this.durCount === 0) {
      out.inferenceMs = 0;
      out.inferenceMaxMs = 0;
      out.processMs = 0;
      return out;
    }
    let infSum = 0;
    let infMax = 0;
    let procSum = 0;
    for (let i = 0; i < this.durCount; i += 1) {
      const duration = this.infDurations[i] ?? 0;
      infSum += duration;
      if (duration > infMax) infMax = duration;
      procSum += this.procDurations[i] ?? 0;
    }
    out.inferenceMs = infSum / this.durCount;
    out.inferenceMaxMs = infMax;
    out.processMs = procSum / this.durCount;
    return out;
  }
}

export function copyPerfSnapshot(src: PerfSnapshot): PerfSnapshot {
  return {
    loopFps: src.loopFps,
    detectionFps: src.detectionFps,
    inferenceMs: src.inferenceMs,
    inferenceMaxMs: src.inferenceMaxMs,
    processMs: src.processMs,
  };
}
