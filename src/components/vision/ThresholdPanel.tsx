import type { CSSProperties } from 'react';
import {
  RECOGNIZER_PRESETS,
  THRESHOLD_CONTROLS,
  type ActionRecognizerConfig,
  type RecognizerPresetId,
} from '../../vision/config';
import { Button } from '../Button';
import { cn } from '../../shared/cn';
import styles from './ThresholdPanel.module.css';

export interface ThresholdPanelProps {
  config: ActionRecognizerConfig;
  preset: RecognizerPresetId | 'custom';
  onSelectPreset: (id: RecognizerPresetId) => void;
  onChange: (key: keyof ActionRecognizerConfig, value: number) => void;
  onReset: () => void;
}

export function ThresholdPanel({
  config,
  preset,
  onSelectPreset,
  onChange,
  onReset,
}: ThresholdPanelProps) {
  const activePreset = RECOGNIZER_PRESETS.find((item) => item.id === preset) ?? null;

  return (
    <section className={styles.panel} aria-label="识别阈值配置" data-testid="vision-threshold-panel">
      <header className={styles.head}>
        <div>
          <span className="eyebrow">TUNING</span>
          <h2 className={styles.title}>识别阈值配置</h2>
          <p className={styles.note}>
            拖动滑杆即时作用于识别器（动作阈值 / 时间窗 / 平滑滤波 / 冷却），无需刷新页面。
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={onReset}
          data-testid="vision-reset-thresholds"
        >
          恢复标准参数
        </Button>
      </header>

      <div className={styles.presets} role="group" aria-label="阈值预设">
        {RECOGNIZER_PRESETS.map((item) => {
          const active = preset === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={cn(styles.preset, active && styles.presetActive)}
              aria-pressed={active}
              onClick={() => onSelectPreset(item.id)}
              data-testid={`vision-config-preset-${item.id}`}
              title={item.hint}
            >
              <span className={styles.presetLabel}>{item.label}</span>
              <span className={styles.presetEn}>{item.id.toUpperCase()}</span>
            </button>
          );
        })}
        <span
          className={cn(styles.customTag, preset === 'custom' && styles.customTagActive)}
          data-testid="vision-config-custom"
          data-active={preset === 'custom'}
        >
          {preset === 'custom' ? '自定义参数生效中' : '预设参数生效中'}
        </span>
      </div>
      <p className={styles.presetHint}>
        {activePreset ? activePreset.hint : '在预设基础上手动微调了阈值；可随时点“恢复标准参数”。'}
      </p>

      <div className={styles.controls}>
        {THRESHOLD_CONTROLS.map((control) => {
          const value = config[control.key];
          const inputId = `vision-threshold-${control.key}`;
          const fill = Math.max(
            0,
            Math.min(100, ((value - control.min) / (control.max - control.min)) * 100),
          );
          return (
            <div key={control.key} className={styles.control}>
              <div className={styles.controlHead}>
                <label htmlFor={inputId} className={styles.controlLabel}>
                  {control.label}
                </label>
                <output
                  htmlFor={inputId}
                  className={styles.controlValue}
                  data-testid={`vision-threshold-value-${control.key}`}
                >
                  {value.toFixed(control.digits)}
                  {control.unit ? <small>{control.unit}</small> : null}
                </output>
              </div>
              <input
                id={inputId}
                className={styles.slider}
                style={{ '--fill': `${fill}%` } as CSSProperties}
                type="range"
                min={control.min}
                max={control.max}
                step={control.step}
                value={value}
                onChange={(event) => onChange(control.key, Number(event.target.value))}
                data-testid={`vision-threshold-${control.key}`}
              />
              <p className={styles.controlHint}>{control.hint}</p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
