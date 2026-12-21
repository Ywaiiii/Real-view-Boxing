import { describe, expect, it } from 'vitest';
import { ActionRecognizer } from '../../src/vision/ActionRecognizer';
import { configFromPreset, DEFAULT_RECOGNIZER_CONFIG, type RecognizerPresetId } from '../../src/vision/config';
import type { ActionEvent, ActionEventType } from '../../src/vision/types';
import { buildPose, FIXTURE_ASPECT, type PoseFrame, type PoseOptions, type Vec3 } from './visionFixtures';

const FRAME_MS = 1000 / 60;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

class Rig {
  readonly recognizer: ActionRecognizer;
  readonly events: ActionEvent[] = [];
  now = 0;

  constructor(config?: Partial<typeof DEFAULT_RECOGNIZER_CONFIG>) {
    this.recognizer = new ActionRecognizer(config, FIXTURE_ASPECT);
  }

  /** 以 60fps 推进 durationMs；pose 可以是固定帧或 (段内已过毫秒) => 帧 */
  feed(
    durationMs: number,
    pose: PoseFrame | ((elapsedMs: number) => PoseFrame | null) | null,
    stepMs = FRAME_MS,
  ): void {
    const frames = Math.max(1, Math.round(durationMs / stepMs));
    const dt = durationMs / frames;
    for (let i = 0; i < frames; i += 1) {
      this.now += dt;
      const elapsed = (i + 1) * dt;
      const frame = typeof pose === 'function' ? pose(elapsed) : pose;
      if (!frame) {
        this.recognizer.markNoPose(this.now);
        continue;
      }
      const produced = this.recognizer.process(frame.landmarks, frame.worldLandmarks, this.now);
      if (produced) this.events.push(...produced);
    }
  }

  types(): ActionEventType[] {
    return this.events.map((event) => event.type);
  }

  of(type: ActionEventType): ActionEvent[] {
    return this.events.filter((event) => event.type === type);
  }

  take(): ActionEvent[] {
    return this.events.splice(0, this.events.length);
  }
}

function guardPose(extra: PoseOptions = {}): PoseFrame {
  return buildPose(extra);
}

function downPose(extra: PoseOptions = {}): PoseFrame {
  return buildPose({ leftDown: 1, rightDown: 1, ...extra });
}

/** 单侧直拳动画段：伸出（160ms）→ 停留 → 收回（200ms） */
function punchSegment(
  side: 'left' | 'right',
  opts: {
    extendMs?: number;
    holdMs?: number;
    retractMs?: number;
    downOther?: boolean;
    /** 自定义直拳终点（模拟真实相机下深度/伸展估计偏低的直拳） */
    target?: { elbow: Vec3; wrist: Vec3 };
    /** 出拳侧肩部前伸（世界系 z，负 = 更靠前），模拟肩部内转自由度 */
    shoulderZ?: number;
  } = {},
): (elapsed: number) => PoseFrame {
  const extendMs = opts.extendMs ?? 160;
  const holdMs = opts.holdMs ?? 120;
  const retractMs = opts.retractMs ?? 200;
  return (elapsed) => {
    let progress: number;
    if (elapsed <= extendMs) progress = elapsed / extendMs;
    else if (elapsed <= extendMs + holdMs) progress = 1;
    else progress = clamp01(1 - (elapsed - extendMs - holdMs) / retractMs);
    const extra: PoseOptions = { leftPunch: 0, rightPunch: 0 };
    if (opts.target) {
      extra.punchElbow = opts.target.elbow;
      extra.punchWrist = opts.target.wrist;
    }
    if (side === 'left') {
      extra.leftPunch = progress;
      if (opts.shoulderZ) extra.leftShoulderZ = opts.shoulderZ * progress;
    } else {
      extra.rightPunch = progress;
      if (opts.shoulderZ) extra.rightShoulderZ = opts.shoulderZ * progress;
    }
    if (opts.downOther) {
      if (side === 'left') extra.rightDown = 1;
      else extra.leftDown = 1;
    }
    return guardPose(extra);
  };
}

/**
 * 真实相机降级直拳终点：朝镜头出拳时 MediaPipe 低估深度/伸展，
 * 峰值伸展比 ~0.89 < 旧阈值 0.9，前伸 ~0.65 < 旧阈值 0.7，肩腕距 ~0.79 < 旧阈值 0.85。
 */
const DEGRADED_PUNCH_TARGET = {
  elbow: [0.16, 0.05, -0.16] as Vec3,
  wrist: [0.2, -0.04, -0.3] as Vec3,
};

/** 朝躯干中线横摆越线、但前向速度明显的直拳终点（不得被抢判为勾拳） */
const CROSS_MIDLINE_PUNCH_TARGET = {
  elbow: [0.19, 0.04, -0.11] as Vec3,
  wrist: [0.25, -0.06, -0.25] as Vec3,
};

/** 伸展偏低但肘部不前顶的直拳终点（无关节驱动，辅助通道不应放行） */
const NO_JOINT_DRIVE_TARGET = {
  elbow: [0.02, 0.11, -0.09] as Vec3,
  wrist: [0.05, -0.05, -0.4] as Vec3,
};

