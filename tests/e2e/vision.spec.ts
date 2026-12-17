import { expect, test, type Page } from '@playwright/test';

interface NetRecord {
  url: string;
  status: number;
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

function collectNetwork(page: Page): { requests: string[]; responses: NetRecord[] } {
  const requests: string[] = [];
  const responses: NetRecord[] = [];
  page.on('request', (request) => {
    requests.push(request.url());
  });
  page.on('response', (response) => {
    responses.push({ url: response.url(), status: response.status() });
  });
  return { requests, responses };
}

async function readNumber(page: Page, testId: string, attr: string): Promise<number> {
  const raw = await page.getByTestId(testId).getAttribute(attr);
  return Number(raw);
}

const EVENT_TYPES = [
  'PUNCH_LEFT',
  'PUNCH_RIGHT',
  'HOOK_LEFT',
  'HOOK_RIGHT',
  'GUARD',
  'DODGE_LEFT',
  'DODGE_RIGHT',
] as const;

test.describe('REAL BOXING 动作识别测试页（Vision Lab）', () => {
  test('本地模型 + 摄像头：真实推理循环、调试面板、性能监控、阈值配置、关闭与重连', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    const net = collectNetwork(page);

    await page.goto('/');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('home-nav-vision')).toBeVisible();
    await page.getByTestId('home-vision-button').click();
    await expect(page.getByTestId('action-test-page')).toBeVisible();
    await expect(page.getByTestId('vision-guide')).toBeVisible();

    // ---------- 模型：仅从本地静态目录加载 PoseLandmarker (WASM + 模型) ----------
    await expect(page.getByTestId('vision-model-chip')).toHaveAttribute('data-status', 'ready', {
      timeout: 60_000,
    });
    await expect(page.getByTestId('vision-model-info')).toHaveAttribute('data-status', 'ready');
    const delegate = await page.getByTestId('vision-model-info').getAttribute('data-delegate');
    expect(['GPU', 'CPU']).toContain(delegate);

    const assetResponses = net.responses.filter((item) => item.url.includes('/mediapipe/'));
    expect(
      assetResponses.some(
        (item) => item.url.endsWith('/mediapipe/models/pose_landmarker_lite.task') && item.status === 200,
      ),
    ).toBe(true);
    expect(
      assetResponses.some(
        (item) => item.url.endsWith('/mediapipe/wasm/vision_wasm_internal.js') && item.status === 200,
      ),
    ).toBe(true);
    expect(
      assetResponses.some(
        (item) => item.url.endsWith('/mediapipe/wasm/vision_wasm_internal.wasm') && item.status === 200,
      ),
    ).toBe(true);

    // 未开启摄像头：空闲状态，计数为 0，事件日志为空
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId('vision-recognition-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId('vision-current-action')).toHaveAttribute('data-action', 'none');
    await expect(page.getByTestId('vision-event-empty')).toBeVisible();
    for (const type of EVENT_TYPES) {
      await expect(page.getByTestId(`vision-count-${type}`)).toHaveText('0');
    }

    // ---------- 阈值配置：预设切换、滑杆自定义、恢复标准参数 ----------
    const standardSpeed = await page.getByTestId('vision-threshold-value-punchSpeedMin').innerText();
    await expect(page.getByTestId('vision-config-preset-standard')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.getByTestId('vision-config-preset-strict').click();
    await expect(page.getByTestId('vision-config-preset-strict')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('vision-config-custom')).toHaveAttribute('data-active', 'false');
    const strictSpeed = await page.getByTestId('vision-threshold-value-punchSpeedMin').innerText();
    expect(strictSpeed).not.toBe(standardSpeed);

    const speedSlider = page.getByTestId('vision-threshold-punchSpeedMin');
    const beforeCustom = Number(await speedSlider.inputValue());
    await speedSlider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('vision-config-custom')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('vision-config-custom')).toContainText('自定义参数生效中');
    await expect
      .poll(async () => Number(await speedSlider.inputValue()))
      .toBeCloseTo(beforeCustom + 0.1, 5);

    await page.getByTestId('vision-reset-thresholds').click();
    await expect(page.getByTestId('vision-config-preset-standard')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('vision-config-custom')).toHaveAttribute('data-active', 'false');
    await expect(page.getByTestId('vision-threshold-value-punchSpeedMin')).toHaveText(standardSpeed);

    // ---------- 开启摄像头：权限 → 实时预览 → 识别循环 ----------
    await page.getByTestId('vision-enable-camera').click();
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('vision-video')).toBeVisible();
    await expect(page.getByTestId('vision-camera-status')).toHaveAttribute('data-status', 'ready');
    await expect(page.getByTestId('vision-camera-status')).toContainText('运行中');

    // 虚拟摄像头画面没有人（彩条测试图）→ 必须如实报告未检测到人体，且不产生任何事件
    await expect(page.getByTestId('vision-recognition-status')).toHaveAttribute(
      'data-status',
      'no-person',
      { timeout: 30_000 },
    );
    await expect(page.getByTestId('vision-stage-hint')).toBeVisible();
    await expect(page.getByTestId('vision-stage-hint')).toContainText('未检测到人体');

    // 骨架画布挂载，且无人时关键点数为 0；不绘制任何伪造骨架
    await expect(page.getByTestId('vision-skeleton-canvas')).toBeVisible();
    await expect
      .poll(() =>
        page.getByTestId('vision-skeleton-canvas').evaluate((el) => (el as HTMLCanvasElement).dataset.points),
      )
      .toBe('0');

    // 调试面板：手腕坐标、当前动作、置信度、格挡状态
    for (const side of ['left', 'right'] as const) {
      const wrist = page.getByTestId(`vision-${side}-wrist`);
      await expect(wrist).toHaveAttribute('data-valid', 'false');
      expect(Number(await wrist.getAttribute('data-x'))).toBeGreaterThanOrEqual(0);
      expect(Number(await wrist.getAttribute('data-x'))).toBeLessThanOrEqual(1);
      await expect(page.getByTestId(`vision-${side}-hand`)).toHaveAttribute('data-valid', 'false');
    }
    await expect(page.getByTestId('vision-current-action')).toHaveAttribute('data-action', 'none');
    await expect(page.getByTestId('vision-confidence')).toHaveAttribute('data-value', '0.000');
    await expect(page.getByTestId('vision-guard-level')).toHaveAttribute('data-level', 'none');
    await expect(page.getByTestId('vision-torso-offset')).toHaveAttribute('data-value', '0.000');

    // 无人体输入 → 动作触发次数保持为 0，事件日志为空（不存在模拟/随机动作数据）
    for (const type of EVENT_TYPES) {
      await expect(page.getByTestId(`vision-count-${type}`)).toHaveText('0');
    }
    await expect(page.getByTestId('vision-event-empty')).toBeVisible();
    await expect(page.getByTestId('vision-event-row')).toHaveCount(0);

    // 性能监控：rAF 循环帧率、姿态推理帧率、推理耗时、判定耗时
    await expect
      .poll(() => readNumber(page, 'vision-perf-loop-fps', 'data-value'), { timeout: 15_000 })
      .toBeGreaterThan(1);
    await expect
      .poll(() => readNumber(page, 'vision-perf-detection-fps', 'data-value'), { timeout: 15_000 })
      .toBeGreaterThan(1);
    await expect
      .poll(() => readNumber(page, 'vision-perf-inference', 'data-value'), { timeout: 15_000 })
      .toBeGreaterThan(0);
    await expect
      .poll(() => readNumber(page, 'vision-perf-process', 'data-value'), { timeout: 15_000 })
      .toBeGreaterThanOrEqual(0);

    // ---------- 重新连接：释放旧流并重新申请 ----------
    await page.getByTestId('vision-reconnect-camera').click();
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('vision-recognition-status')).toHaveAttribute(
      'data-status',
      'no-person',
      { timeout: 30_000 },
    );
    await expect
      .poll(() => readNumber(page, 'vision-perf-detection-fps', 'data-value'), { timeout: 15_000 })
      .toBeGreaterThan(1);

    // ---------- 关闭摄像头：状态回到待机，画面与骨架清除 ----------
    await page.getByTestId('vision-stop-camera').click();
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId('vision-video')).toHaveCount(0);
    await expect(page.getByTestId('vision-enable-camera')).toBeVisible();
    await expect(page.getByTestId('vision-recognition-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId('vision-camera-status')).toHaveAttribute('data-status', 'idle');
    expect(
      await page
        .getByTestId('vision-skeleton-canvas')
        .evaluate((el) => (el as HTMLCanvasElement).dataset.points),
    ).toBe('0');

    // 再次开启后一切恢复
    await page.getByTestId('vision-enable-camera').click();
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('vision-recognition-status')).toHaveAttribute(
      'data-status',
      'no-person',
      { timeout: 30_000 },
    );

    // 返回主页：摄像头随屏幕切换释放
    await page.getByTestId('topbar-back').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.locator('video')).toHaveCount(0);

