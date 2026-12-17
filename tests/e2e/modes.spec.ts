import { expect, test, type Page } from '@playwright/test';

const STORAGE_KEY = 'real-boxing:v1';

interface StoredRecord {
  mode: string;
  inputMode: string;
  assist: boolean;
  difficulty: string;
  outcome: string;
  finishReason: string;
  score: number;
  durationMs: number;
  timerLeftMs: number;
  stats: {
    punchesThrown: number;
    punchesLanded: number;
    accuracy: number;
    blocks: number;
    dodges: number;
    maxCombo: number;
    damageDealt: number;
    damageTaken: number;
    extras?: Record<string, number>;
  };
}

interface StoredPayload {
  version: number;
  records: { camera: StoredRecord[]; keyboard: StoredRecord[] };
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

async function readNumber(page: Page, testId: string, attr: string): Promise<number> {
  return Number(await page.getByTestId(testId).getAttribute(attr));
}

async function statValue(page: Page, testId: string): Promise<string> {
  return ((await page.getByTestId(testId).locator('strong').first().textContent()) ?? '').trim();
}

async function readStoredRecords(page: Page): Promise<StoredPayload['records']> {
  const payload = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  }, STORAGE_KEY);
  expect(payload, 'localStorage 中应已写入战绩数据').not.toBeNull();
  return (payload as StoredPayload).records;
}

/** 依次选卡片 →（可选难度）→ 跳过摄像头键盘开战 → 等对局 HUD 与拳台就绪 */
async function startKeyboardMode(
  page: Page,
  mode: string,
  difficulty?: 'rookie',
): Promise<void> {
  await openModes(page);
  await page.getByTestId(`mode-card-${mode}`).click();
  await expect(page.getByTestId('mode-detail')).toHaveAttribute('data-mode', mode);
  if (difficulty) {
    await page.getByTestId(`difficulty-${difficulty}`).click();
    await expect(page.getByTestId(`difficulty-${difficulty}`)).toHaveAttribute(
      'aria-checked',
      'true',
    );
  }
  await page.getByTestId('mode-keyboard-button').click();
  await expect(page.getByTestId('fight-page')).toBeVisible();
  await expect(page.getByTestId('mode-hud')).toHaveAttribute('data-mode', mode);
  await expect(page.getByTestId('fight-canvas-host').locator('canvas')).toHaveCount(1);
  await expect(page.getByTestId('fight-loading')).toHaveCount(0);
}

const KEY_BY_MOVE: Record<string, string> = {
  'left-straight': 'KeyJ',
  'right-straight': 'KeyK',
  'left-hook': 'KeyU',
  'right-hook': 'KeyI',
};

function keyForMove(hand: string | null, kind: string | null): string {
  const key = KEY_BY_MOVE[`${hand}-${kind}`];
  expect(key, `未知的组合步骤 ${hand}/${kind}`).toBeTruthy();
  return key ?? 'KeyJ';
}