/** 单侧勾拳动画段：屈肘从本侧横摆过中线（默认 140ms）→ 停留 → 收回（200ms） */
function hookSegment(
  side: 'left' | 'right',
  opts: {
    extendMs?: number;
    holdMs?: number;
    retractMs?: number;
    elbowDrive?: number;
    shoulderZ?: number;
    downOther?: boolean;
  } = {},
): (elapsed: number) => PoseFrame {
  const extendMs = opts.extendMs ?? 140;
  const holdMs = opts.holdMs ?? 120;
  const retractMs = opts.retractMs ?? 200;
  const hookElbow = opts.elbowDrive ?? 1;
  const shoulderZ = opts.shoulderZ ?? 0;
  return (elapsed) => {
    let progress: number;
    if (elapsed <= extendMs) progress = elapsed / extendMs;
    else if (elapsed <= extendMs + holdMs) progress = 1;
    else progress = clamp01(1 - (elapsed - extendMs - holdMs) / retractMs);
    const extra: PoseOptions = {
      leftHook: 0,
      rightHook: 0,
      leftHookElbow: hookElbow,
      rightHookElbow: hookElbow,
    };
    if (side === 'left') {
      extra.leftHook = progress;
      extra.leftShoulderZ = shoulderZ * progress;
      if (opts.downOther) extra.rightDown = 1;
    } else {
      extra.rightHook = progress;
      extra.rightShoulderZ = shoulderZ * progress;
      if (opts.downOther) extra.leftDown = 1;
    }
    return guardPose(extra);
  };
}

describe('ActionRecognizer · 出拳', () => {
  it('左直拳：屈肘预备 → 快速前伸触发 1 次，包含速度/伸展/增幅证据', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take(); // 丢弃起手入格挡的 GUARD

    rig.feed(160 + 120 + 200, punchSegment('left', { extendMs: 160, holdMs: 120, retractMs: 200 }));
    rig.feed(200, guardPose());

    const punches = rig.of('PUNCH_LEFT');
    expect(punches).toHaveLength(1);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);
    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
    expect(rig.of('DODGE_RIGHT')).toHaveLength(0);

    const event = punches[0]!;
    expect(event.side).toBe('left');
    expect(event.confidence).toBeGreaterThan(0.55);
    expect(event.confidence).toBeLessThanOrEqual(1);
    // 触发时伸展比达到辅助通道下限（伸展比落在辅助通道时须有肘前摆/肩内转驱动）
    expect(event.metrics.extension).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.punchAssistExtMin,
    );
    expect(event.metrics.speed).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.punchSpeedMin);
    expect(event.metrics.amplitude).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.punchExtDeltaMin,
    );
    expect(event.metrics.displacement).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.punchForwardMin,
    );
    expect(event.metrics.visibility).toBeGreaterThan(0.9);

    const debug = rig.recognizer.getDebugState();
    expect(debug.counts.PUNCH_LEFT).toBe(1);
    expect(debug.counts.PUNCH_RIGHT).toBe(0);
  });

  it('右直拳：与左手对称触发，左右计数独立', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(160 + 120 + 200, punchSegment('right'));
    rig.feed(200, guardPose());

    expect(rig.of('PUNCH_RIGHT')).toHaveLength(1);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    const debug = rig.recognizer.getDebugState();
    expect(debug.counts.PUNCH_RIGHT).toBe(1);
    expect(debug.counts.PUNCH_LEFT).toBe(0);
  });

  it('手臂保持前伸不会重复触发（必须收拳再武装 + 冷却）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    // 伸出后长时间保持完全伸直
    rig.feed(160, (t) => guardPose({ leftPunch: clamp01(t / 160) }));
    rig.feed(1500, guardPose({ leftPunch: 1 }));

    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
  });

  it('收拳后再次出拳可以再次触发（冷却与再武装均满足）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(160 + 100 + 200, punchSegment('left', { extendMs: 160, holdMs: 100, retractMs: 200 }));
    rig.feed(150, guardPose());
    rig.feed(160 + 100 + 200, punchSegment('left', { extendMs: 160, holdMs: 100, retractMs: 200 }));
    rig.feed(200, guardPose());

    expect(rig.of('PUNCH_LEFT')).toHaveLength(2);
  });

  it('冷却时间内连续快速挥拳只触发一次', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    // 快速伸出 90ms、收回 110ms、立刻再伸出 90ms 并保持：两次伸展间隔小于冷却 320ms
    rig.feed(90, (t) => guardPose({ leftPunch: clamp01(t / 90) }));
    rig.feed(110, (t) => guardPose({ leftPunch: clamp01(1 - t / 110) }));
    rig.feed(90, (t) => guardPose({ leftPunch: clamp01(t / 90) }));
    rig.feed(600, guardPose({ leftPunch: 1 }));

    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
  });

  it('慢速伸直手臂不触发（速度阈值与时间窗约束）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(1200, (t) => guardPose({ leftPunch: clamp01(t / 1200) }));
    rig.feed(300, guardPose({ leftPunch: 1 }));

    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
  });

  it('低可见度关键点不触发出拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(160 + 120 + 200, (t) => {
      const segment = punchSegment('left')(t);
      // 整个出拳过程中左手腕可见度很低
      segment.landmarks[15] = { ...segment.landmarks[15]!, visibility: 0.2 };
      return segment;
    });
    rig.feed(200, guardPose());

    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    const phase = rig.recognizer.getDebugState().left;
    expect(phase.valid).toBe(true);
  });

  it('仅有手位前移但无屈肘预备（垂臂直接前指）不触发', () => {
    const rig = new Rig();
    rig.feed(400, downPose());
    rig.take();

    // 从自然下垂直接向前伸直：伸展比起始就接近 1，缺少“屈肘→伸展”的变化
    rig.feed(160, (t) => {
      const k = clamp01(t / 160);
      return buildPose({
        leftDown: 1 - k,
        leftPunch: k,
        rightDown: 1,
      });
    });
    rig.feed(200, guardPose({ leftPunch: 1, rightDown: 1 }));

    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
  });
});

