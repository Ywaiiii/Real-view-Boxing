import { describe, expect, it } from 'vitest';
import { GloveRuntime, percentileSorted } from '../../src/vision/glove/GloveRuntime';
import type { GloveHandReading } from '../../src/vision/glove/GloveTracker';

function reading(overrides: Partial<GloveHandReading> = {}): GloveHandReading {
  return {
    visible: true,
    tracking: true,
    confidence: 0.9,
    rawX: 0.5,
    rawY: 0.5,
    rawDepth: 0,
    rawRotation: 0,
    x: 0.5,
    y: 0.5,
    depth: 0,
    rotation: 0,
    vx: 0,
    vy: 0,
    vDepth: 0,
    vRot: 0,
    speed: 0,
    accel: 0,
    direction: 0,
    relX: 0,
    relY: 0,
    reach: 0,
    elbowAngle: 0,
    shoulderTwist: 0,
    forward: 0,
    wristX: 0.5,
    wristY: 0.5,
    onsetAt: null,
    onsetCount: 0,
    updatedAt: 0,
    ...overrides,
  };
}

function idle(): GloveHandReading {
  return reading({ visible: false, tracking: false, confidence: 0 });
}

describe('GloveRuntime 拳套运行时桥（推理 → 渲染解耦）', () => {
  it('publish 后 sample 返回最新拳套位姿、深度缩放与结果年龄；静止时不做外推', () => {
    const runtime = new GloveRuntime();
    expect(runtime.sample('left', 1000).valid).toBe(false);
    expect(runtime.resultAgeMs(1000)).toBe(-1);

    runtime.publish(
      reading({ x: 0.3, y: 0.4, depth: 0.2, rotation: 0.1, updatedAt: 1000 }),
      reading({ x: 0.7, y: 0.5, depth: 0, rotation: -0.1, updatedAt: 1000 }),
      { frameArrivedAt: 980, resultAt: 1000, frameSeq: 1 },
    );
    const left = runtime.sample('left', 1000);
    expect(left.valid).toBe(true);
    expect(left.x).toBe(0.3);
    expect(left.y).toBe(0.4);
    expect(left.depth).toBe(0.2);
    expect(left.rotation).toBe(0.1);
    expect(left.scale).toBeCloseTo(0.9 + 0.2 * 0.7, 5);
    expect(left.predicted).toBe(false);
    expect(left.ageMs).toBe(0);

    const right = runtime.sample('right', 1016);
    expect(right.valid).toBe(true);
    expect(right.x).toBe(0.7);
    expect(right.scale).toBeCloseTo(0.9, 5);
    expect(right.ageMs).toBe(16);
    expect(right.predicted).toBe(false);
    expect(runtime.resultAgeMs(1040)).toBe(40);
  });

  it('短时外推：按速度与姿态年龄外推，受 maxPredictionMs 与 maxPredictionDistance 双重上限约束', () => {
    const runtime = new GloveRuntime({ maxPredictionMs: 60, maxPredictionDistance: 0.05 });
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 1.0, vy: 0, updatedAt: 1000 }),
      idle(),
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 1 },
    );
    const s16 = runtime.sample('left', 1016);
    expect(s16.valid).toBe(true);
    expect(s16.predicted).toBe(true);
    expect(s16.predictionMs).toBe(16);
    expect(s16.x).toBeCloseTo(0.3 + 0.016, 4);
    expect(s16.y).toBeCloseTo(0.4, 4);
    expect(s16.predictionDistance).toBeCloseTo(0.016, 4);

    // 年龄 100ms：外推时长封顶 60ms
    const s100 = runtime.sample('left', 1100);
    expect(s100.valid).toBe(true);
    expect(s100.predicted).toBe(true);
    expect(s100.predictionMs).toBe(60);
    // 速度 1.0/s × 60ms = 0.06 > 0.05 → 位移被封顶
    expect(s100.x).toBeCloseTo(0.35, 4);
    expect(s100.predictionDistance).toBeCloseTo(0.05, 4);
  });

  it('低速（静止/微小抖动）不外推；关闭预测开关后即使高速也不外推', () => {
    const runtime = new GloveRuntime();
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 0.1, vy: 0.05, updatedAt: 1000 }),
      idle(),
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 1 },
    );
    const slow = runtime.sample('left', 1030);
    expect(slow.valid).toBe(true);
    expect(slow.predicted).toBe(false);
    expect(slow.x).toBe(0.3);
    expect(slow.y).toBe(0.4);
    expect(slow.predictionDistance).toBe(0);

    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 1.2, vy: 0, updatedAt: 1040 }),
      idle(),
      { frameArrivedAt: 1030, resultAt: 1040, frameSeq: 2 },
    );
    expect(runtime.sample('left', 1056).predicted).toBe(true);
    runtime.setPredictionEnabled(false);
    const off = runtime.sample('left', 1056);
    expect(off.predicted).toBe(false);
    expect(off.x).toBe(0.3);
    expect(runtime.predictionEnabled).toBe(false);
    runtime.setPredictionEnabled(true);
    expect(runtime.sample('left', 1056).predicted).toBe(true);
  });

  it('结果过期（staleAfterMs）或本侧未追踪时 sample.valid 为 false（渲染端据此自然回收守备位）', () => {
    const runtime = new GloveRuntime({ staleAfterMs: 320 });
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 1, updatedAt: 1000 }),
      reading({ x: 0.7, y: 0.4, vx: 0, updatedAt: 1000, tracking: false }),
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 1 },
    );
    expect(runtime.sample('left', 1320).valid).toBe(true);
    expect(runtime.sample('left', 1321).valid).toBe(false);
    expect(runtime.sample('right', 1000).valid).toBe(false);
  });

  it('noteRendered 只对每个新帧记录一次延迟；动作起始帧单独记入 strike 通道', () => {
    const runtime = new GloveRuntime();
    runtime.publish(reading({ updatedAt: 900 }), reading({ updatedAt: 900 }), {
      frameArrivedAt: 900,
      resultAt: 950,
      frameSeq: 1,
    });
    runtime.noteRendered(980);
    runtime.noteRendered(990);
    expect(runtime.getLatency().frame.count).toBe(1);
    expect(runtime.getLatency().frame.last).toBe(80);
    expect(runtime.getLatency().strike.count).toBe(0);

    // 新帧伴随左手动作起始（onsetAt 由 null 变为 990）
    runtime.publish(reading({ updatedAt: 1040, onsetAt: 990 }), reading({ updatedAt: 1040 }), {
      frameArrivedAt: 1000,
      resultAt: 1040,
      frameSeq: 2,
    });
    expect(runtime.getLastOnsetAt('left')).toBe(990);
    expect(runtime.getLastOnsetAt('right')).toBeNull();
    runtime.noteRendered(1060);
    runtime.noteRendered(1070);
    const lat = runtime.getLatency();
    expect(lat.frame.count).toBe(2);
    expect(lat.frame.last).toBe(60);
    expect(lat.strike.count).toBe(1);
    expect(lat.strike.last).toBe(60);

    // 后续帧不再重复记录起始延迟；再发布（起始未变）不产生新 strike 样本
    runtime.publish(reading({ updatedAt: 1090, onsetAt: 990 }), reading({ updatedAt: 1090 }), {
      frameArrivedAt: 1050,
      resultAt: 1090,
      frameSeq: 3,
    });
    runtime.noteRendered(1110);
    expect(runtime.getLatency().strike.count).toBe(1);
    expect(runtime.getLatency().frame.count).toBe(3);

    // 丢失追踪的帧不记帧延迟
    runtime.publish(idle(), idle(), { frameArrivedAt: 1100, resultAt: 1140, frameSeq: 4 });
    runtime.noteRendered(1160);
    expect(runtime.getLatency().frame.count).toBe(3);

    // getLastOnsetAt 在起始清除后仍保留最近一次时刻；reset 清空
    runtime.publish(reading({ updatedAt: 1180, onsetAt: null }), idle(), {
      frameArrivedAt: 1150,
      resultAt: 1180,
      frameSeq: 5,
    });
    expect(runtime.getLastOnsetAt('left')).toBe(990);
    runtime.reset();
    expect(runtime.getLastOnsetAt('left')).toBeNull();
    expect(runtime.getLatency().frame.count).toBe(0);
    expect(runtime.getDebugSnapshot(2000).published).toBe(false);
  });

  it('识别确认延迟与攻击启动延迟分别入环，异常值被丢弃；percentileSorted 使用最近秩', () => {
    const runtime = new GloveRuntime();
    for (const v of [12, 40, 30, 88, 64, 150, 48, 70, 52, 92]) {
      runtime.recordRecognizeLatency(v);
    }
    runtime.recordRecognizeLatency(-5);
    const rec = runtime.getLatency().recognize;
    expect(rec.count).toBe(10);
    expect(rec.last).toBe(92);
    expect(rec.p50).toBe(52);
    expect(rec.p95).toBe(150);
    expect(rec.max).toBe(150);

    runtime.recordAttackLatency(90);
    runtime.recordAttackLatency(-1);
    runtime.recordAttackLatency(3000);
    const atk = runtime.getLatency().attack;
    expect(atk.count).toBe(1);
    expect(atk.last).toBe(90);

    expect(percentileSorted([], 0.95)).toBe(0);
    expect(percentileSorted([10], 0.95)).toBe(10);
    expect(percentileSorted([10, 20, 30, 40], 0.5)).toBe(20);
    expect(percentileSorted([10, 20, 30, 40], 0.95)).toBe(40);

    runtime.resetLatency();
    expect(runtime.getLatency().recognize.count).toBe(0);
    expect(runtime.getLatency().attack.count).toBe(0);
  });

  it('renderFps 按最近 1 秒的渲染时刻真实统计', () => {
    const runtime = new GloveRuntime();
    for (let i = 0; i <= 60; i += 1) {
      runtime.noteRendered(1000 + i * (1000 / 60));
    }
    const fps = runtime.renderFps(2000);
    expect(fps).toBeGreaterThan(57);
    expect(fps).toBeLessThan(63);
    // 停更 2 秒后窗口内无样本 → 0
    expect(runtime.renderFps(4000)).toBe(0);
  });

  it('getDebugSnapshot 返回独立拷贝：区分滤波目标（target）与外推后实际位置（actual）', () => {
    const runtime = new GloveRuntime();
    runtime.publish(
      reading({
        x: 0.4,
        y: 0.5,
        depth: 0.3,
        rotation: 0.2,
        vx: 1,
        vy: 0,
        wristX: 0.46,
        wristY: 0.36,
        speed: 1,
        updatedAt: 1000,
      }),
      idle(),
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 7 },
    );
    const snap = runtime.getDebugSnapshot(1016);
    expect(snap.published).toBe(true);
    expect(snap.frameSeq).toBe(7);
    expect(snap.resultAgeMs).toBe(16);
    expect(snap.predictionEnabled).toBe(true);
    expect(snap.lastTracking).toBe(true);
    expect(snap.left.tracking).toBe(true);
    expect(snap.left.valid).toBe(true);
    expect(snap.left.targetX).toBe(0.4);
    expect(snap.left.actualX).toBeCloseTo(0.416, 4);
    expect(snap.left.predicted).toBe(true);
    expect(snap.left.predictionMs).toBe(16);
    expect(snap.left.wristX).toBe(0.46);
    expect(snap.left.wristY).toBe(0.36);
    expect(snap.right.valid).toBe(false);
    expect(snap.latency.frame.count).toBe(0);

    snap.left.targetX = 0.99;
    const snap2 = runtime.getDebugSnapshot(1016);
    expect(snap2.left.targetX).toBe(0.4);
  });
});