test.describe('REAL BOXING 六种游戏模式', () => {
  test('模式选择页：六张模式卡片、详情切换与难度区显示', async ({ page }) => {
    const errors = watchErrors(page);
    await gotoHome(page);
    await openModes(page);

    const modes = ['classic', 'training', 'defense', 'combo', 'survival', 'rhythm'] as const;
    for (const id of modes) {
      await expect(page.getByTestId(`mode-card-${id}`)).toBeVisible();
    }
    const detail = page.getByTestId('mode-detail');
    const badge = page.getByTestId('mode-detail-badge');
    const rules = page.getByTestId('mode-detail-rules');

    // 默认选中经典对战（CORE，受难度影响）
    await expect(detail).toHaveAttribute('data-mode', 'classic');
    await expect(page.getByTestId('mode-card-classic')).toHaveAttribute('data-selected', 'true');
    await expect(badge).toHaveText('CORE · 核心玩法');
    await expect(page.getByTestId('difficulty-rookie')).toBeVisible();
    await expect(page.getByTestId('mode-difficulty-note')).toHaveCount(0);

    // 沙袋训练（CORE）：固定规则，不显示难度区
    await page.getByTestId('mode-card-training').click();
    await expect(detail).toHaveAttribute('data-mode', 'training');
    await expect(page.getByTestId('mode-card-training')).toHaveAttribute('data-selected', 'true');
    await expect(page.getByTestId('mode-card-classic')).toHaveAttribute('data-selected', 'false');
    await expect(badge).toHaveText('CORE · 核心玩法');
    await expect(rules).toContainText('训练时长');
    await expect(rules).toContainText('30 秒');
    await expect(page.getByTestId('difficulty-rookie')).toHaveCount(0);
    await expect(page.getByTestId('mode-difficulty-note')).toBeVisible();

    // 防守训练（CORE）：受难度影响
    await page.getByTestId('mode-card-defense').click();
    await expect(detail).toHaveAttribute('data-mode', 'defense');
    await expect(badge).toHaveText('CORE · 核心玩法');
    await expect(rules).toContainText('挑战时长');
    await expect(rules).toContainText('45 秒');
    await expect(page.getByTestId('difficulty-rookie')).toBeVisible();
    await expect(page.getByTestId('mode-difficulty-note')).toHaveCount(0);

    // 连击挑战（EXTENDED）：固定规则
    await page.getByTestId('mode-card-combo').click();
    await expect(detail).toHaveAttribute('data-mode', 'combo');
    await expect(badge).toHaveText('EXTENDED · 扩展玩法');
    await expect(rules).toContainText('6 组');
    await expect(page.getByTestId('difficulty-rookie')).toHaveCount(0);
    await expect(page.getByTestId('mode-difficulty-note')).toBeVisible();

    // 生存挑战（EXTENDED）：受难度影响
    await page.getByTestId('mode-card-survival').click();
    await expect(detail).toHaveAttribute('data-mode', 'survival');
    await expect(badge).toHaveText('EXTENDED · 扩展玩法');
    await expect(rules).toContainText('生存得分');
    await expect(page.getByTestId('difficulty-champion')).toBeVisible();
    await expect(page.getByTestId('mode-difficulty-note')).toHaveCount(0);

    // 节奏拳击（EXTENDED）：固定规则
    await page.getByTestId('mode-card-rhythm').click();
    await expect(detail).toHaveAttribute('data-mode', 'rhythm');
    await expect(badge).toHaveText('EXTENDED · 扩展玩法');
    await expect(rules).toContainText('PERFECT');
    await expect(page.getByTestId('difficulty-rookie')).toHaveCount(0);
    await expect(page.getByTestId('mode-difficulty-note')).toBeVisible();

    // 开始按钮始终可用
    await expect(page.getByTestId('mode-keyboard-button')).toBeEnabled();
    await expect(page.getByTestId('mode-camera-button')).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('沙袋训练（TRAINING）：键盘出拳计分，30 秒结算写入 KEYBOARD 分榜并可按模式筛选', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    await gotoHome(page);
    await startKeyboardMode(page, 'training');

    await expect(page.getByTestId('training-panel')).toBeVisible();
    await expect(page.getByTestId('training-bag')).toBeVisible();
    await expect(page.getByTestId('training-thrown').locator('strong')).toHaveText('0');
    await expect(page.getByTestId('training-accuracy')).toHaveAttribute('data-value', '0');
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBeLessThanOrEqual(30_000);

    // 第一次干净命中
    await page.keyboard.press('KeyJ'); // 左直拳
    await expect
      .poll(() => readNumber(page, 'fight-player-score', 'data-score'), { intervals: [50] })
      .toBeGreaterThan(0);
    // 等收招（280ms）与沙袋回摆结束（命中后 330ms），在 900ms 交替连击窗口内换手再命中一次 → 连击 ×2
    await page.waitForTimeout(340);
    await page.keyboard.press('KeyK'); // 右直拳
    await expect(page.getByTestId('training-landed').locator('strong')).toHaveText('2', {
      timeout: 3_000,
    });
    await expect(page.getByTestId('training-max-combo')).toHaveAttribute('data-value', '2');
    await expect(page.getByTestId('training-last-quality')).toHaveAttribute(
      'data-quality',
      'clean',
    );
    await expect(page.getByTestId('training-last-quality')).toContainText('CLEAN +');
    await expect(page.getByTestId('training-thrown').locator('strong')).toHaveText('2');
    await expect(page.getByTestId('training-accuracy')).toHaveAttribute('data-value', '100');

    // 等 30 秒训练结束：统一结果页展示训练结算
    await expect(page.getByTestId('result-overlay')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('result-banner')).toContainText('TRAINED');
    await expect(page.getByTestId('result-reason')).toHaveText('训练时间到');
    await expect(page.getByTestId('result-stats')).toContainText('命中沙袋');
    await expect(page.getByTestId('result-stats')).toContainText('最快拳速');
    await expect(page.getByTestId('result-input-note')).toContainText('KEYBOARD 分榜');

    const records = await readStoredRecords(page);
    expect(records.camera).toHaveLength(0);
    expect(records.keyboard).toHaveLength(1);
    const record = records.keyboard[0]!;
    expect(record.mode).toBe('training');
    expect(record.inputMode).toBe('keyboard');
    expect(record.assist).toBe(true);
    expect(record.outcome).toBe('win');
    expect(record.finishReason).toBe('timeUp');
    expect(record.score).toBeGreaterThan(0);
    expect(record.stats.punchesThrown).toBe(2);
    expect(record.stats.punchesLanded).toBe(2);
    expect(record.stats.accuracy).toBe(100);
    expect(record.stats.maxCombo).toBe(2);
    expect(record.stats.extras?.bestSpeed ?? 0).toBeGreaterThanOrEqual(1.6);
    expect(record.stats.extras?.avgSpeed ?? 0).toBeGreaterThan(0);

    // 再来一局：HUD 计数、分数与沙袋状态复位
    await page.getByTestId('result-restart-button').click();
    await expect(page.getByTestId('result-overlay')).toHaveCount(0);
    await expect(page.getByTestId('training-thrown').locator('strong')).toHaveText('0');
    await expect(page.getByTestId('fight-player-score')).toHaveAttribute('data-score', '0');
    await expect(page.getByTestId('training-bag')).toHaveAttribute('data-state', 'ready');
    await expect
      .poll(() => readNumber(page, 'fight-timer', 'data-ms'))
      .toBeGreaterThan(25_000);

    // 暂停退出，回首页查看战绩：按模式筛选
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    await page.getByTestId('home-records-button').click();
    await expect(page.getByTestId('records-modal')).toBeVisible();
    await expect(page.getByTestId('record-row')).toHaveCount(1);
    const row = page.getByTestId('record-row').first();
    await expect(row).toHaveAttribute('data-mode', 'training');
    await expect(row).toContainText('沙袋训练');
    await expect(row).toContainText('KEYBOARD ASSIST');
    await expect(row).toContainText('训练时间到');
    await expect(row).toContainText('最快拳速');

    await page.getByTestId('records-mode-combo').click();
    await expect(page.getByTestId('records-filter-empty')).toBeVisible();
    await expect(page.getByTestId('record-row')).toHaveCount(0);
    await page.getByTestId('records-mode-training').click();
    await expect(page.getByTestId('record-row')).toHaveCount(1);
    await page.getByTestId('modal-close').click();
    await expect(page.getByTestId('records-modal')).toHaveCount(0);

    expect(errors).toEqual([]);
  });

  test('防守训练（DEFENSE）：按住空格完整格挡得分并统计，可暂停退出', async ({ page }) => {
    const errors = watchErrors(page);
    await gotoHome(page);
    await startKeyboardMode(page, 'defense', 'rookie');

    await expect(page.getByTestId('defense-panel')).toBeVisible();
    await expect(page.getByTestId('defense-objective')).toBeVisible();
    await expect(page.getByTestId('mode-incoming')).toBeVisible();
    await expect(page.getByTestId('defense-last-result')).toHaveAttribute('data-result', 'none');

    // 按住空格保持完整格挡
    await page.keyboard.down('Space');
    await expect(page.getByTestId('fight-player-guard')).toContainText('完整格挡', {
      timeout: 3_000,
    });
    // 来拳前摇推进
    await expect(page.getByTestId('mode-incoming')).toHaveAttribute('data-active', 'true', {
      timeout: 6_000,
    });
    // 来拳被完整格挡：判定、得分、伤害与体力消耗
    await expect(page.getByTestId('defense-last-result')).toHaveAttribute('data-result', 'full', {
      timeout: 4_000,
    });
    await expect(page.getByTestId('defense-last-result')).toContainText('完整格挡');
    const hpAfterBlock = await readNumber(page, 'fight-player-hp', 'data-hp');
    expect(hpAfterBlock).toBeLessThan(100);
    expect(hpAfterBlock).toBeGreaterThan(90);
    expect(await readNumber(page, 'fight-player-stamina', 'data-stamina')).toBeLessThan(100);
    expect(
      Number(await page.getByTestId('defense-success').getAttribute('data-success')),
    ).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId('defense-success')).toHaveAttribute('data-fails', '0');
    expect(Number(await statValue(page, 'defense-full-blocks'))).toBeGreaterThanOrEqual(1);
    await expect(page.getByTestId('defense-half-blocks').locator('strong')).toHaveText('0');
    await expect(page.getByTestId('defense-dodges').locator('strong')).toHaveText('0');
    expect(await readNumber(page, 'fight-player-score', 'data-score')).toBeGreaterThanOrEqual(10);

    // 松开空格 → 格挡提示消失
    await page.keyboard.up('Space');
    await expect(page.getByTestId('fight-player-guard')).toHaveCount(0, { timeout: 3_000 });

    // 暂停冻结计时，再返回首页
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    const pausedAt = await readNumber(page, 'fight-timer', 'data-ms');
    await page.waitForTimeout(500);
    expect(await readNumber(page, 'fight-timer', 'data-ms')).toBe(pausedAt);
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('连击挑战（COMBO）：按提示顺序出拳推进组合、整组奖励与打错重置', async ({ page }) => {
    const errors = watchErrors(page);
    await gotoHome(page);
    await startKeyboardMode(page, 'combo');

    await expect(page.getByTestId('combo-panel')).toBeVisible();
    await expect(page.getByTestId('combo-objective')).toBeVisible();
    const progress = page.getByTestId('combo-progress');
    await expect(progress).toHaveAttribute('data-round', '0');
    await expect(progress).toHaveAttribute('data-step', '0');
    await expect(progress).toHaveAttribute('data-combos', '0');
    await expect(page.getByTestId(/^combo-move-\d+$/)).toHaveCount(3); // 第 1 组 3 拳

    // 第 1 组前两拳按提示命中：+10、+12
    for (let i = 0; i < 2; i += 1) {
      const chip = page.getByTestId(`combo-move-${i}`);
      const hand = await chip.getAttribute('data-hand');
      const kind = await chip.getAttribute('data-kind');
      await page.keyboard.press(keyForMove(hand, kind));
      await expect(progress).toHaveAttribute('data-step', String(i + 1), { timeout: 2_000 });
      await expect(chip).toHaveAttribute('data-state', 'done');
      await page.waitForTimeout(300);
    }

    // 最后一拳：+14 且整组零失误 +30，立即进入第 2 组
    const lastChip = page.getByTestId('combo-move-2');
    await page.keyboard.press(
      keyForMove(await lastChip.getAttribute('data-hand'), await lastChip.getAttribute('data-kind')),
    );
    await expect(progress).toHaveAttribute('data-combos', '1', { timeout: 2_000 });
    await expect(progress).toHaveAttribute('data-round', '1');
    await expect(progress).toHaveAttribute('data-step', '0');
    await expect(page.getByTestId('combo-last-outcome')).toHaveAttribute('data-outcome', 'clear');
    await expect(page.getByTestId('combo-streak')).toHaveAttribute('data-streak', '3');
    await expect(page.getByTestId('fight-player-score')).toHaveAttribute('data-score', '66');

    // 第 2 组：故意用错误的手出同样的拳 → 本组进度归零、连击清零、不得分
    const first = page.getByTestId('combo-move-0');
    const hand = await first.getAttribute('data-hand');
    const kind = await first.getAttribute('data-kind');
    await page.waitForTimeout(250);
    await page.keyboard.press(keyForMove(hand === 'left' ? 'right' : 'left', kind));
    await expect(page.getByTestId('combo-last-outcome')).toHaveAttribute('data-outcome', 'wrong', {
      timeout: 2_000,
    });
    await expect(progress).toHaveAttribute('data-step', '0');
    await expect(progress).toHaveAttribute('data-combos', '1');
    await expect(page.getByTestId('combo-streak')).toHaveAttribute('data-streak', '0');
    await expect(page.getByTestId('fight-player-score')).toHaveAttribute('data-score', '66');

    // 重新按提示打对第一拳：连击从 1 重新累计，+10
    await page.waitForTimeout(300);
    await page.keyboard.press(keyForMove(hand, kind));
    await expect(progress).toHaveAttribute('data-step', '1', { timeout: 2_000 });
    await expect(page.getByTestId('combo-last-outcome')).toHaveAttribute('data-outcome', 'correct');
    await expect(page.getByTestId('combo-streak')).toHaveAttribute('data-streak', '1');
    await expect(page.getByTestId('fight-player-score')).toHaveAttribute('data-score', '76');

    // 未完成挑战即中途退出
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('生存挑战（SURVIVAL）：波次推进与存活计分，被击倒后展示止步波次并可重开', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    await gotoHome(page);
    await startKeyboardMode(page, 'survival', 'rookie');

    await expect(page.getByTestId('defense-panel')).toBeVisible();
    await expect(page.getByTestId('survival-objective')).toBeVisible();
    await expect(page.getByTestId('survival-wave')).toHaveAttribute('data-wave', '1');
    await expect(page.getByTestId('survival-wave')).toContainText('第 1 波');

    // 不防守：AI 首次命中记为被击中并扣血
    await expect(page.getByTestId('defense-last-result')).toHaveAttribute('data-result', 'hit', {
      timeout: 8_000,
    });
    expect(await readNumber(page, 'fight-player-hp', 'data-hp')).toBeLessThan(100);
    expect(
      Number(await page.getByTestId('defense-success').getAttribute('data-fails')),
    ).toBeGreaterThanOrEqual(1);
    // 存活时间持续加分（每秒 +3）
    await expect
      .poll(() => readNumber(page, 'fight-player-score', 'data-score'))
      .toBeGreaterThan(0);

    // 挂机直至 HP 归零（rookie 约 20 秒内被击倒）
    await expect(page.getByTestId('result-overlay')).toBeVisible({ timeout: 40_000 });
    await expect(page.getByTestId('result-banner')).toContainText('RUN OVER');
    const reason = ((await page.getByTestId('result-reason').textContent()) ?? '').trim();
    expect(reason).toMatch(/^止步第 \d+ 波 · HP 归零$/);
    await expect(page.getByTestId('result-stats')).toContainText('坚持时间');
    await expect(page.getByTestId('result-stats')).toContainText('到达波次');
    await expect(page.getByTestId('result-input-note')).toContainText('KEYBOARD 分榜');

    const records = await readStoredRecords(page);
    expect(records.camera).toHaveLength(0);
    expect(records.keyboard).toHaveLength(1);
    const record = records.keyboard[0]!;
    expect(record.mode).toBe('survival');
    expect(record.inputMode).toBe('keyboard');
    expect(record.assist).toBe(true);
    expect(record.outcome).toBe('lose');
    expect(record.finishReason).toBe('ko');
    expect(record.score).toBeGreaterThan(0);
    expect(record.stats.punchesThrown).toBe(0);
    const extras = record.stats.extras ?? {};
    expect(extras.wave).toBeGreaterThanOrEqual(1);
    expect(extras.survivalMs).toBeGreaterThan(5_000);
    expect(extras.defenseSuccess).toBe(0);

    // 再来一局后立刻暂停：波次、HP、分数复位
    await page.getByTestId('result-restart-button').click();
    await expect(page.getByTestId('result-overlay')).toHaveCount(0);
    await expect(page.getByTestId('survival-wave')).toHaveAttribute('data-wave', '1');
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await expect(page.getByTestId('fight-player-hp')).toHaveAttribute('data-hp', '100');
    await expect(page.getByTestId('fight-player-score')).toHaveAttribute('data-score', '0');
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('节奏拳击（RHYTHM）：错过拍点判 MISS，按时长结算评级并可重开', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = watchErrors(page);
    await gotoHome(page);
    await startKeyboardMode(page, 'rhythm');

    await expect(page.getByTestId('rhythm-panel')).toBeVisible();
    await expect(page.getByTestId('rhythm-objective')).toBeVisible();
    await expect(page.getByTestId('rhythm-beat')).toBeVisible();
    await expect(page.getByTestId('rhythm-cues')).toBeVisible();

    // 不出拳：第一个拍点过期后判 MISS，准确度随之下降
    await expect(page.getByTestId('rhythm-last-result')).toHaveAttribute('data-rating', 'miss', {
      timeout: 6_000,
    });
    await expect(page.getByTestId('rhythm-last-result')).toContainText('MISS');
    await expect
      .poll(async () =>
        Number(await page.getByTestId('rhythm-accuracy').getAttribute('data-accuracy')),
      )
      .toBeLessThan(100);

    // 19.2 秒节拍结束：统一结果页展示节奏结算（0% → D 评级，落败）
    await expect(page.getByTestId('result-overlay')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('result-banner')).toContainText('OFF BEAT');
    await expect(page.getByTestId('result-reason')).toHaveText('准确度 0% · 评级 D');
    await expect(page.getByTestId('result-stats')).toContainText('PERFECT');
    await expect(page.getByTestId('result-stats')).toContainText('MISS');
    await expect(page.getByTestId('result-input-note')).toContainText('KEYBOARD 分榜');

    const records = await readStoredRecords(page);
    expect(records.camera).toHaveLength(0);
    expect(records.keyboard).toHaveLength(1);
    const record = records.keyboard[0]!;
    expect(record.mode).toBe('rhythm');
    expect(record.inputMode).toBe('keyboard');
    expect(record.assist).toBe(true);
    expect(record.outcome).toBe('lose');
    expect(record.finishReason).toBe('timeUp');
    expect(record.score).toBe(0);
    const extras = record.stats.extras ?? {};
    expect(extras.rhythmAccuracy).toBe(0);
    expect(extras.perfect).toBe(0);
    expect(extras.good).toBe(0);
    expect(extras.miss).toBe(14);
    expect(extras.bpm).toBe(100);

    // 再来一局：节奏面板复位仍在，随后暂停退出
    await page.getByTestId('result-restart-button').click();
    await expect(page.getByTestId('result-overlay')).toHaveCount(0);
    await expect(page.getByTestId('rhythm-panel')).toBeVisible();
    await expect(page.getByTestId('rhythm-cues')).toBeVisible();
    await page.getByTestId('fight-pause-button').click();
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await page.getByTestId('pause-home-button').click();
    await expect(page.getByTestId('home-page')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