describe('ActionRecognizer · 真实相机直拳校准', () => {
  it('降级直拳（深度/伸展估计偏低）：标准预设经关节自由度辅助通道触发，左右手对称', () => {
    for (const side of ['left', 'right'] as const) {
      const rig = new Rig();
      rig.feed(400, guardPose());
      rig.take();
      rig.feed(
        160 + 120 + 200,
        punchSegment(side, { target: DEGRADED_PUNCH_TARGET, shoulderZ: -0.05 }),
      );
      rig.feed(250, guardPose());

      const type = side === 'left' ? 'PUNCH_LEFT' : 'PUNCH_RIGHT';
      const other = side === 'left' ? 'PUNCH_RIGHT' : 'PUNCH_LEFT';
      const punches = rig.of(type);
      expect(punches, side).toHaveLength(1);
      expect(rig.of(other), side).toHaveLength(0);
      expect(rig.of('HOOK_LEFT'), side).toHaveLength(0);
      expect(rig.of('HOOK_RIGHT'), side).toHaveLength(0);

      const event = punches[0]!;
      // 伸展比落在辅助通道 [punchAssistExtMin, punchExtMin)：必须有肘前摆/肩内转驱动
      expect(event.metrics.extension).toBeGreaterThanOrEqual(
        DEFAULT_RECOGNIZER_CONFIG.punchAssistExtMin,
      );
      expect(event.metrics.extension).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.punchExtMin);
      expect(event.metrics.speed).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.punchSpeedMin);
      expect(event.metrics.amplitude).toBeGreaterThanOrEqual(
        DEFAULT_RECOGNIZER_CONFIG.punchExtDeltaMin,
      );
      expect(event.metrics.displacement).toBeGreaterThanOrEqual(
        DEFAULT_RECOGNIZER_CONFIG.punchForwardMin,
      );
      expect(event.confidence).toBeGreaterThan(0.5);
      expect(event.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('降级直拳在灵敏预设下同样触发，且不产生勾拳事件', () => {
    for (const preset of ['sensitive', 'standard'] as const) {
      const rig = new Rig(configFromPreset(preset));
      rig.feed(400, guardPose());
      rig.take();
      rig.feed(
        160 + 120 + 200,
        punchSegment('left', { target: DEGRADED_PUNCH_TARGET, shoulderZ: -0.05 }),
      );
      rig.feed(250, guardPose());
      expect(rig.of('PUNCH_LEFT'), preset).toHaveLength(1);
      expect(rig.of('HOOK_LEFT'), preset).toHaveLength(0);
      expect(rig.of('HOOK_RIGHT'), preset).toHaveLength(0);
    }
  });

  it('朝中线横摆越线且带肩部转动的直拳仍判为直拳，不被抢先误判为勾拳或双触发', () => {
    for (const preset of ['sensitive', 'standard'] as const) {
      const rig = new Rig(configFromPreset(preset));
      rig.feed(400, guardPose());
      rig.take();
      rig.feed(
        160 + 120 + 200,
        punchSegment('left', { target: CROSS_MIDLINE_PUNCH_TARGET, shoulderZ: -0.05 }),
      );
      rig.feed(250, guardPose());
      expect(rig.of('HOOK_LEFT'), preset).toHaveLength(0);
      expect(rig.of('PUNCH_LEFT'), preset).toHaveLength(1);
      expect(rig.of('PUNCH_RIGHT'), preset).toHaveLength(0);
    }
  });

  it('辅助通道依赖关节自由度：伸展偏低且无肘前摆/肩内转时标准预设不触发', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(
      160,
      (t) =>
        guardPose({
          leftPunch: clamp01(t / 160),
          punchElbow: NO_JOINT_DRIVE_TARGET.elbow,
          punchWrist: NO_JOINT_DRIVE_TARGET.wrist,
        }),
    );
    rig.feed(
      200,
      guardPose({
        leftPunch: 1,
        punchElbow: NO_JOINT_DRIVE_TARGET.elbow,
        punchWrist: NO_JOINT_DRIVE_TARGET.wrist,
      }),
    );
    const debug = rig.recognizer.getDebugState().left;
    expect(debug.extension).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.punchAssistExtMin);
    expect(debug.extension).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.punchExtMin);
    expect(debug.elbowDrive).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinElbowDrive);
    expect(debug.shoulderTwist).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinShoulderTwist);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);

    rig.feed(250, guardPose());
    expect(rig.types()).toEqual([]);
  });
});

