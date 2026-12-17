/** 倒计时格式化为 M:SS（向上取整，开赛瞬间显示 1:00） */
export function formatCountdown(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = clamped <= 0 ? 0 : Math.ceil(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** 战绩列表使用的短日期时间：MM/DD HH:mm */
export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => value.toString().padStart(2, '0');
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatNumber(value: number, digits = 1): string {
  if (Number.isInteger(value)) return value.toString();
  return value.toFixed(digits).replace(/\.0+$/, '');
}

export function formatMultiplier(multiplier: number): string {
  return `×${formatNumber(multiplier, 2)}`;
}

export function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatScore(score: number): string {
  return Math.round(score).toLocaleString('en-US');
}
