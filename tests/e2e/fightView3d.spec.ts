import { expect, test, type Page } from '@playwright/test';
import { buildPose, type PoseOptions } from '../unit/visionFixtures';

type ReplayFrame = { offsetMs: number; landmarks: unknown; worldLandmarks: unknown };

/** 确定性姿态回放：格挡 → 左直拳 → 格挡（60fps 采样，可由 __rbDevPose 循环播放） */
function buildPunchReplay(): { frames: ReplayFrame[]; totalMs: number } {
  const FRAME_MS = 1000 / 60;
  const frames: ReplayFrame[] = [];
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
  segment(600, () => ({}));
  segment(480, (elapsed) => {
    let progress: number;
    if (elapsed <= 160) progress = elapsed / 160;
    else if (elapsed <= 280) progress = 1;
    else progress = Math.max(0, 1 - (elapsed - 280) / 200);
    return { leftPunch: progress };
  });
  segment(500, () => ({}));
  return { frames, totalMs: t };
}

/**
 * 确定性“双手格挡保持”回放（60fps 采样，带传感器抖动）：
 * 4.0s 双手高位格挡（躯干缓慢左右漂移，手腕在画面里持续移动）→ 左直拳 480ms → 回到格挡继续漂移 2.0s。
 */
function buildGuardHoldReplay(): { frames: ReplayFrame[]; totalMs: number } {
  const FRAME_MS = 1000 / 60;
  const frames: ReplayFrame[] = [];
  let t = 0;
  let index = 0;
  const drift = (absMs: number) => 0.035 * Math.sin((2 * Math.PI * 0.5 * absMs) / 1000);
  const segment = (durationMs: number, pose: (elapsedMs: number, absMs: number) => PoseOptions) => {
    const count = Math.max(1, Math.round(durationMs / FRAME_MS));
    const dt = durationMs / count;
    const segStart = t;
    for (let i = 0; i < count; i += 1) {
      const elapsed = (i + 1) * dt;
      const frame = buildPose({
        noise: 0.01,
        seed: 1000 + index,
        ...pose(elapsed, segStart + elapsed),
      });
      frames.push({ offsetMs: t, landmarks: frame.landmarks, worldLandmarks: frame.worldLandmarks });
      t += dt;
      index += 1;
    }
  };
  segment(4000, (_elapsed, abs) => ({ shiftX: drift(abs) }));
  segment(480, (elapsed, abs) => {
    let progress: number;
    if (elapsed <= 160) progress = elapsed / 160;
    else if (elapsed <= 280) progress = 1;
    else progress = Math.max(0, 1 - (elapsed - 280) / 200);
    return { leftPunch: progress, shiftX: drift(abs) };
  });
  segment(2000, (_elapsed, abs) => ({ shiftX: drift(abs) }));
  return { frames, totalMs: t };
}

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

async function gotoHome(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('home-page')).toBeVisible();
}

async function openModes(page: Page): Promise<void> {
  await page.getByTestId('home-start-button').click();
  await expect(page.getByTestId('modes-page')).toBeVisible();
}

async function waitForFightReady(page: Page): Promise<void> {
  await expect(page.getByTestId('fight-page')).toBeVisible();
  await expect(page.getByTestId('fight-hud')).toBeVisible();
  await expect(page.getByTestId('fight-canvas-host').locator('canvas')).toHaveCount(1);
  await expect(page.getByTestId('fight-loading')).toHaveCount(0);
}

async function enterCameraFight(page: Page): Promise<void> {
  await gotoHome(page);
  await openModes(page);
  await page.getByTestId('difficulty-rookie').click();
  await page.getByTestId('mode-camera-button').click();
  await expect(page.getByTestId('camera-setup-page')).toBeVisible();
  await expect(page.getByTestId('camera-model-status')).toHaveAttribute('data-status', 'ready', {
    timeout: 60_000,
  });
  await page.getByTestId('camera-enable-button').click();
  await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'ready', {
    timeout: 20_000,
  });
  await page.getByTestId('camera-start-fight-button').click();
  await waitForFightReady(page);
}

