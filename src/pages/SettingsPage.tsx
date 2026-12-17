import { useState } from 'react';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { InputBadge } from '../components/InputBadge';
import { Modal } from '../components/Modal';
import { ScreenShell } from '../components/ScreenShell';
import { SegmentedControl, type SegmentedOption } from '../components/SegmentedControl';
import { Toggle } from '../components/Toggle';
import { TopBar } from '../components/TopBar';
import { CheckIcon, GearIcon, TrashIcon } from '../components/icons';
import { DIFFICULTY_ORDER, DIFFICULTY_PROFILES } from '../game/core/rules';
import type { Difficulty } from '../game/core/types';
import { STORAGE_KEY, STORAGE_VERSION } from '../store/persistence';
import { useAppStore } from '../store/appStore';
import { RECOGNIZER_PRESETS, type RecognizerPresetId } from '../vision/config';
import styles from './SettingsPage.module.css';

const DIFFICULTY_OPTIONS: Array<SegmentedOption<Difficulty>> = DIFFICULTY_ORDER.map((id) => {
  const profile = DIFFICULTY_PROFILES[id];
  return {
    value: id,
    label: profile.label,
    hint: profile.englishLabel,
  };
});

const SENSITIVITY_SHORT_HINT: Record<RecognizerPresetId, string> = {
  sensitive: '易触发',
  standard: '均衡',
  strict: '少误判',
};

const SENSITIVITY_OPTIONS: Array<SegmentedOption<RecognizerPresetId>> = RECOGNIZER_PRESETS.map(
  (preset) => ({
    value: preset.id,
    label: preset.label,
    hint: SENSITIVITY_SHORT_HINT[preset.id],
  }),
);

