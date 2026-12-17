import { cn } from '../shared/cn';
import styles from './SegmentedControl.module.css';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
  testIdPrefix?: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
  testIdPrefix,
}: SegmentedControlProps<T>) {
  return (
    <div className={cn(styles.group, className)} role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-testid={testIdPrefix ? `${testIdPrefix}-${option.value}` : undefined}
            className={cn(styles.option, active && styles.active)}
            onClick={() => onChange(option.value)}
          >
            <span className={styles.optLabel}>{option.label}</span>
            {option.hint ? <span className={styles.optHint}>{option.hint}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