test.describe('REAL BOXING 3D 第一人称视角与 2D 切换', () => {
  test('CAMERA 开战默认 3D 第一人称：可切到 2D 侧视并切回，暂停/继续/重开不丢画面，降级键盘回到 2D', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    await enterCameraFight(page);

    const host = page.getByTestId('fight-canvas-host');
    const toggle = page.getByTestId('fight-view-toggle');
    const threeCanvas = page.locator('[data-engine="three"]');

    // 默认 3D 第一人称：Three.js 画布 + 切换按钮
    await expect(host).toHaveAttribute('data-view', 'fp3d');
    await expect(threeCanvas).toHaveCount(1);
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('data-view', 'fp3d');
    await expect(toggle).toContainText('3D 第一人称');
    await expect(toggle).toContainText('切到 2D');
    // CAMERA 模式显示实时调试面板
    await expect(page.getByTestId('fight-debug')).toBeVisible();

    // 切到 2D 侧视：Phaser 接管，Three 画布移除，始终只有一个画布
    await toggle.click();
    await expect(host).toHaveAttribute('data-view', 'side2d');
    await expect(toggle).toHaveAttribute('data-view', 'side2d');
    await expect(toggle).toContainText('2D 侧视');
    await expect(toggle).toContainText('切到 3D');
    await expect(page.getByTestId('fight-loading')).toHaveCount(0);
    await expect(threeCanvas).toHaveCount(0);
    await expect(host.locator('canvas')).toHaveCount(1);
    await expect(page.getByTestId('fight-pip')).toBeVisible();

    // 切回 3D 第一人称
    await toggle.click();
    await expect(host).toHaveAttribute('data-view', 'fp3d');
    await expect(page.getByTestId('fight-loading')).toHaveCount(0);
    await expect(threeCanvas).toHaveCount(1);
    await expect(host.locator('canvas')).toHaveCount(1);

    // 暂停冻结 → 继续：3D 场景保持
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    const pausedAt = await page.getByTestId('fight-timer').getAttribute('data-ms');
    await page.waitForTimeout(600);
    expect(await page.getByTestId('fight-timer').getAttribute('data-ms')).toBe(pausedAt);
    await page.getByTestId('pause-resume-button').click();
    await expect(page.getByTestId('pause-overlay')).toHaveCount(0);
    await expect(host).toHaveAttribute('data-view', 'fp3d');
    await expect(threeCanvas).toHaveCount(1);

    // 暂停 → 重新开始：3D 场景重置且仍只有 1 个画布
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-restart-button').click();
    await expect(page.getByTestId('fight-loading')).toHaveCount(0);
    await expect(host).toHaveAttribute('data-view', 'fp3d');
    await expect(threeCanvas).toHaveCount(1);
    await expect(host.locator('canvas')).toHaveCount(1);
    const restartedTimer = Number(await page.getByTestId('fight-timer').getAttribute('data-ms'));
    expect(restartedTimer).toBeGreaterThan(55_000);

    // 键盘介入降级：不再是 CAMERA 模式，切换按钮与调试面板消失并回到 2D 侧视
    await page.keyboard.press('KeyJ');
    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'keyboard');
    await expect(toggle).toHaveCount(0);
    await expect(page.getByTestId('fight-debug')).toHaveCount(0);
    await expect(host).toHaveAttribute('data-view', 'side2d');
    await expect(page.getByTestId('fight-loading')).toHaveCount(0);
    await expect(threeCanvas).toHaveCount(0);
    await expect(host.locator('canvas')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test('CAMERA 实时调试面板：无人体时如实显示未检测/无，回放姿态时手腕/拳套/动作识别/延迟全部联动', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    await enterCameraFight(page);

    const overlay = page.getByTestId('fight-debug');
    await expect(overlay).toBeVisible();
    await expect(overlay).toContainText('实时调试');
    await expect(overlay).toContainText('仅 CAMERA');

    // 游戏 FPS / 识别帧率 / 识别耗时来自真实链路
    await expect
      .poll(async () => Number(await page.getByTestId('fight-debug-game-fps').getAttribute('data-fps')), {
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () => Number(await page.getByTestId('fight-debug-recog-fps').getAttribute('data-fps')),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () =>
          Number(await page.getByTestId('fight-debug-cost').getAttribute('data-process-ms')),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0);

    // 假摄像头没有人：手腕“未检测”、拳套“未追踪”、动作“无”，不伪造任何位置
    await expect(page.getByTestId('fight-vision-status')).toHaveAttribute('data-status', 'no-person', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('fight-debug-wrist-left')).toHaveText('未检测');
    await expect(page.getByTestId('fight-debug-wrist-right')).toHaveText('未检测');
    await expect(page.getByTestId('fight-debug-glove-left')).toHaveText('未追踪');
    await expect(page.getByTestId('fight-debug-glove-right')).toHaveText('未追踪');
    await expect(page.getByTestId('fight-debug-action')).toHaveAttribute('data-action', '');

    // 循环回放“格挡 → 左直拳 → 格挡”，走与真实摄像头相同的后处理链路
    const { frames } = buildPunchReplay();
    await page.evaluate((input) => {
      const w = window as unknown as { __rbDevPose?: { play: (f: unknown, o: unknown) => void } };
      w.__rbDevPose!.play(input, { loop: true });
    }, frames);

    const wristCoord = /^\((\d\.\d{2}), (\d\.\d{2})\)$/;
    const gloveCoord = /^\((\d\.\d{2}), (\d\.\d{2})\) · 深 \d\.\d{2}/;
    const parseCoord = (text: string | null, pattern: RegExp, testId: string): [number, number] => {
      const match = (text ?? '').trim().match(pattern);
      expect(match, `${testId} 文本: ${text}`).not.toBeNull();
      return [Number(match![1]), Number(match![2])];
    };

    // 等回放帧进入识别链路（调试快照 125ms 节流刷新）：手腕先出现真实坐标
    await expect
      .poll(async () => (await page.getByTestId('fight-debug-wrist-left').textContent())?.trim(), {
        timeout: 10_000,
      })
      .toMatch(wristCoord);
    await expect
      .poll(async () => (await page.getByTestId('fight-debug-wrist-right').textContent())?.trim(), {
        timeout: 10_000,
      })
      .toMatch(wristCoord);

    // 左手腕/左拳套始终在画面左半侧，右手腕/右拳套始终在右半侧（镜像后的真实映射）
    for (let i = 0; i < 8; i += 1) {
      const [lwx] = parseCoord(
        await page.getByTestId('fight-debug-wrist-left').textContent(),
        wristCoord,
        'wrist-left',
      );
      const [rwx] = parseCoord(
        await page.getByTestId('fight-debug-wrist-right').textContent(),
        wristCoord,
        'wrist-right',
      );
      expect(lwx, `左腕 x 样本 ${i}`).toBeLessThan(0.5);
      expect(rwx, `右腕 x 样本 ${i}`).toBeGreaterThan(0.5);
      const [lgx] = parseCoord(
        await page.getByTestId('fight-debug-glove-left').textContent(),
        gloveCoord,
        'glove-left',
      );
      const [rgx] = parseCoord(
        await page.getByTestId('fight-debug-glove-right').textContent(),
        gloveCoord,
        'glove-right',
      );
      expect(lgx, `左拳套 x 样本 ${i}`).toBeLessThan(0.5);
      expect(rgx, `右拳套 x 样本 ${i}`).toBeGreaterThan(0.5);
      await page.waitForTimeout(70);
    }

    // 动作识别结果：回放触发左直拳后，面板如实显示“左直拳 · 置信 N%”
    await expect
      .poll(async () => page.getByTestId('fight-debug-action').getAttribute('data-action'), {
        timeout: 15_000,
      })
      .toBe('PUNCH_LEFT');
    await expect(page.getByTestId('fight-debug-action')).toContainText('左直拳');
    await expect(page.getByTestId('fight-debug-action')).toContainText('置信');

    // 延迟测量：帧→渲染 P95 与识别确认延迟在真实回放后出现实测样本
    await expect
      .poll(
        async () =>
          Number(await page.getByTestId('fight-debug-frame-latency').getAttribute('data-p95')),
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () =>
          Number(await page.getByTestId('fight-debug-recognize-latency').getAttribute('data-p95')),
        { timeout: 15_000 },
      )
      .toBeGreaterThan(0);
    await expect(page.getByTestId('fight-debug-frame-latency')).toContainText('帧→渲染 P95');
    await expect(page.getByTestId('fight-debug-recognize-latency')).toContainText('P50');

    await page.evaluate(() => {
      const w = window as unknown as { __rbDevPose?: { stop: () => void } };
      w.__rbDevPose?.stop();
    });
    expect(errors).toEqual([]);
  });

  test('键盘模式开战：没有 3D 切换按钮，保持 2D 侧视（不加载 Three.js 画布）', async ({ page }) => {
    const errors = watchErrors(page);
    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('difficulty-rookie').click();
    await page.getByTestId('mode-keyboard-button').click();
    await waitForFightReady(page);

    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'keyboard');
    await expect(page.getByTestId('fight-canvas-host')).toHaveAttribute('data-view', 'side2d');
    await expect(page.getByTestId('fight-view-toggle')).toHaveCount(0);
    await expect(page.getByTestId('fight-debug')).toHaveCount(0);
    await expect(page.locator('[data-engine="three"]')).toHaveCount(0);
    await expect(page.getByTestId('fight-canvas-host').locator('canvas')).toHaveCount(1);

    // 键盘出拳照常命中，页面退出后回到首页
    await page.keyboard.press('KeyJ');
    await page.waitForTimeout(200);
    await page.keyboard.press('KeyK');
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('双手格挡保持：双手高位稳住后两只拳套锁定格挡姿态轻微摆动（不跟摄像头手位漂移），左直拳只释放出拳侧，收拳后重新锁定', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    await enterCameraFight(page);

    const readDebug = () =>
      page.evaluate(() => {
        const clean = (id: string) =>
          (document.querySelector(`[data-testid="${id}"]`)?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim();
        const glove = (id: string) => {
          const el = document.querySelector(`[data-testid="${id}"]`);
          return {
            text: (el?.textContent ?? '').replace(/\s+/g, ' ').trim(),
            hold: el?.getAttribute('data-guard-hold') ?? '',
            predicted: el?.getAttribute('data-predicted') ?? '',
          };
        };
        return {
          wristLeft: clean('fight-debug-wrist-left'),
          left: glove('fight-debug-glove-left'),
          right: glove('fight-debug-glove-right'),
        };
      });
    const parseXY = (text: string): [number, number] => {
      const match = text.match(/\((\d\.\d{2}), (\d\.\d{2})\)/);
      expect(match, `坐标文本: ${text}`).not.toBeNull();
      return [Number(match![1]), Number(match![2])];
    };
    const parseDepth = (text: string): number => {
      const match = text.match(/深 (\d\.\d{2})/);
      expect(match, `深度文本: ${text}`).not.toBeNull();
      return Number(match![1]);
    };

    // 真实链路回放：格挡 + 躯干缓慢漂移 → 左直拳 → 回到格挡
    const { frames } = buildGuardHoldReplay();
    await page.evaluate((input) => {
      const w = window as unknown as { __rbDevPose?: { play: (f: unknown, o: unknown) => void } };
      w.__rbDevPose!.play(input, { loop: false });
    }, frames);

    // 双手高位稳定约 140ms 后进入格挡保持
    await expect
      .poll(async () => (await readDebug()).left.hold, { timeout: 10_000, intervals: [100] })
      .toBe('true');
    await expect
      .poll(async () => (await readDebug()).right.hold, { timeout: 10_000, intervals: [100] })
      .toBe('true');

    // 采样约 1.5s：摄像头里的手腕在横向漂移，但两只拳套锁定在格挡姿态附近且只做轻微摆动
    const wristLeftXs: number[] = [];
    const leftXs: number[] = [];
    const leftYs: number[] = [];
    const rightXs: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const d = await readDebug();
      expect(d.left.hold, `样本 ${i} 左拳套保持`).toBe('true');
      expect(d.right.hold, `样本 ${i} 右拳套保持`).toBe('true');
      expect(d.left.predicted, `样本 ${i} 左拳套外推`).toBe('false');
      expect(d.right.predicted, `样本 ${i} 右拳套外推`).toBe('false');
      expect(d.left.text).toContain('格挡保持');
      expect(d.right.text).toContain('格挡保持');
      const [lwx] = parseXY(d.wristLeft);
      wristLeftXs.push(lwx);
      const [lgx, lgy] = parseXY(d.left.text);
      leftXs.push(lgx);
      leftYs.push(lgy);
      const [rgx] = parseXY(d.right.text);
      rightXs.push(rgx);
      // 格挡锚点：左 (0.36, 0.40) / 右 (0.64, 0.40)，深度 0.22；给起锁收敛与轻摆留出小余量
      expect(lgx).toBeGreaterThan(0.33);
      expect(lgx).toBeLessThan(0.4);
      expect(lgy).toBeGreaterThan(0.365);
      expect(lgy).toBeLessThan(0.435);
      expect(rgx).toBeGreaterThan(0.6);
      expect(rgx).toBeLessThan(0.67);
      const depth = parseDepth(d.left.text);
      expect(depth).toBeGreaterThan(0.18);
      expect(depth).toBeLessThan(0.29);
      await page.waitForTimeout(150);
    }
    // 手腕读数确实在变（摄像头手位漂移），但拳套横向被锁定在锚点附近（位移远小于手位漂移）
    expect(Math.max(...wristLeftXs) - Math.min(...wristLeftXs)).toBeGreaterThan(0.008);
    expect(Math.max(...leftXs) - Math.min(...leftXs)).toBeLessThan(0.03);
    expect(Math.max(...rightXs) - Math.min(...rightXs)).toBeLessThan(0.03);
    // 拳套自身有轻微摆动（y 读数出现变化且幅度很小）
    expect(Math.max(...leftYs) - Math.min(...leftYs)).toBeGreaterThan(0.008);
    expect(Math.max(...leftYs) - Math.min(...leftYs)).toBeLessThan(0.04);

    // 左直拳挥出：只解除左侧（左拳套恢复跟手并前伸），右侧继续格挡保持
    await expect
      .poll(async () => (await readDebug()).left.hold, { timeout: 20_000, intervals: [50] })
      .toBe('false');
    expect((await readDebug()).right.hold).toBe('true');
    await expect
      .poll(async () => parseDepth((await readDebug()).left.text), {
        timeout: 2_000,
        intervals: [30],
      })
      .toBeGreaterThan(0.5);
    expect((await readDebug()).right.hold).toBe('true');

    // 收拳回到格挡稳住后，左侧重新进入格挡保持；右侧全程未释放
    await expect
      .poll(async () => (await readDebug()).left.hold, { timeout: 20_000, intervals: [100] })
      .toBe('true');
    const after = await readDebug();
    expect(after.right.hold).toBe('true');
    expect(after.left.text).toContain('格挡保持');
    const [lgxAfter, lgyAfter] = parseXY(after.left.text);
    expect(lgxAfter).toBeGreaterThan(0.33);
    expect(lgxAfter).toBeLessThan(0.4);
    expect(lgyAfter).toBeGreaterThan(0.365);
    expect(lgyAfter).toBeLessThan(0.435);

    await page.evaluate(() => {
      const w = window as unknown as { __rbDevPose?: { stop: () => void } };
      w.__rbDevPose?.stop();
    });
    expect(errors).toEqual([]);
  });
});
