import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { buildPose, type PoseOptions } from '../unit/visionFixtures';

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console.error: ${message.text()}`);
  });
  return errors;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 确定性录制姿态序列：格挡 → 左直拳 → 右直拳 → 左勾拳 → 右勾拳（每段之间回到格挡） */
function buildTimeline(): { frames: Array<{ offsetMs: number; landmarks: unknown; worldLandmarks: unknown }>; totalMs: number } {
  const FRAME_MS = 1000 / 60;
  const frames: Array<{ offsetMs: number; landmarks: unknown; worldLandmarks: unknown }> = [];
  let t = 0;
  const segment = (durationMs: number, pose: (elapsedMs: number) => PoseOptions) => {
    const count = Math.max(1, Math.round(durationMs / FRAME_MS));
    const dt = durationMs / count;
    for (let i = 0; i < count; i += 1) {
      const elapsed = (i + 1) * dt;
      const frame = buildPose(pose(elapsed));
      frames.push({ offsetMs: t, landmarks: frame.landmarks, worldLandmarks: frame.worldLandmarks });
      t += dt;
    }
  };
  const swing = (
    key: 'leftPunch' | 'rightPunch' | 'leftHook' | 'rightHook',
    extendMs: number,
    holdMs: number,
    retractMs: number,
  ) => (elapsed: number): PoseOptions => {
    let progress: number;
    if (elapsed <= extendMs) progress = clamp01(elapsed / extendMs);
    else if (elapsed <= extendMs + holdMs) progress = 1;
    else progress = clamp01(1 - (elapsed - extendMs - holdMs) / retractMs);
    const opts: PoseOptions = {};
    if (key === 'leftPunch') opts.leftPunch = progress;
    else if (key === 'rightPunch') opts.rightPunch = progress;
    else if (key === 'leftHook') {
      opts.leftHook = progress;
      opts.leftHookElbow = 1;
    } else {
      opts.rightHook = progress;
      opts.rightHookElbow = 1;
    }
    return opts;
  };
  segment(600, () => ({}));
  segment(480, swing('leftPunch', 160, 120, 200));
  segment(500, () => ({}));
  segment(480, swing('rightPunch', 160, 120, 200));
  segment(500, () => ({}));
  segment(460, swing('leftHook', 140, 120, 200));
  segment(500, () => ({}));
  segment(460, swing('rightHook', 140, 120, 200));
  segment(400, () => ({}));
  return { frames, totalMs: t };
}

interface RuntimeSample {
  t: number;
  frameSeq: number;
  lValid: boolean;
  lTx: number;
  lTd: number;
  lAx: number;
  lPred: boolean;
  lSpeed: number;
  lRot: number;
  lWx: number;
  rValid: boolean;
  rTx: number;
  rTd: number;
  rAx: number;
  rPred: boolean;
  rSpeed: number;
  rRot: number;
  rWx: number;
}

interface SampleWindow {
  __syncSamples?: RuntimeSample[];
  __syncSampler?: number;
  __rbGloveRuntime?: {
    getDebugSnapshot: (now: number) => Record<string, unknown>;
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2 : (sorted[mid] ?? 0);
}

async function openSyncLab(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('home-page')).toBeVisible();
  await expect(page.getByTestId('home-nav-sync')).toBeVisible();
  await page.getByTestId('home-nav-sync').click();
  await expect(page.getByTestId('sync-page')).toBeVisible();
}

test.describe('REAL BOXING 同步实验室（第一人称拳套实时同步 · 延迟监测）', () => {
  test('真实摄像头链路（假设备）：监测面板全部为实测值，无人体时如实显示无样本/未追踪，预测开关与指标清空可用', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    const externalRequests: string[] = [];
    page.on('request', (request) => {
      const url = request.url();
      if (/^https?:\/\//.test(url) && !url.startsWith('http://localhost:5173')) externalRequests.push(url);
    });

    await openSyncLab(page);
    await expect(page.getByTestId('sync-camera-status')).toHaveAttribute('data-status', 'idle');

    // 推理引擎：优先 Web Worker，本地 WASM + 模型
    await expect(page.getByTestId('sync-engine-info')).toHaveAttribute('data-status', 'ready', {
      timeout: 60_000,
    });
    const kind = await page.getByTestId('sync-engine-info').getAttribute('data-kind');
    const delegate = await page.getByTestId('sync-engine-info').getAttribute('data-delegate');
    expect(['worker', 'main']).toContain(kind);
    expect(['GPU', 'CPU']).toContain(delegate);

    // 未开启摄像头、尚未采样：所有测量值显示 “—”/空，没有任何伪造数据
    await expect(page.getByTestId('sync-camera-fps')).toHaveAttribute('data-value', '');
    await expect(page.getByTestId('sync-render-fps')).toHaveAttribute('data-value', '');
    await expect(page.getByTestId('sync-latency-frame')).toHaveAttribute('data-count', '0');
    await expect(page.getByTestId('sync-p95-status')).toHaveAttribute('data-status', 'insufficient');

    // 预测补偿开关（默认开启 → 关闭 → 开启）
    const toggle = page.getByTestId('sync-prediction-toggle');
    await expect(toggle).toHaveAttribute('data-enabled', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-enabled', 'false');
    await expect(page.getByTestId('sync-prediction')).toHaveAttribute('data-enabled', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-enabled', 'true');

    // 开启摄像头（假设备：只有彩条画面，没有人体）
    await page.getByTestId('sync-enable-camera').click();
    await expect(page.getByTestId('sync-camera-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('sync-video')).toBeVisible();
    await expect(page.getByTestId('sync-loop-state')).toHaveAttribute('data-running', 'true');
    await expect(page.getByTestId('sync-skeleton')).toBeVisible();
    await expect(page.getByTestId('sync-trajectory')).toBeVisible();

    // 真实测量值陆续出现：摄像头帧率、推理耗时、渲染帧率、结果年龄、推理频率、丢帧计数
    await expect
      .poll(async () => Number(await page.getByTestId('sync-camera-fps').getAttribute('data-value')), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    await expect
      .poll(async () => Number(await page.getByTestId('sync-inference-ms').getAttribute('data-value')), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    await expect
      .poll(async () => Number(await page.getByTestId('sync-render-fps').getAttribute('data-value')), {
        timeout: 20_000,
      })
      .toBeGreaterThan(20);
    await expect
      .poll(async () => Number(await page.getByTestId('sync-result-age').getAttribute('data-value')), {
        timeout: 20_000,
      })
      .toBeGreaterThanOrEqual(0);
    await expect
      .poll(async () => Number(await page.getByTestId('sync-detection-fps').getAttribute('data-value')), {
        timeout: 20_000,
      })
      .toBeGreaterThan(0);
    const dropped = Number(await page.getByTestId('sync-dropped-frames').getAttribute('data-value'));
    expect(dropped).toBeGreaterThanOrEqual(0);

    // 假设备没有人体：手腕如实“未追踪”，不发生任何凭空跟手 → 延迟通道无样本、判定为样本不足
    await expect(page.getByTestId('sync-left-wrist')).toHaveAttribute('data-tracking', 'false');
    await expect(page.getByTestId('sync-left-wrist')).toHaveAttribute('data-valid', 'false');
    await expect(page.getByTestId('sync-right-wrist')).toHaveAttribute('data-tracking', 'false');
    await expect(page.getByTestId('sync-current-action')).toHaveAttribute('data-action', 'none');
    await expect(page.getByTestId('sync-latency-frame')).toHaveAttribute('data-count', '0');
    await expect(page.getByTestId('sync-p95-status')).toHaveAttribute('data-status', 'insufficient');
    await expect(page.getByTestId('sync-p95-status')).toHaveAttribute('data-within-target', '');
    await expect(page.getByTestId('vision-event-row')).toHaveCount(0);

    const measured = {
      kind,
      delegate,
      cameraFps: Number(await page.getByTestId('sync-camera-fps').getAttribute('data-value')),
      detectionFps: Number(await page.getByTestId('sync-detection-fps').getAttribute('data-value')),
      renderFps: Number(await page.getByTestId('sync-render-fps').getAttribute('data-value')),
      inferenceMs: Number(await page.getByTestId('sync-inference-ms').getAttribute('data-value')),
      inferenceMaxMs: Number(await page.getByTestId('sync-inference-ms').getAttribute('data-max')),
      resultAgeMs: Number(await page.getByTestId('sync-result-age').getAttribute('data-value')),
      droppedFrames: dropped,
    };
    expect(measured.inferenceMaxMs).toBeGreaterThanOrEqual(measured.inferenceMs);
    fs.mkdirSync('test-results', { recursive: true });
    fs.writeFileSync(
      path.join('test-results', 'sync-lab-camera-metrics.json'),
      JSON.stringify(measured, null, 2),
    );

    // 预测开关关闭 → runtime 调试快照如实反映
    await toggle.click();
    await expect(page.getByTestId('sync-prediction')).toHaveAttribute('data-enabled', 'false');
    await toggle.click();
    await expect(page.getByTestId('sync-prediction')).toHaveAttribute('data-enabled', 'true');

    // 停止摄像头：循环停止、视频释放、所有指标回落为无样本（不保留旧值冒充实时）
    await page.getByTestId('sync-stop-camera').click();
    await expect(page.getByTestId('sync-camera-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.locator('video')).toHaveCount(0);
    await expect(page.getByTestId('sync-camera-fps')).toHaveAttribute('data-value', '');
    await expect(page.getByTestId('sync-render-fps')).toHaveAttribute('data-value', '');
    await expect(page.getByTestId('sync-loop-state')).toHaveAttribute('data-running', 'false');

    expect(externalRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('确定性姿态回放（与真实摄像头同一后处理链路）：四种拳法 → 拳套跟手、左右映射、勾直拳区分、不重复触发、自然回位、实测延迟', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openSyncLab(page);
    await expect(page.getByTestId('sync-engine-info')).toHaveAttribute('data-status', 'ready', {
      timeout: 60_000,
    });
    await page.getByTestId('sync-enable-camera').click();
    await expect(page.getByTestId('sync-camera-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('sync-loop-state')).toHaveAttribute('data-running', 'true');
    // 等 VisionLoop 建立并发布首帧（假摄像头无人体）
    await expect
      .poll(async () => Number(await page.getByTestId('sync-result-age').getAttribute('data-value')), {
        timeout: 20_000,
      })
      .toBeGreaterThanOrEqual(0);

    const { frames, totalMs } = buildTimeline();

    // 在页面内按 25ms 采样 GloveRuntime 真实调试快照（A 系统输出）
    await page.evaluate(() => {
      const w = window as unknown as SampleWindow;
      const samples: RuntimeSample[] = [];
      w.__syncSamples = samples;
      w.__syncSampler = window.setInterval(() => {
        const rt = w.__rbGloveRuntime;
        if (!rt) return;
        const s = rt.getDebugSnapshot(performance.now()) as {
          frameSeq: number;
          left: Record<string, number | boolean>;
          right: Record<string, number | boolean>;
        };
        samples.push({
          t: performance.now(),
          frameSeq: s.frameSeq,
          lValid: Boolean(s.left.valid),
          lTx: Number(s.left.targetX),
          lTd: Number(s.left.targetDepth),
          lAx: Number(s.left.actualX),
          lPred: Boolean(s.left.predicted),
          lSpeed: Number(s.left.speed),
          lRot: Number(s.left.rotation),
          lWx: Number(s.left.wristX),
          rValid: Boolean(s.right.valid),
          rTx: Number(s.right.targetX),
          rTd: Number(s.right.targetDepth),
          rAx: Number(s.right.actualX),
          rPred: Boolean(s.right.predicted),
          rSpeed: Number(s.right.speed),
          rRot: Number(s.right.rotation),
          rWx: Number(s.right.wristX),
        });
      }, 25);
    });

    // 开始按真实时间回放录制姿态序列（非循环）
    const startedAt = await page.evaluate((input) => {
      const w = window as unknown as { __rbDevPose?: { play: (f: unknown, o: unknown) => void } };
      w.__rbDevPose!.play(input, { loop: false });
      return performance.now();
    }, frames);

    // 等回放结束 + 追踪丢失后的真实推理恢复
    await page.waitForTimeout(Math.ceil(totalMs) + 700);

    const samples = await page.evaluate(() => {
      const w = window as unknown as SampleWindow;
      if (w.__syncSampler !== undefined) window.clearInterval(w.__syncSampler);
      return w.__syncSamples ?? [];
    });

    const active = samples.filter((s) => s.t >= startedAt + 150 && s.t <= startedAt + totalMs - 60);
    expect(active.length).toBeGreaterThan(80);
    // 整段回放期间两侧持续有效追踪（快速出拳不跟丢）
    expect(active.filter((s) => !s.lValid || !s.rValid)).toHaveLength(0);

    // 守备基线 + 左右映射：左腕/左拳套始终在左侧，右腕/右拳套始终在右侧
    const base = active.slice(0, 8);
    const lGuard = median(base.map((s) => s.lTx));
    const rGuard = median(base.map((s) => s.rTx));
    expect(lGuard).toBeGreaterThan(0.32);
    expect(lGuard).toBeLessThan(0.4);
    expect(rGuard).toBeGreaterThan(0.6);
    expect(rGuard).toBeLessThan(0.68);
    for (const s of base) {
      expect(s.lWx).toBeLessThan(0.5);
      expect(s.rWx).toBeGreaterThan(0.5);
      expect(s.lTx).toBeLessThan(0.5);
      expect(s.rTx).toBeGreaterThan(0.5);
    }
    const guardRotL = median(base.map((s) => s.lRot));
    const guardRotR = median(base.map((s) => s.rRot));
    const guardDepthL = median(base.map((s) => s.lTd));
    const guardDepthR = median(base.map((s) => s.rTd));

    // 左直拳：左拳套向左/向前（深度明显增大）；右拳套保持守备位
    expect(Math.min(...active.map((s) => s.lTx))).toBeLessThan(lGuard - 0.09);
    expect(Math.max(...active.map((s) => s.lTd))).toBeGreaterThan(0.5);
    // 右直拳：右拳套向右/向前
    expect(Math.max(...active.map((s) => s.rTx))).toBeGreaterThan(rGuard + 0.09);
    expect(Math.max(...active.map((s) => s.rTd))).toBeGreaterThan(0.5);

    // 左勾拳：横向弧线摆过中线、旋转自然变化、前向深度保持低位（不同于直拳）
    const lHookPeak = active.reduce((best, s) => (s.lTx > best.lTx ? s : best), active[0]!);
    expect(lHookPeak.lTx).toBeGreaterThan(0.6);
    expect(lHookPeak.lTd).toBeLessThan(0.45);
    expect(Math.abs(lHookPeak.lRot - guardRotL)).toBeGreaterThan(0.25);
    // 右勾拳：镜像横摆过中线，深度同样保持低位
    const rHookPeak = active.reduce((best, s) => (s.rTx < best.rTx ? s : best), active[0]!);
    expect(rHookPeak.rTx).toBeLessThan(0.4);
    expect(rHookPeak.rTd).toBeLessThan(0.45);
    expect(Math.abs(rHookPeak.rRot - guardRotR)).toBeGreaterThan(0.25);
    // 勾拳与直拳轨迹不同（直拳深度峰值 > 0.5，勾拳峰值 < 0.45）
    expect(rHookPeak.rTd).toBeLessThan(Math.max(...active.map((s) => s.rTd)) - 0.1);

    // 独立跟手：左手运动时右手套不动，右手运动时左手套不动
    const leftMoving = active.filter((s) => s.lSpeed > 0.45);
    const rightMoving = active.filter((s) => s.rSpeed > 0.45);
    expect(leftMoving.length).toBeGreaterThan(3);
    expect(rightMoving.length).toBeGreaterThan(3);
    for (const s of leftMoving) expect(Math.abs(s.rTx - rGuard)).toBeLessThan(0.05);
    for (const s of rightMoving) expect(Math.abs(s.lTx - lGuard)).toBeLessThan(0.05);

    // 短时外推预测补偿在快速出拳时实际生效过
    expect(active.some((s) => s.lPred || s.rPred)).toBe(true);

    // 自然回位：末段回到守备位（动作结束后不是继续执行预设动画，而是跟随真实回到守备）
    const tail = samples.filter(
      (s) => s.t >= startedAt + totalMs - 200 && s.t <= startedAt + totalMs - 40,
    );
    expect(tail.length).toBeGreaterThanOrEqual(4);
    for (const s of tail) {
      expect(s.lValid).toBe(true);
      expect(s.rValid).toBe(true);
      expect(Math.abs(s.lTx - lGuard)).toBeLessThan(0.05);
      expect(Math.abs(s.rTx - rGuard)).toBeLessThan(0.05);
      // 前向深度也回到守备基线（直拳峰值 > 0.5，此处已回落）
      expect(Math.abs(s.lTd - guardDepthL)).toBeLessThan(0.06);
      expect(Math.abs(s.rTd - guardDepthR)).toBeLessThan(0.06);
    }

    // ---------- B 系统：识别事件（四种拳法各 1 次，动作 ID 唯一，无重复触发） ----------
    await expect.poll(async () => page.getByTestId('vision-event-row').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
    const readRows = async (): Promise<Array<{ type: string; id: string }>> =>
      page.getByTestId('vision-event-row').evaluateAll((els) =>
        els.map((el) => ({
          type: el.getAttribute('data-type') ?? '',
          id: el.getAttribute('data-action-id') ?? '',
        })),
      );
    const PUNCH_TYPES = ['PUNCH_LEFT', 'PUNCH_RIGHT', 'HOOK_LEFT', 'HOOK_RIGHT'];
    const countPunches = (rows: Array<{ type: string }>) => {
      const counts: Record<string, number> = {};
      for (const t of PUNCH_TYPES) counts[t] = rows.filter((r) => r.type === t).length;
      return counts;
    };
    // 等回放结束后的真实推理恢复（假摄像头无人体）：识别器如实丢失追踪
    await expect(page.getByTestId('sync-left-wrist')).toHaveAttribute('data-tracking', 'false', {
      timeout: 10_000,
    });
    const rowsFirst = await readRows();
    const countsFirst = countPunches(rowsFirst);
    expect(countsFirst).toEqual({
      PUNCH_LEFT: 1,
      PUNCH_RIGHT: 1,
      HOOK_LEFT: 1,
      HOOK_RIGHT: 1,
    });
    // 再等待一段时间：没有新的拳法事件（一次真实动作只触发一次）
    await page.waitForTimeout(900);
    const rowsSecond = await readRows();
    expect(countPunches(rowsSecond)).toEqual(countsFirst);
    const punchRows = rowsSecond.filter((r) => PUNCH_TYPES.includes(r.type));
    const ids = punchRows.map((r) => r.id);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(4);

    // 攻击启动延迟（仅对局中测量）在本页应为 0 样本；其余通道均为真实测量
    const latency = {
      frame: {
        count: Number(await page.getByTestId('sync-latency-frame').getAttribute('data-count')),
        p50: Number(await page.getByTestId('sync-latency-frame').getAttribute('data-p50')),
        p95: Number(await page.getByTestId('sync-latency-frame').getAttribute('data-p95')),
        max: Number(await page.getByTestId('sync-latency-frame').getAttribute('data-max')),
      },
      strike: {
        count: Number(await page.getByTestId('sync-latency-strike').getAttribute('data-count')),
        p95: Number(await page.getByTestId('sync-latency-strike').getAttribute('data-p95')),
      },
      recognize: {
        count: Number(await page.getByTestId('sync-latency-recognize').getAttribute('data-count')),
        p50: Number(await page.getByTestId('sync-latency-recognize').getAttribute('data-p50')),
        p95: Number(await page.getByTestId('sync-latency-recognize').getAttribute('data-p95')),
        last: Number(await page.getByTestId('sync-latency-recognize').getAttribute('data-last')),
      },
      attackCount: Number(await page.getByTestId('sync-latency-attack').getAttribute('data-count')),
    };
    expect(latency.frame.count).toBeGreaterThan(30);
    expect(latency.frame.p95).toBeGreaterThan(0);
    expect(latency.strike.count).toBeGreaterThanOrEqual(4);
    expect(latency.strike.p95).toBeGreaterThan(0);
    expect(latency.recognize.count).toBeGreaterThanOrEqual(4);
    expect(latency.recognize.p50).toBeGreaterThan(0);
    expect(latency.recognize.last).toBeGreaterThan(0);
    expect(latency.attackCount).toBe(0);

    // P95 判定与实测值一致（不伪造达标）
    const verdict = page.getByTestId('sync-p95-status');
    const status = await verdict.getAttribute('data-status');
    expect(['pass', 'fail']).toContain(status);
    const p95Attr = Number(await verdict.getAttribute('data-p95'));
    expect(p95Attr).toBeCloseTo(latency.frame.p95, 1);
    await expect(verdict).toHaveAttribute(
      'data-within-target',
      latency.frame.p95 < 100 ? 'true' : 'false',
    );

    // 清空延迟统计：计数归零后继续累积新样本
    await page.getByTestId('sync-reset-metrics').click();
    await expect
      .poll(async () => Number(await page.getByTestId('sync-latency-frame').getAttribute('data-count')))
      .toBeLessThan(latency.frame.count);

    const summary = {
      note: 'dev pose replay (same post-processing pipeline as real camera; no real person/camera inference)',
      samples: samples.length,
      frameLatencyMs: latency.frame,
      strikeLatencyMs: latency.strike,
      recognizeLatencyMs: latency.recognize,
      predictionsApplied: active.filter((s) => s.lPred || s.rPred).length,
      guardBaseline: { leftX: Number(lGuard.toFixed(4)), rightX: Number(rGuard.toFixed(4)) },
      leftGloveMinX: Number(Math.min(...active.map((s) => s.lTx)).toFixed(4)),
      rightGloveMaxX: Number(Math.max(...active.map((s) => s.rTx)).toFixed(4)),
      leftHookPeak: { x: Number(lHookPeak.lTx.toFixed(4)), depth: Number(lHookPeak.lTd.toFixed(4)) },
      rightHookPeak: { x: Number(rHookPeak.rTx.toFixed(4)), depth: Number(rHookPeak.rTd.toFixed(4)) },
      punchEventIds: ids,
    };
    fs.mkdirSync('test-results', { recursive: true });
    fs.writeFileSync(
      path.join('test-results', 'sync-lab-replay-metrics.json'),
      JSON.stringify(summary, null, 2),
    );

    expect(errors).toEqual([]);
  });
});
