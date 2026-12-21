import { describe, expect, it } from 'vitest';
import { GloveTracker } from '../../src/vision/glove/GloveTracker';
import { buildPose, FIXTURE_ASPECT, type PoseOptions } from './visionFixtures';

const FRAME_MS = 1000 / 60;

function drive(
  tracker: GloveTracker,
  startMs: number,
  frames: number,
  opts: PoseOptions | ((index: number) => PoseOptions),
  stepMs = FRAME_MS,
): number {
  let t = startMs;
  for (let i = 0; i < frames; i += 1) {
    const pose = buildPose(typeof opts === 'function' ? opts(i) : opts);
    tracker.update(pose.landmarks, pose.worldLandmarks, t, FIXTURE_ASPECT);
    t += stepMs;
  }
  return t;
}

function range(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
}

describe('GloveTracker 拳套实时跟手（A 系统）', () => {
  it('左右手映射：镜像画面中左手套始终在左、右手套始终在右，不随原始图像坐标颠倒', () => {
    const tracker = new GloveTracker();
    drive(tracker, 100, 30, {});
    expect(tracker.left.tracking).toBe(true);
    expect(tracker.right.tracking).toBe(true);
    // 夹具中玩家左肩在世界 x<0，未镜像图像里出现在右侧；映射后必须回到画面左侧
    expect(tracker.left.wristX).toBeLessThan(0.5);
    expect(tracker.right.wristX).toBeGreaterThan(0.5);
    expect(tracker.left.x).toBeLessThan(0.5);
    expect(tracker.right.x).toBeGreaterThan(0.5);
    expect(tracker.left.x).toBeLessThan(tracker.right.x);
    // 守备位与解析目标一致：0.5 + relX * xGain
    expect(tracker.left.x).toBeCloseTo(0.362, 1);
    expect(tracker.right.x).toBeCloseTo(0.638, 1);
  });

  it('左直拳：只有左手套跟随（向左/向前），右手套不受影响；起始帧被记录且不重复', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 30, {});
    const beforeX = tracker.left.x;
    const beforeDepth = tracker.left.depth;
    const beforeRightX = tracker.right.x;
    expect(tracker.left.onsetCount).toBe(0);

    t = drive(tracker, t, 8, (i) => ({ leftPunch: (i + 1) / 8 }));
    // 真实手腕一动，拳套当帧就开始移动
    expect(beforeX - tracker.left.x).toBeGreaterThan(0.05);
    expect(tracker.left.speed).toBeGreaterThan(0.4);
    expect(tracker.left.depth).toBeGreaterThan(beforeDepth + 0.05);
    expect(tracker.left.onsetAt).not.toBeNull();
    expect(tracker.left.onsetCount).toBe(1);
    // 右手完全未动
    expect(Math.abs(tracker.right.x - beforeRightX)).toBeLessThan(0.03);
    expect(tracker.right.onsetCount).toBe(0);

    // 停住 → 收回 → 长静止：起始标记清除，计数不再增加
    t = drive(tracker, t, 10, { leftPunch: 1 });
    t = drive(tracker, t, 12, (i) => ({ leftPunch: 1 - (i + 1) / 12 }));
    drive(tracker, t, 60, {});
    expect(tracker.left.onsetAt).toBeNull();
    expect(tracker.left.tracking).toBe(true);
  });

  it('右直拳：只有右手套跟随（向右/向前），左手套不受影响', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 30, {});
    const beforeRightX = tracker.right.x;
    const beforeLeftX = tracker.left.x;
    t = drive(tracker, t, 8, (i) => ({ rightPunch: (i + 1) / 8 }));
    expect(tracker.right.x - beforeRightX).toBeGreaterThan(0.05);
    expect(tracker.right.speed).toBeGreaterThan(0.4);
    expect(tracker.right.onsetCount).toBe(1);
    expect(Math.abs(tracker.left.x - beforeLeftX)).toBeLessThan(0.03);
    expect(tracker.left.onsetCount).toBe(0);
    t = drive(tracker, t, 12, (i) => ({ rightPunch: 1 - (i + 1) / 12 }));
    drive(tracker, t, 60, {});
    expect(tracker.right.onsetAt).toBeNull();
  });

  it('左勾拳：横向弧线摆过中线、旋转自然变化，前向深度保持低位（与直拳轨迹不同）', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 30, {});
    const x0 = tracker.left.x;
    const rot0 = tracker.left.rotation;
    const rightX0 = tracker.right.x;
    t = drive(tracker, t, 10, (i) => ({ leftHook: (i + 1) / 10 }));
    t = drive(tracker, t, 6, { leftHook: 1 });
    // 横向位移大且从左侧摆过中线到右侧
    expect(tracker.left.x - x0).toBeGreaterThan(0.15);
    expect(tracker.left.x).toBeGreaterThan(0.55);
    // 屈肘横摆：前向深度远低于直拳（直拳 depth 会升到 0.5 以上）
    expect(tracker.left.depth).toBeLessThan(0.45);
    // 拳套随前臂方向自然旋转
    expect(Math.abs(tracker.left.rotation - rot0)).toBeGreaterThan(0.25);
    // 右手不受影响
    expect(Math.abs(tracker.right.x - rightX0)).toBeLessThan(0.03);
    expect(tracker.right.onsetCount).toBe(0);
    expect(tracker.left.onsetCount).toBeGreaterThanOrEqual(1);
  });

  it('右勾拳：右手套向左侧横摆过中线，旋转与左手镜像', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 30, {});
    const x0 = tracker.right.x;
    const rot0 = tracker.right.rotation;
    const leftX0 = tracker.left.x;
    t = drive(tracker, t, 10, (i) => ({ rightHook: (i + 1) / 10 }));
    t = drive(tracker, t, 6, { rightHook: 1 });
    expect(x0 - tracker.right.x).toBeGreaterThan(0.15);
    expect(tracker.right.x).toBeLessThan(0.45);
    expect(tracker.right.depth).toBeLessThan(0.45);
    expect(Math.abs(tracker.right.rotation - rot0)).toBeGreaterThan(0.25);
    expect(Math.abs(tracker.left.x - leftX0)).toBeLessThan(0.03);
    expect(tracker.left.onsetCount).toBe(0);
  });

  it('静止抖动抑制：One Euro 滤波后位置抖动显著小于原始输入，速度保持低位', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 40, { noise: 0.012, seed: 7 });
    const filtered: number[] = [];
    const raw: number[] = [];
    const speeds: number[] = [];
    for (let i = 0; i < 90; i += 1) {
      const pose = buildPose({ noise: 0.012, seed: 1000 + i });
      tracker.update(pose.landmarks, pose.worldLandmarks, t, FIXTURE_ASPECT);
      t += FRAME_MS;
      if (i >= 30) {
        filtered.push(tracker.left.x);
        raw.push(tracker.left.rawX);
        speeds.push(tracker.left.speed);
      }
    }
    expect(range(filtered)).toBeLessThan(range(raw) * 0.75);
    expect(range(filtered)).toBeLessThan(0.03);
    expect(Math.max(...speeds)).toBeLessThan(0.55);
  });

  it('可见度不足 / 无人体：lostAfterMs 宽限期内保留最后位姿并停止外推（不把拳套打回守备位），超过宽限期才判定追踪丢失，恢复后重新跟随', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 10, {});
    expect(tracker.left.tracking).toBe(true);
    expect(tracker.right.tracking).toBe(true);
    const lastX = tracker.left.x;

    // 单帧左手腕低可见度：本帧未看到（visible=false），但宽限期内保持追踪与最后位置，速度清零
    t = drive(tracker, t, 1, { visibility: { leftWrist: 0.1 } });
    expect(tracker.left.visible).toBe(false);
    expect(tracker.left.tracking).toBe(true);
    expect(tracker.left.x).toBe(lastX);
    expect(tracker.left.vx).toBe(0);
    expect(tracker.left.vDepth).toBe(0);
    expect(tracker.left.onsetAt).toBeNull();
    expect(tracker.right.visible).toBe(true);
    expect(tracker.right.tracking).toBe(true);

    // 下一帧恢复可见：继续跟随并回到守备位
    t = drive(tracker, t, 20, {});
    expect(tracker.left.visible).toBe(true);
    expect(tracker.left.tracking).toBe(true);
    expect(tracker.left.x).toBeCloseTo(0.362, 1);

    // 连续无人体：lostAfterMs 宽限期内仍保留，超过后才两侧都判定追踪丢失
    const lostStart = t;
    tracker.update(null, null, lostStart, FIXTURE_ASPECT);
    expect(tracker.left.tracking).toBe(true);
    expect(tracker.left.visible).toBe(false);
    expect(tracker.right.tracking).toBe(true);
    for (let ms = 50; ms <= 200; ms += 50) {
      tracker.update(null, null, lostStart + ms, FIXTURE_ASPECT);
      expect(tracker.left.tracking).toBe(true);
      expect(tracker.right.tracking).toBe(true);
    }
    tracker.update(null, null, lostStart + 250, FIXTURE_ASPECT);
    expect(tracker.left.tracking).toBe(false);
    expect(tracker.right.tracking).toBe(false);

    // 恢复后重新跟随
    t = drive(tracker, lostStart + 300, 20, {});
    expect(tracker.left.tracking).toBe(true);
    expect(tracker.right.tracking).toBe(true);
    expect(tracker.left.x).toBeCloseTo(0.362, 1);
  });

  it('运动学指标：置信度取肩肘腕最低可见度，肘角/腕肩距离/肩部转动随直拳变化', () => {
    const tracker = new GloveTracker();
    let t = drive(tracker, 100, 30, {
      visibility: { leftShoulder: 0.9, leftElbow: 0.8, leftWrist: 0.7 },
    });
    expect(tracker.left.confidence).toBeCloseTo(0.7, 5);
    expect(tracker.right.confidence).toBeCloseTo(1, 5);
    expect(tracker.left.elbowAngle).toBeGreaterThan(20);
    expect(tracker.left.elbowAngle).toBeLessThan(80);
    expect(tracker.left.reach).toBeGreaterThan(0.3);
    expect(tracker.left.reach).toBeLessThan(0.8);

    t = drive(tracker, t, 30, { leftPunch: 1, leftShoulderZ: -0.05 });
    expect(tracker.left.elbowAngle).toBeGreaterThan(150);
    expect(tracker.left.reach).toBeGreaterThan(1.0);
    expect(tracker.left.shoulderTwist).toBeGreaterThan(0.05);
    expect(tracker.left.forward).toBeGreaterThan(0.5);
    expect(tracker.left.direction).not.toBeNaN();
  });

  it('glovePointToView 将拳套位姿反算回镜像画面坐标，与真实手腕位置一致（延迟对比叠加层依据）', () => {
    const tracker = new GloveTracker();
    drive(tracker, 100, 40, {});
    const gx = tracker.left.x;
    const gy = tracker.left.y;
    const wx = tracker.left.wristX;
    const wy = tracker.left.wristY;
    const p = tracker.glovePointToView('left', gx, gy);
    expect(p).not.toBeNull();
    expect(p!.x).toBeCloseTo(wx, 2);
    expect(p!.y).toBeCloseTo(wy, 2);

    const r = tracker.glovePointToView('right', tracker.right.x, tracker.right.y);
    expect(r).not.toBeNull();
    expect(r!.x).toBeCloseTo(tracker.right.wristX, 2);
    expect(r!.y).toBeCloseTo(tracker.right.wristY, 2);
  });

  it('校准档作为锚点初值，随后由实时肩部缓动跟随；reset 后需要重新建立锚点', () => {
    const tracker = new GloveTracker();
    expect(tracker.glovePointToView('left', 0.3, 0.5)).toBeNull();
    tracker.applyCalibration({ centerX: 0.9, shoulderWidth: 0.3, aspect: FIXTURE_ASPECT });
    tracker.applyCalibration(null);
    const anchor = tracker.getAnchor();
    expect(anchor.isoX).toBeCloseTo(0.9, 5);
    expect(anchor.shoulderWidth).toBeCloseTo(0.3, 5);

    let t = drive(tracker, 100, 1, {});
    expect(tracker.getAnchor().isoX).toBeCloseTo(0.9, 2);
    t = drive(tracker, t, 90, {});
    expect(tracker.getAnchor().isoX).toBeLessThan(0.75);
    expect(tracker.getAnchor().isoX).toBeGreaterThan(0.6);
    expect(tracker.glovePointToView('left', tracker.left.x, tracker.left.y)).not.toBeNull();

    tracker.reset();
    expect(tracker.left.tracking).toBe(false);
    expect(tracker.left.onsetAt).toBeNull();
    expect(tracker.glovePointToView('left', 0.3, 0.5)).toBeNull();
  });
});