describe('ActionRecognizer · 勾拳与关节自由度', () => {
  it('左勾拳：屈肘横摆过中线触发 1 次 HOOK_LEFT，不产生直拳或右勾拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(140 + 120 + 200, hookSegment('left'));
    rig.feed(250, guardPose());

    const hooks = rig.of('HOOK_LEFT');
    expect(hooks).toHaveLength(1);
    expect(rig.of('HOOK_RIGHT')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);
    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
    expect(rig.of('DODGE_RIGHT')).toHaveLength(0);

    const event = hooks[0]!;
    expect(event.side).toBe('left');
    expect(event.confidence).toBeGreaterThan(0.5);
    expect(event.confidence).toBeLessThanOrEqual(1);
    expect(event.metrics.extension).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookMinExt);
    expect(event.metrics.extension).toBeLessThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookMaxExt);
    expect(event.metrics.amplitude).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.hookLateralAmpMin,
    );
    expect(event.metrics.displacement).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.hookImpactInwardMin,
    );
    expect(event.metrics.speed).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookSpeedMin);
    expect(event.metrics.visibility).toBeGreaterThan(0.9);

    const debug = rig.recognizer.getDebugState();
    expect(debug.counts.HOOK_LEFT).toBe(1);
    expect(debug.counts.HOOK_RIGHT).toBe(0);
    expect(debug.counts.PUNCH_LEFT).toBe(0);
    expect(debug.counts.PUNCH_RIGHT).toBe(0);
  });

  it('右勾拳：与左手对称触发，左右计数独立', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(140 + 120 + 200, hookSegment('right'));
    rig.feed(250, guardPose());

    const hooks = rig.of('HOOK_RIGHT');
    expect(hooks).toHaveLength(1);
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);
    const event = hooks[0]!;
    expect(event.side).toBe('right');
    expect(event.metrics.displacement).toBeGreaterThan(0);
    expect(event.confidence).toBeGreaterThan(0.5);

    const debug = rig.recognizer.getDebugState();
    expect(debug.counts.HOOK_RIGHT).toBe(1);
    expect(debug.counts.HOOK_LEFT).toBe(0);
  });

  it('击中点保持不重复触发；收回本侧后重新武装可再次触发', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(140, (t) => guardPose({ leftHook: clamp01(t / 140) }));
    rig.feed(900, guardPose({ leftHook: 1 }));
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);

    // 仍停在击打点（过中线）：未收回本侧，不重新武装，冷却结束后也不会再次触发
    let debug = rig.recognizer.getDebugState();
    expect(debug.left.hookArmed).toBe(false);
    expect(debug.left.hookPhase).toBe('extended');
    expect(debug.left.inward).toBeGreaterThan(0);
    rig.feed(900, guardPose({ leftHook: 1 }));
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);

    // 收回格挡：回到本侧 + 屈肘 → 重新武装
    rig.feed(320, guardPose());
    debug = rig.recognizer.getDebugState();
    expect(debug.left.hookArmed).toBe(true);
    expect(debug.left.hookPhase).toBe('ready');

    rig.feed(140 + 120 + 200, hookSegment('left'));
    rig.feed(250, guardPose());
    expect(rig.of('HOOK_LEFT')).toHaveLength(2);
  });

  it('击打点调试特征：向内坐标、横摆幅度、肘部前摆与冷却状态实时可见', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(140 + 150, hookSegment('left', { extendMs: 140, holdMs: 300, retractMs: 200 }));
    const debug = rig.recognizer.getDebugState().left;
    expect(debug.valid).toBe(true);
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);
    expect(debug.inward).toBeGreaterThan(DEFAULT_RECOGNIZER_CONFIG.hookImpactInwardMin);
    expect(debug.inwardAmp).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookLateralAmpMin);
    expect(debug.elbowDrive).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookMinElbowDrive);
    expect(debug.hookArmed).toBe(false);
    expect(debug.hookCooldownLeftMs).toBeGreaterThan(0);
    expect(debug.hookPhase).toBe('cooldown');
    expect(debug.hookCooldownLeftMs).toBeLessThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookCooldownMs);
  });

  it('冷却时间内快速连续横摆只触发一次，冷却结束后可再次触发', () => {
    const rig = new Rig({ hookCooldownMs: 1000 });
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(140 + 80 + 200, hookSegment('left', { extendMs: 140, holdMs: 80, retractMs: 200 }));
    rig.feed(120, guardPose());
    // 已收回本侧并重新武装，但距上次勾拳不足 1000ms 冷却
    expect(rig.recognizer.getDebugState().left.hookArmed).toBe(true);
    rig.feed(140 + 120, (t) => guardPose({ leftHook: clamp01(t / 140) }));
    rig.feed(300, guardPose({ leftHook: 1 }));
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);

    rig.feed(400, guardPose());
    rig.feed(140 + 120 + 200, hookSegment('left'));
    rig.feed(250, guardPose());
    expect(rig.of('HOOK_LEFT')).toHaveLength(2);
  });

  it('慢速横摆过中线不触发（横摆速度与腕速不足）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(1000, (t) => guardPose({ leftHook: clamp01(t / 1000) }));
    rig.feed(300, guardPose({ leftHook: 1 }));

    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
  });

  it('低可见度关键点不触发勾拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    const segment = hookSegment('left');
    rig.feed(140 + 120 + 200, (t) => {
      const frame = segment(t);
      frame.landmarks[15] = { ...frame.landmarks[15]!, visibility: 0.2 };
      return frame;
    });
    rig.feed(200, guardPose());

    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
  });

  it('关节自由度 A：肩部不转动、仅肘部向前顶出即可触发勾拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    // shoulderZ = 0：肩部转动量为 0，仅靠肘前摆（hookElbow = 1）
    rig.feed(140 + 150, hookSegment('left', { extendMs: 140, holdMs: 300, retractMs: 200 }));
    const debug = rig.recognizer.getDebugState().left;
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);
    expect(debug.shoulderTwist).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinShoulderTwist);
    expect(debug.elbowDrive).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookMinElbowDrive);
  });

  it('关节自由度 B：肘部不前顶、仅肩部转动前伸即可触发勾拳（左右手均适用）', () => {
    const leftRig = new Rig();
    leftRig.feed(400, guardPose());
    leftRig.take();
    leftRig.feed(
      140 + 240,
      hookSegment('left', {
        extendMs: 140,
        holdMs: 300,
        retractMs: 200,
        elbowDrive: 0,
        shoulderZ: -0.05,
      }),
    );
    const leftDebug = leftRig.recognizer.getDebugState().left;
    expect(leftRig.of('HOOK_LEFT')).toHaveLength(1);
    expect(leftDebug.elbowDrive).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinElbowDrive);
    expect(leftDebug.shoulderTwist).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.hookMinShoulderTwist,
    );

    const rightRig = new Rig();
    rightRig.feed(400, guardPose());
    rightRig.take();
    rightRig.feed(
      140 + 240,
      hookSegment('right', {
        extendMs: 140,
        holdMs: 300,
        retractMs: 200,
        elbowDrive: 0,
        shoulderZ: -0.05,
      }),
    );
    const rightDebug = rightRig.recognizer.getDebugState().right;
    expect(rightRig.of('HOOK_RIGHT')).toHaveLength(1);
    expect(rightRig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rightDebug.elbowDrive).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinElbowDrive);
    expect(rightDebug.shoulderTwist).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.hookMinShoulderTwist,
    );
  });

  it('关节自由度 C：肩部不转且肘不前顶，仅凭空手横摆不触发勾拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();

    rig.feed(140 + 200, (t) => {
      if (t <= 140) {
        return guardPose({ leftHook: clamp01(t / 140), leftHookElbow: 0 });
      }
      return guardPose({ leftHook: 1, leftHookElbow: 0 });
    });
    const debug = rig.recognizer.getDebugState().left;
    expect(debug.inward).toBeGreaterThan(DEFAULT_RECOGNIZER_CONFIG.hookImpactInwardMin);
    expect(debug.inwardAmp).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.hookLateralAmpMin);
    expect(debug.elbowDrive).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinElbowDrive);
    expect(debug.shoulderTwist).toBeLessThan(DEFAULT_RECOGNIZER_CONFIG.hookMinShoulderTwist);
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
  });

  it('直拳不会误判为勾拳，勾拳不会误判为直拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(160 + 120 + 200, punchSegment('left'));
    rig.feed(250, guardPose());
    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('HOOK_RIGHT')).toHaveLength(0);
    rig.take();

    rig.feed(140 + 120 + 200, hookSegment('left'));
    rig.feed(250, guardPose());
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
  });

  it('三档灵敏度预设下同一勾拳动作都能触发（严格预设要求更完整但仍可通过）', () => {
    for (const preset of ['sensitive', 'standard', 'strict'] as const) {
      const rig = new Rig(configFromPreset(preset));
      rig.feed(400, guardPose());
      rig.take();
      rig.feed(140 + 120 + 200, hookSegment('left'));
      rig.feed(250, guardPose());
      expect(rig.of('HOOK_LEFT'), preset).toHaveLength(1);
    }
  });

  it('resetCounts 清空勾拳计数；格挡静止抗噪不会误报勾拳', () => {
    const rig = new Rig();
    rig.feed(2500, (t) => guardPose({ noise: 0.008, seed: Math.round(t) }));
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('HOOK_RIGHT')).toHaveLength(0);
    rig.take();

    rig.feed(140 + 120 + 200, hookSegment('left'));
    expect(rig.recognizer.getDebugState().counts.HOOK_LEFT).toBe(1);

    rig.recognizer.resetCounts();
    const debug = rig.recognizer.getDebugState();
    expect(debug.counts.HOOK_LEFT).toBe(0);
    expect(debug.counts.HOOK_RIGHT).toBe(0);
    expect(debug.counts.PUNCH_LEFT).toBe(0);
  });

  it('阈值实时更新：提高勾拳横摆速度阈值后同样的勾拳不再触发', () => {
    const rig = new Rig({ hookLateralSpeedMin: 50 });
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(140 + 120 + 200, hookSegment('left'));
    rig.feed(250, guardPose());
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);

    rig.recognizer.updateConfig({
      hookLateralSpeedMin: DEFAULT_RECOGNIZER_CONFIG.hookLateralSpeedMin,
    });
    rig.feed(140 + 120 + 200, hookSegment('left'));
    rig.feed(250, guardPose());
    expect(rig.of('HOOK_LEFT')).toHaveLength(1);
  });
});

