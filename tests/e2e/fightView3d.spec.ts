import { expect, test, type Page } from '@playwright/test';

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

    // 键盘介入降级：不再是 CAMERA 模式，切换按钮消失并回到 2D 侧视
    await page.keyboard.press('KeyJ');
    await expect(page.getByTestId('fight-input-mode')).toHaveAttribute('data-mode', 'keyboard');
    await expect(toggle).toHaveCount(0);
    await expect(host).toHaveAttribute('data-view', 'side2d');
    await expect(page.getByTestId('fight-loading')).toHaveCount(0);
    await expect(threeCanvas).toHaveCount(0);
    await expect(host.locator('canvas')).toHaveCount(1);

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
});
