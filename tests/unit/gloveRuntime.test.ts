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

  it('短时外推：按速度与姿态年龄外推（含推理管线耗时补偿），受 maxPredictionMs 与 maxPredictionDistance 双重上限约束', () => {
    const runtime = new GloveRuntime({ maxPredictionMs: 60, maxPredictionDistance: 0.05 });
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 1.0, vy: 0, updatedAt: 1000 }),
      idle(),
      // 视频帧 990 到达、1000 才出结果：10ms 管线耗时里手已经继续移动，也计入外推时长
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 1 },
    );
    // 1016：姿态年龄 16ms + 管线 10ms = 外推 26ms
    const s16 = runtime.sample('left', 1016);
    expect(s16.valid).toBe(true);
    expect(s16.predicted).toBe(true);
    expect(s16.predictionMs).toBe(26);
    expect(s16.x).toBeCloseTo(0.3 + 0.026, 4);
    expect(s16.y).toBeCloseTo(0.4, 4);
    expect(s16.predictionDistance).toBeCloseTo(0.026, 4);

    // 1100：姿态年龄 100ms + 管线 10ms → 外推时长封顶 60ms
    const s100 = runtime.sample('left', 1100);
    expect(s100.valid).toBe(true);
    expect(s100.predicted).toBe(true);
    expect(s100.predictionMs).toBe(60);
    // 速度 1.0/s × 60ms = 0.06 > 0.05 → 位移被封顶
    expect(s100.x).toBeCloseTo(0.35, 4);
    expect(s100.predictionDistance).toBeCloseTo(0.05, 4);

    // 同样的运动姿态，若视频帧与结果同时到达（无管线耗时），只按结果年龄外推
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 1.0, vy: 0, updatedAt: 2000 }),
      idle(),
      { frameArrivedAt: 2000, resultAt: 2000, frameSeq: 2 },
    );
    expect(runtime.sample('left', 2000).predicted).toBe(false);
    const sNoPipe = runtime.sample('left', 2016);
    expect(sNoPipe.predicted).toBe(true);
    expect(sNoPipe.predictionMs).toBe(16);
    expect(sNoPipe.x).toBeCloseTo(0.316, 4);
  });

  it('深度与旋转外推：直拳前伸 / 勾拳横摆的深度与旋转在推理间隔内同样被补偿，并受各自上限约束', () => {
    const runtime = new GloveRuntime({
      maxPredictionMs: 100,
      maxPredictionDepth: 0.3,
      maxPredictionRotation: 0.5,
    });
    // 视频帧 960 到达、1000 出结果（管线 40ms）；xy 静止，只有深度与旋转在动
    runtime.publish(
      reading({ x: 0.5, y: 0.5, depth: 0.2, rotation: 0, vDepth: 3.0, vRot: 4.0, updatedAt: 1000 }),
      idle(),
      { frameArrivedAt: 960, resultAt: 1000, frameSeq: 1 },
    );
    const s56 = runtime.sample('left', 1016); // 16ms 姿态年龄 + 40ms 管线
    expect(s56.valid).toBe(true);
    expect(s56.predicted).toBe(true);
    expect(s56.predictionMs).toBe(56);
    expect(s56.x).toBe(0.5); // xy 速度不足，不外推
    expect(s56.y).toBe(0.5);
    expect(s56.depth).toBeCloseTo(0.2 + 3.0 * 0.056, 4);
    expect(s56.rotation).toBeCloseTo(4.0 * 0.056, 4);
    expect(s56.predictionDistance).toBe(0);
    expect(s56.scale).toBeCloseTo(0.9 + s56.depth * 0.7, 5);

    // 1040：姿态年龄 40 + 管线 40 = 80ms
    const s80 = runtime.sample('left', 1040);
    expect(s80.predictionMs).toBe(80);
    expect(s80.depth).toBeCloseTo(0.2 + 3.0 * 0.08, 4);
    expect(s80.rotation).toBeCloseTo(4.0 * 0.08, 4);

    // 1200：外推时长封顶 100ms；深度变化 0.3 恰好触顶，旋转变化 0.4 未触顶
    const sFar = runtime.sample('left', 1200);
    expect(sFar.predictionMs).toBe(100);
    expect(sFar.depth).toBeCloseTo(0.5, 5);
    expect(sFar.rotation).toBeCloseTo(0.4, 5);

    // 深度外推不越出 0..1；旋转外推受 maxPredictionRotation 单独约束
    runtime.publish(
      reading({ x: 0.5, y: 0.5, depth: 0.9, rotation: 1.0, vDepth: 8.0, vRot: -9.0, updatedAt: 3000 }),
      idle(),
      { frameArrivedAt: 3000, resultAt: 3000, frameSeq: 2 },
    );
    const capped = runtime.sample('left', 3100);
    expect(capped.depth).toBeCloseTo(1, 5);
    expect(capped.rotation).toBeCloseTo(0.5, 5);
  });

  it('静止时深度/旋转的微小速度不外推（阈值以下保持目标值）', () => {
    const runtime = new GloveRuntime();
    runtime.publish(
      reading({ x: 0.3, y: 0.4, depth: 0.3, rotation: 0.2, vDepth: 0.2, vRot: 0.3, updatedAt: 1000 }),
      idle(),
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 1 },
    );
    const s = runtime.sample('left', 1050);
    expect(s.valid).toBe(true);
    expect(s.predicted).toBe(false);
    expect(s.depth).toBe(0.3);
    expect(s.rotation).toBe(0.2);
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

  it('软增益门限：速度刚过阈值只按比例外推，达到阈值 2 倍才全额补偿（静止抖动不被全额外推）', () => {
    const runtime = new GloveRuntime();
    // 阈值 0.3，0.45 = 1.5 倍阈值 → 增益 0.5
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 0.45, vy: 0, vDepth: 1.65, vRot: 1.95, updatedAt: 1000 }),
      idle(),
      { frameArrivedAt: 990, resultAt: 1000, frameSeq: 1 },
    );
    const half = runtime.sample('left', 1016); // horizon 26ms
    expect(half.predicted).toBe(true);
    expect(half.x).toBeCloseTo(0.3 + 0.45 * 0.5 * 0.026, 5);
    expect(half.depth).toBeCloseTo(0.5 * 1.65 * 0.026, 5);
    expect(half.rotation).toBeCloseTo(0.5 * 1.95 * 0.026, 5);

    // 速度恰好等于阈值：增益 0，不外推
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 0.3, vy: 0, vDepth: 1.1, vRot: -1.3, updatedAt: 2000 }),
      idle(),
      { frameArrivedAt: 2000, resultAt: 2000, frameSeq: 2 },
    );
    const edge = runtime.sample('left', 2030);
    expect(edge.predicted).toBe(false);
    expect(edge.x).toBe(0.3);
    expect(edge.depth).toBe(0);
    expect(edge.rotation).toBe(0);

    // 静止噪声速度（约 x/y 0.3、深度 1.0、旋转 1.2）几乎不被外推
    runtime.publish(
      reading({ x: 0.3, y: 0.4, vx: 0.2, vy: 0.2, vDepth: 0.95, vRot: 1.2, updatedAt: 3000 }),
      idle(),
      { frameArrivedAt: 2990, resultAt: 3000, frameSeq: 3 },
    );
    const noise = runtime.sample('left', 3060); // horizon 70ms
    expect(noise.predicted).toBe(false);
    expect(noise.x).toBe(0.3);
    expect(noise.depth).toBe(0);
    expect(noise.rotation).toBe(0);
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
    // 外推 26ms（姿态年龄 16ms + 管线 10ms）：0.4 + 1.0 × 0.026
    expect(snap.left.actualX).toBeCloseTo(0.426, 4);
    expect(snap.left.predicted).toBe(true);
    expect(snap.left.predictionMs).toBe(26);
    expect(snap.left.wristX).toBe(0.46);
    expect(snap.left.wristY).toBe(0.36);
    expect(snap.right.valid).toBe(false);
    expect(snap.latency.frame.count).toBe(0);

    snap.left.targetX = 0.99;
    const snap2 = runtime.getDebugSnapshot(1016);
    expect(snap2.left.targetX).toBe(0.4);
  });
});