describe('ActionRecognizer · 格挡', () => {
  it('垂臂 → 双手抬起保持：稳定后触发 1 次 GUARD，持续举着不重复', () => {
    const rig = new Rig();
    rig.feed(300, downPose());
    rig.feed(200, (t) => {
      const k = clamp01(t / 200);
      return buildPose({ leftDown: 1 - k, rightDown: 1 - k });
    });
    rig.feed(1200, guardPose());

    expect(rig.of('GUARD')).toHaveLength(1);
    const debug = rig.recognizer.getDebugState();
    expect(debug.guardLevel).toBe('full');
    expect(debug.guardRawLevel).toBe('full');
    expect(debug.guardConfidence).toBeGreaterThan(0.5);
    expect(debug.currentAction).toBe('GUARD');
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);

    // 继续举着也不重复触发
    rig.feed(1500, guardPose());
    expect(rig.of('GUARD')).toHaveLength(1);
  });

  it('只抬一只手是半格挡：不触发 GUARD 事件；补上另一只手才触发', () => {
    const rig = new Rig();
    rig.feed(300, downPose());
    rig.feed(700, buildPose({ rightDown: 1 }));

    let debug = rig.recognizer.getDebugState();
    expect(debug.guardLevel).toBe('half');
    expect(rig.of('GUARD')).toHaveLength(0);

    rig.feed(500, guardPose());
    expect(rig.of('GUARD')).toHaveLength(1);
    debug = rig.recognizer.getDebugState();
    expect(debug.guardLevel).toBe('full');
  });

  it('格挡放下后重新举起会再次触发 GUARD（经过释放与冷却）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.feed(600, downPose());
    expect(rig.recognizer.getDebugState().guardLevel).toBe('none');
    rig.feed(600, guardPose());

    expect(rig.of('GUARD')).toHaveLength(2);
  });

  it('格挡需要保持时间：瞬间掠过高位不触发 GUARD', () => {
    const rig = new Rig();
    rig.feed(300, downPose());
    // 只抬 100ms（小于 guardHoldMs 160ms）就放下
    rig.feed(100, guardPose());
    rig.feed(300, downPose());

    expect(rig.of('GUARD')).toHaveLength(0);
    expect(rig.recognizer.getDebugState().guardLevel).toBe('none');
  });

  it('出拳时该手离开高位：格挡从 full 降级为 half，不会误判为 GUARD', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    expect(rig.recognizer.getDebugState().guardLevel).toBe('full');
    rig.take();

    rig.feed(160, (t) => guardPose({ leftPunch: clamp01(t / 160) }));
    rig.feed(350, guardPose({ leftPunch: 1 }));

    expect(rig.of('GUARD')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
    expect(rig.recognizer.getDebugState().guardLevel).toBe('half');
    expect(rig.recognizer.getDebugState().left.guardHigh).toBe(false);
    expect(rig.recognizer.getDebugState().right.guardHigh).toBe(true);
  });
});