    // 全程只请求本站资源（本地 WASM / 模型），不访问任何境外 CDN
    const external = net.requests.filter((url) => {
      if (url.startsWith('data:') || url.startsWith('blob:')) return false;
      try {
        return new URL(url).origin !== 'http://localhost:5173';
      } catch {
        return true;
      }
    });
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('动作测试页摄像头权限被拒：明确中文提示、可重试，不产生任何伪造动作', async ({ page }) => {
    const errors = watchErrors(page);
    await page.addInitScript(() => {
      const deny = () =>
        Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: deny, enumerateDevices: async () => [] },
      });
    });

    await page.goto('/');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.getByTestId('home-vision-button').click();
    await expect(page.getByTestId('action-test-page')).toBeVisible();

    // 模型仍可独立加载；摄像头未开启时保持待机
    await expect(page.getByTestId('vision-model-chip')).toHaveAttribute('data-status', 'ready', {
      timeout: 60_000,
    });
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'idle');

    await page.getByTestId('vision-enable-camera').click();
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('vision-camera-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('vision-recognition-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('camera-error')).toBeVisible();
    await expect(page.getByTestId('camera-error-title')).toHaveText('摄像头权限被拒绝');
    await expect(page.getByTestId('vision-retry-camera')).toBeVisible();
    await expect(page.getByTestId('vision-video')).toHaveCount(0);

    // 重试仍被拒：错误可恢复展示，不崩溃
    await page.getByTestId('vision-retry-camera').click();
    await expect(page.getByTestId('vision-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('camera-error-title')).toHaveText('摄像头权限被拒绝');

    // 未检测到人体 → 无动作事件、无计数
    for (const type of EVENT_TYPES) {
      await expect(page.getByTestId(`vision-count-${type}`)).toHaveText('0');
    }
    await expect(page.getByTestId('vision-event-empty')).toBeVisible();
    await expect(page.getByTestId('vision-event-row')).toHaveCount(0);

    await page.getByTestId('topbar-back').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
