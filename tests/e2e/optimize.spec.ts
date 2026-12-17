import { expect, test, type Page } from '@playwright/test';

const STORAGE_KEY = 'real-boxing:v1';
const CALIBRATION_KEY = 'real-boxing:calibration:v1';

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

async function readNumber(page: Page, testId: string, attr: string): Promise<number> {
  const raw = await page.getByTestId(testId).getAttribute(attr);
  return Number(raw);
}

test.describe('REAL BOXING 体验优化回归', () => {
  test('设置：识别灵敏度切换并持久化；键盘对战显示 FPS；暂停恢复与重开状态正确', async ({
    page,
  }) => {
    const errors = watchErrors(page);

    await page.goto('/');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.getByTestId('home-nav-settings').click();
    await expect(page.getByTestId('settings-page')).toBeVisible();
    await expect(page.getByTestId('recognition-sensitivity-standard')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    await page.getByTestId('recognition-sensitivity-strict').click();
    await expect(page.getByTestId('recognition-sensitivity-strict')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const stored = await page.evaluate((key) => {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as { settings?: { recognitionSensitivity?: string } }) : null;
    }, STORAGE_KEY);
    expect(stored?.settings?.recognitionSensitivity).toBe('strict');

    // 刷新后设置仍然保留
    await page.reload();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.getByTestId('home-nav-settings').click();
    await expect(page.getByTestId('recognition-sensitivity-strict')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.getByTestId('settings-back-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    // 键盘对战：HUD 显示实时帧率监控，不显示视觉指导提示
    await page.getByTestId('home-start-button').click();
    await expect(page.getByTestId('modes-page')).toBeVisible();
    await page.getByTestId('difficulty-rookie').click();
    await page.getByTestId('mode-keyboard-button').click();
    await expect(page.getByTestId('fight-page')).toBeVisible();
    await expect(page.getByTestId('fight-hud')).toBeVisible();
    await expect(page.getByTestId('fight-canvas-host').locator('canvas')).toHaveCount(1);
    await expect(page.getByTestId('fight-loading')).toHaveCount(0);

    await expect(page.getByTestId('fight-fps')).toBeVisible();
    await expect
      .poll(() => readNumber(page, 'fight-fps', 'data-fps'), { timeout: 10_000 })
      .toBeGreaterThan(20);
    await expect(page.getByTestId('fight-vision-status')).toHaveCount(0);
    await expect(page.getByTestId('fight-vision-guide')).toHaveCount(0);

    // 暂停冻结计时；点击继续后计时恢复
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    const pausedAt = await readNumber(page, 'fight-timer', 'data-ms');
    await page.waitForTimeout(500);
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBe(pausedAt);
    await page.getByTestId('pause-resume-button').click();
    await expect(page.getByTestId('pause-overlay')).toHaveCount(0);
    await expect
      .poll(() => readNumber(page, 'fight-timer', 'data-ms'), { timeout: 5_000 })
      .toBeLessThan(pausedAt);

    // 计入一些得分/血量变化后从暂停面板重开：计时、比分与生命值复位
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press(i % 2 === 0 ? 'KeyJ' : 'KeyK');
      await page.waitForTimeout(160);
    }
    await page.waitForTimeout(250);
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-restart-button').click();
    await expect(page.getByTestId('pause-overlay')).toHaveCount(0);
    await expect
      .poll(() => readNumber(page, 'fight-timer', 'data-ms'), { timeout: 5_000 })
      .toBeGreaterThan(55_000);
    expect(await readNumber(page, 'fight-player-score', 'data-score')).toBe(0);
    expect(await readNumber(page, 'fight-player-hp', 'data-hp')).toBe(100);
    expect(await readNumber(page, 'fight-opponent-hp', 'data-hp')).toBe(100);

    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('fight-page')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('摄像头启动页：站姿校准可开始/取消；无人画面如实失败并给出指导，不写入伪造档案', async ({
    page,
  }) => {
    const errors = watchErrors(page);

    await page.goto('/');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.getByTestId('home-start-button').click();
    await expect(page.getByTestId('modes-page')).toBeVisible();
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

    await expect(page.getByTestId('calibration-panel')).toBeVisible();
    await expect(page.getByTestId('calibration-panel')).toHaveAttribute('data-phase', 'none');
    await expect(page.getByTestId('calibration-status')).toHaveAttribute('data-status', 'none');
    const startButton = page.getByTestId('calibration-start-button');
    await expect(startButton).toBeEnabled();

    // 开始校准：进度条与骨骼叠加出现，可随时取消
    await startButton.click();
    await expect(page.getByTestId('calibration-status')).toHaveAttribute('data-status', 'collecting');
    await expect(page.getByTestId('calibration-skeleton')).toBeVisible();
    await expect(page.getByTestId('calibration-cancel-button')).toBeVisible();
    await expect
      .poll(
        async () =>
          Number(await page.getByTestId('calibration-progress').getAttribute('data-progress')),
        { timeout: 5_000 },
      )
      .toBeGreaterThan(0);
    await page.getByTestId('calibration-cancel-button').click();
    await expect(page.getByTestId('calibration-status')).toHaveAttribute('data-status', 'none');
    expect(await page.evaluate((key) => window.localStorage.getItem(key), CALIBRATION_KEY)).toBeNull();

    // 再次开始：假摄像头画面中没有人 → 约 2 秒后如实失败并提示未检测到人体
    await startButton.click();
    await expect(page.getByTestId('calibration-status')).toHaveAttribute('data-status', 'failed', {
      timeout: 10_000,
    });
    await expect(page.getByTestId('calibration-panel')).toHaveAttribute('data-phase', 'failed');
    await expect(page.getByTestId('calibration-hint')).toContainText('未检测到人体');
    expect(await page.evaluate((key) => window.localStorage.getItem(key), CALIBRATION_KEY)).toBeNull();

    // 关闭摄像头：校准面板与预览一起收起
    await page.getByTestId('camera-stop-button').click();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId('calibration-panel')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('CAMERA 对战：FPS 监控与无人指导提示正常、暂停恢复可唤醒、退出释放摄像头', async ({
    page,
  }) => {
    const errors = watchErrors(page);

    await page.goto('/');
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.getByTestId('home-start-button').click();
    await expect(page.getByTestId('modes-page')).toBeVisible();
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
    await expect(page.getByTestId('fight-page')).toBeVisible();
    await expect(page.getByTestId('fight-hud')).toBeVisible();
    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'camera');

    // 假摄像头画面无人：识别状态如实报告未检测到人体
    await expect(page.getByTestId('fight-vision-status')).toHaveAttribute(
      'data-status',
      'no-person',
      { timeout: 30_000 },
    );

    // 帧率监控：游戏渲染帧率真实上报
    await expect(page.getByTestId('fight-fps')).toBeVisible();
    await expect
      .poll(() => readNumber(page, 'fight-fps', 'data-fps'), { timeout: 10_000 })
      .toBeGreaterThan(20);

    // 持续无人超过约 1.6 秒后给出非阻塞的指导提示（不当作错误告警）
    await expect(page.getByTestId('fight-vision-guide')).toBeVisible({ timeout: 8_000 });
    await expect(page.getByTestId('fight-vision-guide')).toHaveAttribute('data-code', 'no-person');
    await expect(page.getByTestId('fight-vision-guide')).toContainText('未检测到人体');
    await expect(page.getByTestId('fight-camera-alert')).toHaveCount(0);
    await expect(page.getByTestId('fight-recognize-toast')).toHaveCount(0);

    // 暂停后从面板恢复：计时继续，识别与指导提示重新建立
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    const pausedAt = await readNumber(page, 'fight-timer', 'data-ms');
    await page.waitForTimeout(500);
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBe(pausedAt);
    await page.getByTestId('pause-resume-button').click();
    await expect(page.getByTestId('pause-overlay')).toHaveCount(0);
    await expect
      .poll(() => readNumber(page, 'fight-timer', 'data-ms'), { timeout: 5_000 })
      .toBeLessThan(pausedAt);
    await expect(page.getByTestId('fight-vision-status')).toHaveAttribute(
      'data-status',
      'no-person',
      { timeout: 30_000 },
    );

    // 暂停后返回首页：摄像头释放
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('fight-page')).toHaveCount(0);
    await expect(page.locator('video')).toHaveCount(0);

    expect(errors).toEqual([]);
  });
});