describe('ActionRecognizer · 闪避', () => {
  function dodgeSegment(side: 'left' | 'right'): (elapsed: number) => PoseFrame {
    const dir = side === 'left' ? -1 : 1;
    const moveMs = 240;
    const holdMs = 240;
    const backMs = 240;
    return (elapsed) => {
      let meters: number;
      if (elapsed <= moveMs) meters = (dir * 0.24 * elapsed) / moveMs;
      else if (elapsed <= moveMs + holdMs) meters = dir * 0.24;
      else meters = dir * 0.24 * Math.max(0, 1 - (elapsed - moveMs - holdMs) / backMs);
      return guardPose({ shiftX: meters });
    };
  }

  it('躯干向画面左侧快速横移触发 DODGE_LEFT', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(240 + 240 + 240, dodgeSegment('left'));
    rig.feed(300, guardPose());

    const dodges = rig.of('DODGE_LEFT');
    expect(dodges).toHaveLength(1);
    expect(rig.of('DODGE_RIGHT')).toHaveLength(0);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);

    const event = dodges[0]!;
    expect(event.side).toBe('left');
    expect(event.confidence).toBeGreaterThan(0.5);
    expect(event.metrics.speed).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.dodgeMinSpeed);
    expect(event.metrics.displacement).toBeLessThan(0);
    expect(Math.abs(event.metrics.displacement)).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.dodgeMinOffset,
    );
    expect(event.metrics.amplitude).toBeGreaterThanOrEqual(
      DEFAULT_RECOGNIZER_CONFIG.dodgeMinAmplitude,
    );

    expect(rig.recognizer.getDebugState().counts.DODGE_LEFT).toBe(1);
  });

  it('躯干向画面右侧快速横移触发 DODGE_RIGHT', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(240 + 240 + 240, dodgeSegment('right'));
    rig.feed(300, guardPose());

    expect(rig.of('DODGE_RIGHT')).toHaveLength(1);
    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
    const event = rig.of('DODGE_RIGHT')[0]!;
    expect(event.side).toBe('right');
    expect(event.metrics.displacement).toBeGreaterThan(0);
  });

  it('回到中线后可以再次闪避', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(240 + 240 + 240, dodgeSegment('left'));
    rig.feed(300, guardPose());
    rig.feed(240 + 240 + 240, dodgeSegment('left'));
    rig.feed(300, guardPose());

    expect(rig.of('DODGE_LEFT')).toHaveLength(2);
  });

  it('原地保持侧倾不会再触发（未回中不重新武装）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(240, (t) => guardPose({ shiftX: (-0.24 * t) / 240 }));
    rig.feed(2000, guardPose({ shiftX: -0.24 }));

    expect(rig.of('DODGE_LEFT')).toHaveLength(1);
  });

  it('缓慢侧移不触发闪避（峰值速度与时间窗幅度不足）', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(2200, (t) => guardPose({ shiftX: (-0.24 * t) / 2200 }));
    rig.feed(400, guardPose({ shiftX: -0.24 }));

    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
  });
});

