const transitTerms = new Map<string, [string, string]>([
  ['period', ['周期', 'Period']],
  ['epoch', ['中心时刻', 'Mid-transit']],
  ['depth', ['凌星深度', 'Transit depth']],
  ['radius-ratio', ['半径比', 'Radius ratio']],
  ['t14', ['时长', 'Durations']],
  ['r2', ['决定系数', 'Coefficient of determination']],
]);

/** Explain symbolic labels in the UI without changing the immutable result
 *  or the symbols used in exported records and method descriptions. */
export function displayMetricLabel(pluginId: string, key: string, label: string, zh: boolean): string {
  if (pluginId !== 'example.astro-transit') return label;
  if (key === 'detection-score' && label === 'BLS score' && zh) return 'BLS 评分';
  const term = transitTerms.get(key)?.[zh ? 0 : 1];
  return term ? `${term} ${label === 'T0' ? 'T₀' : label}` : label;
}
