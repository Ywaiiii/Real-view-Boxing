import { expect, test, type Page } from '@playwright/test';

type VibrationRecorder = { __vibrations?: Array<number | number[]> };

function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  return errors;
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

async function readNumber(page: Page, testId: string, attr: string): Promise<number> {
  const raw = await page.getByTestId(testId).getAttribute(attr);
  return Number(raw);
}

test.describe('REAL BOXING CAMERA 模式对战', () => {
  test('模型就绪 → CAMERA 开战：识别状态如实、AI 生效与震动反馈、键盘介入降级、退出释放摄像头', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await page.addInitScript(() => {
      const patterns: Array<number | number[]> = [];
      (window as unknown as VibrationRecorder).__vibrations = patterns;
      // Phaser 初始化时会执行 navigator.vibrate = navigator.vibrate || ...，因此必须可写
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        writable: true,
        value: (pattern: number | number[]) => {
          patterns.push(pattern);
          return true;
        },
      });
    });

    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('difficulty-rookie').click();
    await page.getByTestId('mode-camera-button').click();
    await expect(page.getByTestId('camera-setup-page')).toBeVisible();

    // 进入摄像头启动页即预热本地动作模型；就绪前不允许以 CAMERA 开战
    await expect(page.getByTestId('camera-model-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 60_000,
    });
    await expect(page.getByTestId('camera-model-status')).toContainText('动作模型就绪');
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId('camera-start-fight-button')).toHaveCount(0);

    await page.getByTestId('camera-enable-button').click();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('camera-video')).toBeVisible();
    await expect(page.getByTestId('camera-start-fight-button')).toBeEnabled();
    await page.getByTestId('camera-start-fight-button').click();
    await waitForFightReady(page);

    // HUD 显示 CAMERA 徽标；画中画保留摄像头预览并叠加骨骼画布
    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'camera');
    await expect(page.getByTestId('fight-input-mode')).toContainText('CAMERA');
    await expect(page.getByTestId('fight-pip')).toBeVisible();
    await expect(page.getByTestId('fight-pip')).toHaveAttribute('data-camera-active', 'true');
    await expect(page.getByTestId('fight-pip')).toContainText('CAMERA · 实时识别');
    await expect(page.getByTestId('fight-pip-video')).toBeVisible();
    await expect(page.getByTestId('fight-pip-skeleton')).toBeVisible();

    // 假摄像头没有人：识别状态必须如实报告未检测到人体，骨架关键点为 0，且不会凭空出拳得分
    await expect(page.getByTestId('fight-vision-status')).toHaveAttribute('data-status', 'no-person', {
      timeout: 30_000,
    });
    await expect
      .poll(() =>
        page
          .getByTestId('fight-pip-skeleton')
          .evaluate((el) => (el as HTMLCanvasElement).dataset.points),
      )
      .toBe('0');
    await expect(page.getByTestId('fight-camera-alert')).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await readNumber(page, 'fight-opponent-hp', 'data-hp')).toBe(100);
    expect(await readNumber(page, 'fight-player-score', 'data-score')).toBe(0);

    // AI 主动进攻并命中不操作的玩家：玩家掉血 + 设备支持时触发震动反馈
    await expect
      .poll(() => readNumber(page, 'fight-player-hp', 'data-hp'), { timeout: 20_000 })
      .toBeLessThan(100);
    const vibrations = await page.evaluate(
      () => (window as unknown as VibrationRecorder).__vibrations ?? [],
    );
    expect(vibrations.length).toBeGreaterThan(0);
    expect(
      vibrations.some(
        (pattern) => Array.isArray(pattern) && (pattern[0] === 55 || pattern[0] === 90),
      ),
    ).toBe(true);

    // 按下键盘战斗键：立即降级为 KEYBOARD ASSIST，识别停止、画中画退化为仅预览
    await page.keyboard.press('KeyJ');
    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'keyboard');
    await expect(page.getByTestId('fight-input-mode')).toContainText('KEYBOARD ASSIST');
    await expect(page.getByTestId('fight-pip')).toHaveAttribute('data-camera-active', 'false');
    await expect(page.getByTestId('fight-pip')).toContainText('CAMERA · 仅预览');
    await expect(page.getByTestId('fight-pip-skeleton')).toHaveCount(0);
    await expect(page.getByTestId('fight-vision-status')).toHaveCount(0);

    // 降级后键盘出拳正常命中，说明第一次按键也被保留
    let landed = false;
    for (let round = 0; round < 5 && !landed; round += 1) {
      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press(i % 2 === 0 ? 'KeyK' : 'KeyJ');
        await page.waitForTimeout(160);
      }
      const opponentHp = await readNumber(page, 'fight-opponent-hp', 'data-hp');
      const playerScore = await readNumber(page, 'fight-player-score', 'data-score');
      landed = opponentHp < 100 || playerScore > 0;
      if (!landed) await page.waitForTimeout(1100);
    }
    expect(landed).toBe(true);

    // 暂停冻结计时，返回首页后释放摄像头
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    const pausedAt = await readNumber(page, 'fight-timer', 'data-ms');
    await page.waitForTimeout(600);
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBe(pausedAt);
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('fight-page')).toHaveCount(0);
    await expect(page.locator('video')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('动作模型加载失败：CAMERA 开战保持禁用，可重试加载，也可用键盘备用开战', async ({
    page,
  }) => {
    const pageErrors = watchPageErrors(page);
    let modelRequests = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/mediapipe/models/pose_landmarker_lite.task')) {
        modelRequests += 1;
      }
    });
    await page.route('**/mediapipe/models/pose_landmarker_lite.task', (route) => route.abort());

    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('difficulty-rookie').click();
    await page.getByTestId('mode-camera-button').click();
    await expect(page.getByTestId('camera-setup-page')).toBeVisible();

    await expect(page.getByTestId('camera-model-status')).toHaveAttribute('data-status', 'error', {
      timeout: 30_000,
    });
    await expect(page.getByTestId('camera-model-status')).toContainText('动作模型加载失败');

    await page.getByTestId('camera-enable-button').click();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('camera-start-fight-button')).toBeDisabled();
    await expect(page.getByTestId('camera-start-fight-button')).toContainText('动作识别模型加载失败');

    // 重试加载：确实重新请求模型文件，失败后仍停留在错误状态并可继续重试
    await page.getByTestId('camera-reload-model').click();
    await expect.poll(() => modelRequests, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId('camera-model-status')).toHaveAttribute('data-status', 'error', {
      timeout: 30_000,
    });

    // 键盘备用开战：不进入 CAMERA 输入，不启动识别循环；已开启的摄像头仅保留为画中画预览
    await page.getByTestId('camera-keyboard-fallback-button').click();
    await waitForFightReady(page);
    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'keyboard');
    await expect(page.getByTestId('fight-pip')).toHaveAttribute('data-camera-active', 'false');
    await expect(page.getByTestId('fight-pip')).toContainText('CAMERA · 仅预览');
    await expect(page.getByTestId('fight-pip-skeleton')).toHaveCount(0);
    await expect(page.getByTestId('fight-vision-status')).toHaveCount(0);
    await expect(page.getByTestId('fight-camera-alert')).toHaveCount(0);

    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