describe('GloveRuntime 双手格挡保持', () => {
  const GUARD_L = { x: 0.36, y: 0.39, depth: 0.23, rotation: 0.25 };
  const GUARD_R = { x: 0.64, y: 0.39, depth: 0.23, rotation: -0.25 };

  function publisher(runtime: GloveRuntime) {
    let seq = 0;
    return (
      ts: number,
      left: Partial<GloveHandReading> = {},
      right: Partial<GloveHandReading> = {},
    ): void => {
      seq += 1;
      runtime.publish(
        reading({ ...GUARD_L, updatedAt: ts, ...left }),
        reading({ ...GUARD_R, updatedAt: ts, ...right }),
        { frameArrivedAt: ts - 10, resultAt: ts, frameSeq: seq },
      );
    };
  }

  it('双手高位持续 guardHoldDelayMs 后锁定：锁定瞬间不跳变，之后不再跟随摄像头手位，只保留自身轻微摆动', () => {
    const runtime = new GloveRuntime();
    const pub = publisher(runtime);

    // 1000：双手高位第一帧 → 未满延迟，不锁定
    pub(1000);
    runtime.noteGuard(true, true, 1000);
    expect(runtime.sample('left', 1000).guardHold).toBe(false);
    // 1100：持续 100ms < 140ms，仍未锁定
    pub(1100);
    runtime.noteGuard(true, true, 1100);
    expect(runtime.sample('left', 1100).guardHold).toBe(false);

    // 1140：持续满 140ms；此刻手位 (0.40, 0.42, 0.26, 0.30) → 起锁，锁定瞬间输出严格等于跟手位姿（不跳变）
    pub(1140, { x: 0.4, y: 0.42, depth: 0.26, rotation: 0.3 }, { x: 0.6, y: 0.42, depth: 0.26, rotation: -0.3 });
    runtime.noteGuard(true, true, 1140);
    const atLock = runtime.sample('left', 1140);
    expect(atLock.guardHold).toBe(true);
    expect(atLock.valid).toBe(true);
    expect(atLock.predicted).toBe(false);
    expect(atLock.predictionMs).toBe(0);
    expect(atLock.vx).toBe(0);
    expect(atLock.vy).toBe(0);
    expect(atLock.x).toBeCloseTo(0.4, 6);
    expect(atLock.y).toBeCloseTo(0.42, 6);
    expect(atLock.depth).toBeCloseTo(0.26, 6);
    expect(atLock.rotation).toBeCloseTo(0.3, 6);
    expect(runtime.sample('right', 1140).guardHold).toBe(true);
    expect(runtime.sample('right', 1140).x).toBeCloseTo(0.6, 6);

    // 之后摄像头里的手在低位速度下缓慢漂移（不越过离开门限）：拳套停在格挡姿态附近，只做自身轻摆
    const xs: number[] = [];
    const ys: number[] = [];
    let handMinX = 1;
    let handMaxX = 0;
    for (let i = 1; i <= 20; i += 1) {
      const t = 1140 + i * 150;
      const drift = Math.sin(i * 0.8) * 0.06;
      const handX = GUARD_L.x + drift;
      handMinX = Math.min(handMinX, handX);
      handMaxX = Math.max(handMaxX, handX);
      pub(
        t,
        { x: handX, y: GUARD_L.y + drift * 0.5, depth: GUARD_L.depth - drift * 0.4 },
        { x: GUARD_R.x - drift, y: GUARD_R.y - drift * 0.5 },
      );
      runtime.noteGuard(true, true, t);
      const s = runtime.sample('left', t);
      expect(s.valid).toBe(true);
      expect(s.guardHold).toBe(true);
      expect(s.predicted).toBe(false);
      xs.push(s.x);
      ys.push(s.y);
      // 格挡锚点附近：起锁位姿按 settle 衰减 + 轻摆幅度（x ≤ 0.04·settle + 0.007，settle 随时间衰减）
      expect(Math.abs(s.x - 0.36)).toBeLessThanOrEqual(0.025);
      expect(Math.abs(s.y - 0.4)).toBeLessThanOrEqual(0.025);
      expect(Math.abs(s.depth - 0.22)).toBeLessThanOrEqual(0.022);
      expect(Math.abs(s.rotation - 0.22)).toBeLessThanOrEqual(0.06);
      expect(s.scale).toBeCloseTo(0.9 + s.depth * 0.7, 6);
    }
    // 摄像头里的手位明显变化（约 ±0.06），但拳套输出被限定在锚点附近
    expect(handMaxX - handMinX).toBeGreaterThan(0.1);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.004);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.006);
    // 自身轻摆幅度确实很小（远小于真实手位漂移）
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.03);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.04);
  });

  it('半格挡永不锁定；保持中单手离开高位或出现出拳速度只解除该侧，另一侧继续保持；回位稳住后重新锁定', () => {
    const runtime = new GloveRuntime();
    const pub = publisher(runtime);

    // 半格挡（只报左手高位）持续 500ms：始终不锁定
    for (let i = 0; i <= 5; i += 1) {
      const t = 400 + i * 100;
      pub(t);
      runtime.noteGuard(true, false, t);
      expect(runtime.sample('left', t).guardHold).toBe(false);
      expect(runtime.sample('right', t).guardHold).toBe(false);
    }

    // 1000 起双手高位 → 1140 满 140ms 锁定
    pub(1000);
    runtime.noteGuard(true, true, 1000);
    pub(1140);
    runtime.noteGuard(true, true, 1140);
    expect(runtime.sample('left', 1140).guardHold).toBe(true);
    expect(runtime.sample('right', 1140).guardHold).toBe(true);

    // 1200：左手离开高位（guardHigh=false）→ 只解除左侧；解除瞬间仍在格挡姿态，70ms 后完全交还跟手
    pub(1200, { x: 0.3, y: 0.3 });
    runtime.noteGuard(false, true, 1200);
    const lRelease = runtime.sample('left', 1200);
    expect(lRelease.guardHold).toBe(false);
    expect(lRelease.x).toBeCloseTo(0.36, 2);
    expect(runtime.sample('left', 1270).x).toBe(0.3);
    expect(runtime.sample('right', 1200).guardHold).toBe(true);
    expect(runtime.sample('right', 1270).guardHold).toBe(true);

    // 1300 起左手回到高位 → 1440 重新满足 140ms 延迟 → 左侧重新锁定（此时手位 = 格挡位姿，不跳变）
    pub(1300);
    runtime.noteGuard(true, true, 1300);
    expect(runtime.sample('left', 1300).guardHold).toBe(false);
    pub(1440);
    runtime.noteGuard(true, true, 1440);
    expect(runtime.sample('left', 1440).guardHold).toBe(true);
    expect(runtime.sample('left', 1440).x).toBeCloseTo(GUARD_L.x, 6);

    // 1500：仍是高位但深度速度 2.6（直拳起手）→ 仅左侧解除，右侧保持
    pub(1500, { depth: 0.3, vDepth: 2.6 });
    runtime.noteGuard(true, true, 1500);
    expect(runtime.sample('left', 1500).guardHold).toBe(false);
    expect(runtime.sample('right', 1500).guardHold).toBe(true);
    // 1570：交还完成 → 左侧完全跟随摄像头手位与外推（0.3 + 2.6 × 0.08）
    const live = runtime.sample('left', 1570);
    expect(live.valid).toBe(true);
    expect(live.guardHold).toBe(false);
    expect(live.depth).toBeCloseTo(0.3 + 2.6 * 0.08, 5);

    // 1620：深度速度归零、仍属高位 → 左侧重新锁定
    pub(1620, { depth: 0.3, vDepth: 0 });
    runtime.noteGuard(true, true, 1620);
    expect(runtime.sample('left', 1620).guardHold).toBe(true);

    // 1700：横向速度达到 guardLeaveSpeed（0.85）→ 解除
    pub(1700, { x: 0.42, vx: 0.85, vy: 0 });
    runtime.noteGuard(true, true, 1700);
    expect(runtime.sample('left', 1700).guardHold).toBe(false);

    // 1800 重新锁定
    pub(1800);
    runtime.noteGuard(true, true, 1800);
    expect(runtime.sample('left', 1800).guardHold).toBe(true);

    // 1880：各通道都低于门限（xy 0.8246 < 0.85，深度 2.5 < 2.6）→ 继续保持
    pub(1880, { vx: 0.8, vy: 0.2, vDepth: 2.5 });
    runtime.noteGuard(true, true, 1880);
    const stillHeld = runtime.sample('left', 1880);
    expect(stillHeld.guardHold).toBe(true);
    expect(stillHeld.predicted).toBe(false);

    // 1900：旋转速度达到门限（3.0）→ 解除；右侧全程保持
    pub(1900, { vRot: 3.0 });
    runtime.noteGuard(true, true, 1900);
    expect(runtime.sample('left', 1900).guardHold).toBe(false);
    expect(runtime.sample('right', 1900).guardHold).toBe(true);
  });

  it('解除后的交还混合：解除瞬间输出仍是格挡姿态，经过 guardReleaseBlendMs 后完全回到跟手采样（含外推）', () => {
    const runtime = new GloveRuntime();
    runtime.publish(reading({ ...GUARD_L, updatedAt: 1000 }), reading({ ...GUARD_R, updatedAt: 1000 }), {
      frameArrivedAt: 990,
      resultAt: 1000,
      frameSeq: 1,
    });
    runtime.noteGuard(true, true, 1000);
    runtime.publish(reading({ ...GUARD_L, updatedAt: 1140 }), reading({ ...GUARD_R, updatedAt: 1140 }), {
      frameArrivedAt: 1130,
      resultAt: 1140,
      frameSeq: 2,
    });
    runtime.noteGuard(true, true, 1140);

    // 1200：先发布直拳起手帧（深度 0.5、vDepth 3.5，管线 0ms 便于手算），解除前保持姿态不受影响
    runtime.publish(
      reading({ ...GUARD_L, depth: 0.5, vDepth: 3.5, updatedAt: 1200 }),
      reading({ ...GUARD_R, updatedAt: 1200 }),
      { frameArrivedAt: 1200, resultAt: 1200, frameSeq: 3 },
    );
    const lastHeld = { ...runtime.sample('left', 1200) };
    expect(lastHeld.guardHold).toBe(true);

    // noteGuard 检测到深度速度超线 → 解除左侧，释放基准 = 解除瞬间的保持姿态
    runtime.noteGuard(true, true, 1200);
    const atRelease = runtime.sample('left', 1200);
    expect(atRelease.guardHold).toBe(false);
    expect(atRelease.x).toBeCloseTo(lastHeld.x, 6);
    expect(atRelease.y).toBeCloseTo(lastHeld.y, 6);
    expect(atRelease.depth).toBeCloseTo(lastHeld.depth, 6);
    expect(atRelease.rotation).toBeCloseTo(lastHeld.rotation, 6);

    // 1235：混合系数 0.5；跟手采样深度 = 0.5 + 3.5 × 0.035 = 0.6225
    const mid = runtime.sample('left', 1235);
    expect(mid.guardHold).toBe(false);
    expect(mid.predicted).toBe(true);
    expect(mid.x).toBeCloseTo(0.36 + (lastHeld.x - 0.36) * 0.5, 5);
    const liveDepth = 0.5 + 3.5 * 0.035;
    expect(mid.depth).toBeCloseTo(liveDepth + (lastHeld.depth - liveDepth) * 0.5, 5);

    // 1270：混合结束 → 完全等于跟手采样（深度 0.5 + 3.5 × 0.07 = 0.745）
    const done = runtime.sample('left', 1270);
    expect(done.x).toBe(0.36);
    expect(done.depth).toBeCloseTo(0.5 + 3.5 * 0.07, 5);
    expect(done.predicted).toBe(true);
    expect(done.guardHold).toBe(false);
  });

  it('guardHoldEnabled=false 不锁定；reset 清除保持；调试快照区分 target（跟手）与 actual（锁定）并暴露 guardHold', () => {
    const off = new GloveRuntime({ guardHoldEnabled: false });
    const pubOff = publisher(off);
    pubOff(1000);
    off.noteGuard(true, true, 1000);
    pubOff(1200);
    off.noteGuard(true, true, 1200);
    const offSample = off.sample('left', 1200);
    expect(offSample.guardHold).toBe(false);
    expect(offSample.x).toBe(GUARD_L.x);

    const runtime = new GloveRuntime();
    const pub = publisher(runtime);
    pub(1000);
    runtime.noteGuard(true, true, 1000);
    // 1140 锁定时手位稍偏离锚点（0.39, 0.41）→ 锁定瞬间不跳变，之后 target 继续跟手、actual 保持
    pub(1140, { x: 0.39, y: 0.41 });
    runtime.noteGuard(true, true, 1140);
    const snap = runtime.getDebugSnapshot(1140);
    expect(snap.left.guardHold).toBe(true);
    expect(snap.left.predicted).toBe(false);
    expect(snap.left.targetX).toBe(0.39);
    expect(snap.left.actualX).toBeCloseTo(0.39, 6);
    expect(snap.right.guardHold).toBe(true);

    pub(1200, { x: 0.31, y: 0.33 });
    runtime.noteGuard(true, true, 1200);
    const snap2 = runtime.getDebugSnapshot(1200);
    expect(snap2.left.targetX).toBe(0.31);
    expect(snap2.left.actualX).not.toBeCloseTo(0.31, 2);
    expect(Math.abs(snap2.left.actualX - 0.36)).toBeLessThan(0.03);

    // reset 清空保持与延迟计时：重新走高位的首帧不会立刻锁定
    runtime.reset();
    expect(runtime.sample('left', 1300).guardHold).toBe(false);
    pub(1300);
    runtime.noteGuard(true, true, 1300);
    expect(runtime.sample('left', 1300).guardHold).toBe(false);
    expect(runtime.getDebugSnapshot(1300).left.guardHold).toBe(false);
  });
});
