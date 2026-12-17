import { expect, test, type Page } from '@playwright/test';

const STORAGE_KEY = 'real-boxing:v1';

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

test.describe('REAL BOXING 端到端流程', () => {
  test('摄像头预览 → 键盘备用开战：画布、HUD、PiP、出拳、格挡、暂停/恢复/重开', async ({
    page,
  }) => {
    const errors = watchErrors(page);

    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('difficulty-rookie').click();
    await page.getByTestId('mode-camera-button').click();
    await expect(page.getByTestId('camera-setup-page')).toBeVisible();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'idle');

    await page.getByTestId('camera-enable-button').click();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'ready', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('camera-video')).toBeVisible();

    await page.getByTestId('camera-start-fight-button').click();
    await waitForFightReady(page);

    // 摄像头流在对战页保留为画中画预览（仅预览）
    await expect(page.getByTestId('fight-pip')).toBeVisible();
    await expect(page.getByTestId('fight-pip-video')).toBeVisible();

    // 倒计时确实在推进
    const beforeTick = await readNumber(page, 'fight-timer', 'data-ms');
    await page.waitForTimeout(900);
    const afterTick = await readNumber(page, 'fight-timer', 'data-ms');
    expect(afterTick).toBeLessThan(beforeTick);

    // 键盘出拳：J/K 交替，等待对手掉血或玩家得分
    let landed = false;
    for (let round = 0; round < 5 && !landed; round += 1) {
      for (let i = 0; i < 4; i += 1) {
        await page.keyboard.press(i % 2 === 0 ? 'KeyJ' : 'KeyK');
        await page.waitForTimeout(160);
      }
      const opponentHp = await readNumber(page, 'fight-opponent-hp', 'data-hp');
      const playerScore = await readNumber(page, 'fight-player-score', 'data-score');
      landed = opponentHp < 100 || playerScore > 0;
      if (!landed) await page.waitForTimeout(1100);
    }
    expect(landed).toBe(true);

    // 完整格挡（按住 Space）
    await page.waitForTimeout(700);
    await page.keyboard.down('Space');
    await expect(page.getByTestId('fight-player-guard')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('fight-player-guard')).toContainText('完整格挡');
    await page.keyboard.up('Space');
    await expect(page.getByTestId('fight-player-guard')).toHaveCount(0, { timeout: 5_000 });

    // 点击暂停按钮：覆盖层出现，倒计时冻结
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    const pausedAt = await readNumber(page, 'fight-timer', 'data-ms');
    await page.waitForTimeout(650);
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBe(pausedAt);
    await expect(page.getByTestId('pause-timer')).toBeVisible();

    // Esc 恢复：倒计时继续
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toHaveCount(0);
    await page.waitForTimeout(900);
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBeLessThan(pausedAt);

    // Esc 暂停，再从暂停面板重新开始：计时与比分复位
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-restart-button').click();
    await expect(page.getByTestId('pause-overlay')).toHaveCount(0);
    await expect
      .poll(() => readNumber(page, 'fight-timer', 'data-ms'), { timeout: 5_000 })
      .toBeGreaterThan(55_000);
    expect(await readNumber(page, 'fight-player-score', 'data-score')).toBe(0);
    expect(await readNumber(page, 'fight-player-hp', 'data-hp')).toBe(100);
    expect(await readNumber(page, 'fight-opponent-hp', 'data-hp')).toBe(100);

    // 暂停后返回首页，摄像头随之释放
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.getByTestId('fight-page')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('完整对局结算：写入 KEYBOARD 分榜并与 CAMERA 分榜隔离，记录可持久化', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);

    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('difficulty-rookie').click();
    await page.getByTestId('mode-keyboard-button').click();
    await waitForFightReady(page);
    await expect(page.getByTestId('fight-pip')).toHaveCount(0);

    // 不做任何输入，等待 AI 终结对局（KO 或 60 秒时间到）
    await expect(page.getByTestId('result-overlay')).toBeVisible({ timeout: 78_000 });
    const reason = await page.getByTestId('result-reason').textContent();
    expect(reason === 'KO 终结' || reason === '时间到 · 点数判定').toBe(true);
    await expect(page.getByTestId('result-stats')).toContainText('出拳次数');
    await expect(page.getByTestId('result-input-note')).toContainText('KEYBOARD 分榜');

    const stored = await page.evaluate((key) => {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as unknown) : null;
    }, STORAGE_KEY);
    expect(stored).not.toBeNull();
    const payload = stored as {
      version: number;
      records: {
        camera: unknown[];
        keyboard: Array<{ inputMode: string; assist: boolean; difficulty: string }>;
      };
    };
    expect(payload.version).toBe(1);
    expect(payload.records.camera).toHaveLength(0);
    expect(payload.records.keyboard).toHaveLength(1);
    expect(payload.records.keyboard[0]?.inputMode).toBe('keyboard');
    expect(payload.records.keyboard[0]?.assist).toBe(true);
    expect(payload.records.keyboard[0]?.difficulty).toBe('rookie');

    // 再来一局：结算关闭、计时与比分复位，不会立刻多出第二条记录
    await page.getByTestId('result-restart-button').click();
    await expect(page.getByTestId('result-overlay')).toHaveCount(0);
    await expect
      .poll(() => readNumber(page, 'fight-timer', 'data-ms'), { timeout: 5_000 })
      .toBeGreaterThan(55_000);
    expect(await readNumber(page, 'fight-player-score', 'data-score')).toBe(0);

    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    // 战绩弹窗：键盘分榜 1 条，CAMERA 分榜为空
    await page.getByTestId('home-records-button').click();
    await expect(page.getByTestId('records-modal')).toBeVisible();
    await expect(page.getByTestId('record-row')).toHaveCount(1);
    await expect(page.getByTestId('record-row').first()).toContainText('KEYBOARD ASSIST');
    await page.getByTestId('records-tab-camera').click();
    await expect(page.getByTestId('records-empty')).toBeVisible();
    await expect(page.getByTestId('records-empty')).toContainText('CAMERA 分榜暂无记录');
    await expect(page.getByTestId('record-row')).toHaveCount(0);
    await page.getByTestId('modal-close').click();
    await expect(page.getByTestId('records-modal')).toHaveCount(0);

    // 刷新后记录仍在（localStorage 持久化）
    await page.reload();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await page.getByTestId('home-records-button').click();
    await expect(page.getByTestId('record-row')).toHaveCount(1);
    await page.getByTestId('modal-close').click();

    expect(errors).toEqual([]);
  });

  test('设置页：开关与默认难度持久化，空记录时清除按钮禁用', async ({ page }) => {
    const errors = watchErrors(page);

    await gotoHome(page);
    await page.getByTestId('home-nav-settings').click();
    await expect(page.getByTestId('settings-page')).toBeVisible();

    const showHints = page.getByTestId('toggle-show-hints');
    const reduceMotion = page.getByTestId('toggle-reduce-motion');
    const mirror = page.getByTestId('toggle-mirror-camera');

    await expect(showHints).toHaveAttribute('aria-checked', 'true');
    await expect(reduceMotion).toHaveAttribute('aria-checked', 'false');
    await expect(mirror).toHaveAttribute('aria-checked', 'true');

    await showHints.click();
    await reduceMotion.click();
    await mirror.click();
    await page.getByTestId('default-difficulty-champion').click();

    await expect(showHints).toHaveAttribute('aria-checked', 'false');
    await expect(reduceMotion).toHaveAttribute('aria-checked', 'true');
    await expect(mirror).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
    expect(await page.locator('html').getAttribute('data-reduce-motion')).toBe('true');

    // 无记录时清除按钮禁用，计数为 0
    await expect(page.getByTestId('settings-camera-count')).toHaveText('0');
    await expect(page.getByTestId('settings-keyboard-count')).toHaveText('0');
    await expect(page.getByTestId('settings-clear-records-button')).toBeDisabled();

    // 刷新后设置保持
    await page.reload();
    await expect(page.getByTestId('home-page')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-reduce-motion', 'true');
    await page.getByTestId('home-nav-settings').click();
    await expect(page.getByTestId('toggle-show-hints')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('toggle-reduce-motion')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('toggle-mirror-camera')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('default-difficulty-champion')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // 默认难度同步到模式选择页
    await page.getByTestId('settings-back-button').click();
    await openModes(page);
    await expect(page.getByTestId('difficulty-champion')).toHaveAttribute('aria-checked', 'true');

    expect(errors).toEqual([]);
  });

  test('摄像头权限被拒：显示中文错误提示、可重试，并可切到键盘备用开战', async ({ page }) => {
    const errors = watchErrors(page);
    await page.addInitScript(() => {
      const deny = () =>
        Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: deny, enumerateDevices: async () => [] },
      });
    });

    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('mode-camera-button').click();
    await expect(page.getByTestId('camera-setup-page')).toBeVisible();

    await page.getByTestId('camera-enable-button').click();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('camera-error')).toBeVisible();
    await expect(page.getByTestId('camera-error-title')).toHaveText('摄像头权限被拒绝');
    await expect(page.getByTestId('camera-retry-button')).toBeVisible();

    // 重试仍然失败，但状态可恢复
    await page.getByTestId('camera-retry-button').click();
    await expect(page.getByTestId('camera-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId('camera-error-title')).toHaveText('摄像头权限被拒绝');

    await page.getByTestId('camera-fallback-button').click();
    await waitForFightReady(page);
    await expect(page.getByTestId('fight-pip')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('浏览器不支持摄像头：进入页面即提示并可直接使用键盘备用', async ({ page }) => {
    const errors = watchErrors(page);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    });

    await gotoHome(page);
    await openModes(page);
    await page.getByTestId('mode-camera-button').click();
    await expect(page.getByTestId('camera-setup-page')).toBeVisible();

    await expect(page.getByTestId('camera-error')).toBeVisible();
    await expect(page.getByTestId('camera-error-title')).toHaveText('当前浏览器不支持摄像头采集');
    await expect(page.getByTestId('camera-enable-button')).toHaveCount(0);
    await expect(page.getByTestId('camera-retry-button')).toHaveCount(0);

    await page.getByTestId('camera-fallback-button').click();
    await waitForFightReady(page);

    expect(errors).toEqual([]);
  });
});