export function SettingsPage() {
  const navigate = useAppStore((state) => state.navigate);
  const settings = useAppStore((state) => state.settings);
  const records = useAppStore((state) => state.records);
  const updateSetting = useAppStore((state) => state.updateSetting);
  const clearRecords = useAppStore((state) => state.clearRecords);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [cleared, setCleared] = useState(false);

  const totalRecords = records.camera.length + records.keyboard.length;
  const sensitivityPreset =
    RECOGNIZER_PRESETS.find((preset) => preset.id === settings.recognitionSensitivity) ??
    RECOGNIZER_PRESETS[1]!;

  const handleConfirmClear = () => {
    clearRecords();
    setConfirmOpen(false);
    setCleared(true);
  };

  const closeConfirm = () => setConfirmOpen(false);

  return (
    <ScreenShell
      testId="settings-page"
      topBar={
        <TopBar
          onBack={() => navigate('home')}
          eyebrow="SETTINGS"
          title="设置"
          right={
            <Badge tone="amber">
              <GearIcon style={{ width: 15, height: 15 }} />
              本地存储 · LOCAL
            </Badge>
          }
        />
      }
    >
      <div className={styles.page}>
        <header className={styles.head}>
          <span className="eyebrow">TUNE YOUR FIGHT</span>
          <h1 className={styles.title}>设置</h1>
          <p className={styles.subtitle}>
            所有改动都会立即生效并保存到本机浏览器（localStorage），不会上传到任何服务器。刷新或下次打开仍然保留。
          </p>
        </header>

        <section className={styles.card} aria-labelledby="settings-display-title">
          <div className={styles.cardHead}>
            <div>
              <span className="eyebrow">DISPLAY &amp; FEEDBACK</span>
              <h2 id="settings-display-title" className={styles.cardTitle}>
                画面与反馈
              </h2>
            </div>
            <Badge tone="muted">即时生效</Badge>
          </div>
          <div className={styles.rows}>
            <Toggle
              label="镜像摄像头预览"
              description="开启后摄像头页与对局画中画按镜子方向显示画面，更符合照镜子的直觉；关闭则显示原始画面。"
              checked={settings.mirrorCamera}
              onChange={(next) => updateSetting('mirrorCamera', next)}
              testId="toggle-mirror-camera"
            />
            <Toggle
              label="显示键位提示"
              description="在对战页底部显示当前按键对应的动作提示条。熟练后可以关闭，让拳台画面更干净。"
              checked={settings.showHints}
              onChange={(next) => updateSetting('showHints', next)}
              testId="toggle-show-hints"
            />
            <Toggle
              label="减少动态效果"
              description="关闭命中震屏、飘字粒子等表现层动效，并停用界面 CSS 动画。适合容易晕动或使用低性能设备的场景。"
              checked={settings.reduceMotion}
              onChange={(next) => updateSetting('reduceMotion', next)}
              testId="toggle-reduce-motion"
            />
          </div>
        </section>

        <section className={styles.card} aria-labelledby="settings-vision-title">
          <div className={styles.cardHead}>
            <div>
              <span className="eyebrow">VISION RECOGNITION</span>
              <h2 id="settings-vision-title" className={styles.cardTitle}>
                动作识别灵敏度
              </h2>
            </div>
            <Badge tone="outline">{sensitivityPreset.label}</Badge>
          </div>
          <p className={styles.cardNote}>
            调整摄像头动作识别（左 / 右直拳、左 / 右勾拳、格挡、闪避）的触发难易程度：灵敏更容易触发，适合光线一般或动作幅度较小；严格更保守，误判更少但要求动作更完整。选择后立即生效，用于 CAMERA 对战与动作识别测试页；“摄像头启动”页可进行站姿校准进一步稳定识别。键盘备用模式不受此设置影响。
          </p>
          <div className={styles.field}>
            <SegmentedControl
              value={settings.recognitionSensitivity}
              options={SENSITIVITY_OPTIONS}
              onChange={(next) => updateSetting('recognitionSensitivity', next)}
              ariaLabel="动作识别灵敏度"
              testIdPrefix="recognition-sensitivity"
            />
            <div className={styles.diffPreview}>
              <span className={styles.diffPreviewLabel}>当前档位：</span>
              <span>{sensitivityPreset.hint}</span>
            </div>
          </div>
        </section>

        <section className={styles.card} aria-labelledby="settings-difficulty-title">
          <div className={styles.cardHead}>
            <div>
              <span className="eyebrow">DEFAULT OPPONENT</span>
              <h2 id="settings-difficulty-title" className={styles.cardTitle}>
                默认对手强度
              </h2>
            </div>
            <Badge tone="outline">{DIFFICULTY_PROFILES[settings.defaultDifficulty].opponentName}</Badge>
          </div>
          <p className={styles.cardNote}>
            进入模式选择页时默认选中的难度。在模式选择页临时切换难度不会改写这里的默认值。
          </p>
          <div className={styles.field}>
            <SegmentedControl
              value={settings.defaultDifficulty}
              options={DIFFICULTY_OPTIONS}
              onChange={(next) => updateSetting('defaultDifficulty', next)}
              ariaLabel="默认对手强度"
              testIdPrefix="default-difficulty"
            />
            <div className={styles.diffPreview}>
              <span className={styles.diffPreviewLabel}>当前档位：</span>
              <span>{DIFFICULTY_PROFILES[settings.defaultDifficulty].description}</span>
            </div>
          </div>
        </section>

        <section className={styles.card} aria-labelledby="settings-data-title">
          <div className={styles.cardHead}>
            <div>
              <span className="eyebrow">LOCAL DATA</span>
              <h2 id="settings-data-title" className={styles.cardTitle}>
                本地战绩与数据
              </h2>
            </div>
            <Badge tone="muted">
              存储键 {STORAGE_KEY} · v{STORAGE_VERSION}
            </Badge>
          </div>
          <p className={styles.cardNote}>
            成绩按输入方式分库存放、分别排名，任何情况下都不会混合。清除操作只影响本机浏览器里的战绩，不影响设置项。
          </p>
          <div className={styles.bucketGrid}>
            <div className={styles.bucket}>
              <InputBadge mode="camera" compact />
              <span className={styles.bucketCount} data-testid="settings-camera-count">
                {records.camera.length}
              </span>
              <span className={styles.bucketUnit}>条记录</span>
              <p>只存真实摄像头动作识别的对局，识别模块上线前保持为空。</p>
            </div>
            <div className={styles.bucket}>
              <InputBadge mode="keyboard" compact />
              <span className={styles.bucketCount} data-testid="settings-keyboard-count">
                {records.keyboard.length}
              </span>
              <span className={styles.bucketUnit}>条记录</span>
              <p>键盘对战产生的全部成绩，最多保留 50 条并按分数排序。</p>
            </div>
          </div>
          <div className={styles.dangerRow}>
            <div className={styles.dangerInfo}>
              <span className={styles.dangerTitle}>清除本地战绩</span>
              <p>
                将同时清空 CAMERA 与 KEYBOARD ASSIST 两个分榜，共 {totalRecords} 条记录，操作后无法恢复。
              </p>
              {cleared && totalRecords === 0 ? (
                <span className={styles.clearedNote} data-testid="settings-cleared-note">
                  <CheckIcon style={{ width: 14, height: 14 }} />
                  本地战绩已清空
                </span>
              ) : null}
            </div>
            <Button
              variant="danger"
              icon={<TrashIcon />}
              onClick={() => setConfirmOpen(true)}
              disabled={totalRecords === 0}
              data-testid="settings-clear-records-button"
            >
              清除本地战绩
            </Button>
          </div>
        </section>

        <div className={styles.footActions}>
          <Button variant="secondary" onClick={() => navigate('home')} data-testid="settings-back-button">
            返回首页
          </Button>
        </div>
      </div>

      {confirmOpen ? (
        <Modal
          size="sm"
          eyebrow="CONFIRM"
          title="确认清除本地战绩？"
          onClose={closeConfirm}
          testId="clear-records-modal"
          footer={
            <>
              <Button variant="ghost" onClick={closeConfirm} data-testid="cancel-clear-records">
                取消
              </Button>
              <Button
                variant="danger"
                icon={<TrashIcon />}
                onClick={handleConfirmClear}
                data-testid="confirm-clear-records"
              >
                确认清除（{totalRecords} 条）
              </Button>
            </>
          }
        >
          <p className={styles.modalText}>
            这会永久删除本机保存的 <strong>{records.camera.length}</strong> 条 CAMERA 记录与{' '}
            <strong>{records.keyboard.length}</strong> 条 KEYBOARD ASSIST 记录，且无法恢复。
          </p>
          <p className={styles.modalHint}>设置项（镜像、键位提示、减少动态效果、默认难度）不会被重置。</p>
        </Modal>
      ) : null}
    </ScreenShell>
  );
}