describe('ActionRecognizer · 抗噪、缺帧与状态', () => {
  it('静止格挡 + 关键点抖动：只触发 1 次 GUARD，不产生出拳或闪避误报', () => {
    const rig = new Rig();
    rig.feed(2500, (t) => guardPose({ noise: 0.008, seed: Math.round(t) }));

    expect(rig.of('GUARD')).toHaveLength(1);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);
    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
    expect(rig.of('DODGE_RIGHT')).toHaveLength(0);
    expect(rig.recognizer.getDebugState().guardLevel).toBe('full');
  });

  it('markNoPose：清空格挡与手部状态，并标记 poseVisible=false', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    expect(rig.recognizer.getDebugState().guardLevel).toBe('full');

    rig.feed(200, null);
    const debug = rig.recognizer.getDebugState();
    expect(debug.poseVisible).toBe(false);
    expect(debug.bodyValid).toBe(false);
    expect(debug.guardLevel).toBe('none');
    expect(debug.left.valid).toBe(false);
    expect(debug.right.valid).toBe(false);
    expect(debug.currentAction).toBeNull();
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);

    // 人体重新出现后仍可正常触发
    rig.take();
    rig.feed(500, guardPose());
    rig.feed(160 + 120 + 200, punchSegment('left'));
    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
  });

  it('肩部可见度不足时躯干无效，不产生事件', () => {
    const rig = new Rig();
    const lowShoulder = { leftShoulder: 0.2, rightShoulder: 0.2 };
    rig.feed(300, guardPose({ visibility: lowShoulder }));
    rig.feed(160, (t) =>
      guardPose({ leftPunch: clamp01(t / 160), visibility: lowShoulder }),
    );
    rig.feed(200, guardPose({ leftPunch: 1, visibility: lowShoulder }));

    const debug = rig.recognizer.getDebugState();
    expect(debug.poseVisible).toBe(true);
    expect(debug.bodyValid).toBe(false);
    expect(rig.types()).toEqual([]);
  });

  it('resetCounts 清空计数与最近动作；reset 后仍可继续识别', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.feed(160 + 120 + 200, punchSegment('left'));
    expect(rig.recognizer.getDebugState().counts.PUNCH_LEFT).toBe(1);
    expect(rig.recognizer.getDebugState().counts.GUARD).toBe(1);

    rig.recognizer.resetCounts();
    let debug = rig.recognizer.getDebugState();
    expect(debug.counts.PUNCH_LEFT).toBe(0);
    expect(debug.counts.GUARD).toBe(0);
    expect(debug.currentAction).toBeNull();

    rig.recognizer.reset();
    rig.take();
    rig.feed(400, guardPose());
    rig.feed(160 + 120 + 200, punchSegment('right'));
    debug = rig.recognizer.getDebugState();
    expect(debug.counts.PUNCH_RIGHT).toBe(1);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(1);
  });

  it('阈值配置可实时更新：提高出拳速度阈值后同样的出拳不再触发', () => {
    const rig = new Rig({ punchSpeedMin: 50 });
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(160 + 120 + 200, punchSegment('left'));
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);

    rig.recognizer.updateConfig({ punchSpeedMin: DEFAULT_RECOGNIZER_CONFIG.punchSpeedMin });
    rig.feed(200, guardPose());
    rig.feed(160 + 120 + 200, punchSegment('left'));
    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
  });

  it('预设参数：灵敏预设阈值更低，严格预设阈值更高', () => {
    const sensitive = configFromPreset('sensitive');
    const standard = configFromPreset('standard');
    const strict = configFromPreset('strict');
    expect(sensitive.punchSpeedMin).toBeLessThan(standard.punchSpeedMin);
    expect(strict.punchSpeedMin).toBeGreaterThan(standard.punchSpeedMin);
    expect(sensitive.dodgeMinOffset).toBeLessThan(standard.dodgeMinOffset);
    expect(strict.dodgeMinOffset).toBeGreaterThan(standard.dodgeMinOffset);
    expect(standard).toEqual(DEFAULT_RECOGNIZER_CONFIG);
  });

  it('出拳与闪避同时需要：出拳期间没有假闪避，闪避期间没有假出拳', () => {
    const rig = new Rig();
    rig.feed(400, guardPose());
    rig.take();
    rig.feed(160 + 120 + 200, punchSegment('left'));
    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
    expect(rig.of('DODGE_RIGHT')).toHaveLength(0);

    rig.feed(300, guardPose());
    rig.feed(240 + 100 + 240, (t) => {
      let meters: number;
      if (t <= 240) meters = (-0.24 * t) / 240;
      else if (t <= 340) meters = -0.24;
      else meters = -0.24 * Math.max(0, 1 - (t - 340) / 240);
      return guardPose({ shiftX: meters });
    });
    expect(rig.of('DODGE_LEFT')).toHaveLength(1);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(1);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);
  });
});

describe('ActionRecognizer · 30fps 低帧率与噪声（真实摄像头工况回归）', () => {
  const STEP_30 = 1000 / 30;
  const NOISE = 0.012;

  function noisyFrame(
    side: 'left' | 'right',
    kind: 'punch' | 'hook',
    progress: number,
    seed: number,
    elapsedMs: number,
    degraded: boolean,
  ): PoseFrame {
    const extra: PoseOptions = { noise: NOISE, seed: seed * 1000 + Math.round(elapsedMs / 3.3) };
    if (kind === 'punch') {
      extra.leftPunch = 0;
      extra.rightPunch = 0;
      if (degraded) {
        extra.punchElbow = DEGRADED_PUNCH_TARGET.elbow;
        extra.punchWrist = DEGRADED_PUNCH_TARGET.wrist;
      }
      if (side === 'left') {
        extra.leftPunch = progress;
        if (degraded) extra.leftShoulderZ = -0.05 * progress;
      } else {
        extra.rightPunch = progress;
        if (degraded) extra.rightShoulderZ = -0.05 * progress;
      }
    } else {
      extra.leftHook = 0;
      extra.rightHook = 0;
      extra.leftHookElbow = 1;
      extra.rightHookElbow = 1;
      if (side === 'left') extra.leftHook = progress;
      else extra.rightHook = progress;
    }
    return guardPose(extra);
  }

  function runNoisy30(
    side: 'left' | 'right',
    kind: 'punch' | 'hook',
    seed: number,
    preset: RecognizerPresetId = 'standard',
    degraded = false,
  ): Rig {
    const rig = new Rig(configFromPreset(preset));
    rig.feed(500, guardPose(), STEP_30);
    const seg =
      kind === 'punch'
        ? { extendMs: 160, holdMs: 120, retractMs: 200 }
        : { extendMs: 140, holdMs: 120, retractMs: 200 };
    const total = seg.extendMs + seg.holdMs + seg.retractMs + 100;
    const frames = Math.round(total / STEP_30);
    const dt = total / frames;
    for (let i = 0; i < frames; i += 1) {
      rig.now += dt;
      const el = (i + 1) * dt;
      let progress: number;
      if (el <= seg.extendMs) progress = el / seg.extendMs;
      else if (el <= seg.extendMs + seg.holdMs) progress = 1;
      else progress = clamp01(1 - (el - seg.extendMs - seg.holdMs) / seg.retractMs);
      const frame = noisyFrame(side, kind, progress, seed, el, degraded);
      const produced = rig.recognizer.process(frame.landmarks, frame.worldLandmarks, rig.now);
      if (produced) rig.events.push(...produced);
    }
    rig.feed(600, guardPose(), STEP_30);
    return rig;
  }

  function expectedType(side: 'left' | 'right', kind: 'punch' | 'hook'): ActionEventType {
    if (kind === 'punch') return side === 'left' ? 'PUNCH_LEFT' : 'PUNCH_RIGHT';
    return side === 'left' ? 'HOOK_LEFT' : 'HOOK_RIGHT';
  }

  function strikingTypes(rig: Rig): ActionEventType[] {
    return rig
      .types()
      .filter((t) => t === 'PUNCH_LEFT' || t === 'PUNCH_RIGHT' || t === 'HOOK_LEFT' || t === 'HOOK_RIGHT');
  }

  it('30fps + 0.012 噪声：四种拳法在标准预设下逐种子稳定触发 1 次，不误判为其它拳法', () => {
    const variants: { side: 'left' | 'right'; kind: 'punch' | 'hook' }[] = [
      { side: 'left', kind: 'punch' },
      { side: 'right', kind: 'punch' },
      { side: 'left', kind: 'hook' },
      { side: 'right', kind: 'hook' },
    ];
    for (const v of variants) {
      const expected = expectedType(v.side, v.kind);
      for (let seed = 1; seed <= 12; seed += 1) {
        const rig = runNoisy30(v.side, v.kind, seed);
        expect(rig.types(), `${expected} seed=${seed}`).toEqual(
          expect.arrayContaining([expected]),
        );
        expect(strikingTypes(rig), `${expected} seed=${seed}`).toEqual([expected]);
      }
    }
  });

  it('30fps + 0.012 噪声：降级直拳（深度/伸展偏低）左右手走速度记忆 + 辅助通道，全部触发且计量真实', () => {
    for (const side of ['left', 'right'] as const) {
      const expected = expectedType(side, 'punch');
      for (let seed = 1; seed <= 12; seed += 1) {
        const rig = runNoisy30(side, 'punch', seed, 'standard', true);
        expect(strikingTypes(rig), `${expected} degraded seed=${seed}`).toEqual([expected]);
        const event = rig.of(expected)[0]!;
        // 位置类条件（reach/前伸）晚于速度峰值补齐时，事件里记录的仍是达标的速度
        expect(event.metrics.speed).toBeGreaterThanOrEqual(DEFAULT_RECOGNIZER_CONFIG.punchSpeedMin);
        expect(event.metrics.extension).toBeGreaterThanOrEqual(
          DEFAULT_RECOGNIZER_CONFIG.punchAssistExtMin,
        );
        expect(event.confidence).toBeGreaterThan(0.5);
      }
    }
  });

  it('30fps 下灵敏/标准预设的快速收拳不会触发第二次判定（预备证据只采信上次出拳之后的帧）', () => {
    for (const preset of ['sensitive', 'standard'] as const) {
      for (const side of ['left', 'right'] as const) {
        const expected = expectedType(side, 'punch');
        for (let seed = 1; seed <= 12; seed += 1) {
          const rig = runNoisy30(side, 'punch', seed, preset);
          expect(strikingTypes(rig), `${preset} ${expected} seed=${seed}`).toEqual([expected]);
        }
      }
    }
  });

  it('30fps 静止格挡 + 噪声 0.02：4 秒内只有 1 次 GUARD，无出拳/勾拳/闪避误报', () => {
    const rig = new Rig();
    rig.feed(
      4000,
      (elapsed) => guardPose({ noise: 0.02, seed: 7000 + Math.round(elapsed / 3.3) }),
      STEP_30,
    );
    expect(rig.of('GUARD')).toHaveLength(1);
    expect(rig.of('PUNCH_LEFT')).toHaveLength(0);
    expect(rig.of('PUNCH_RIGHT')).toHaveLength(0);
    expect(rig.of('HOOK_LEFT')).toHaveLength(0);
    expect(rig.of('HOOK_RIGHT')).toHaveLength(0);
    expect(rig.of('DODGE_LEFT')).toHaveLength(0);
    expect(rig.of('DODGE_RIGHT')).toHaveLength(0);
  });
});
