import { fmtMetric } from '@ergalics/plugin-sdk/bridges';
import {
  binFolded, ingressDuration, phaseFold, trapezoidFlux,
  type PeriodDetection, type TransitFitResult, type TransitPoint,
} from './kernel';

interface PlotState {
  data: TransitPoint[] | null;
  detection: PeriodDetection | null;
  fit: TransitFitResult | null;
  showFolded: boolean;
  synthetic: boolean;
  zh: boolean;
}

export const TRANSIT_R2_WARNING = 0.8;

// Resolve the host palette at draw time. CSS variables reflect a theme change
// immediately, even when the surface itself is still transitioning.
function palette(canvas: HTMLCanvasElement) {
  const style = getComputedStyle(canvas);
  const light = canvas.ownerDocument?.documentElement.dataset.theme === 'light';
  const token = (key: string, fallback: string) => style.getPropertyValue?.(key).trim() || fallback;
  return {
    paper: token('--color-canvas', light ? '#ffffff' : '#0e1519'),
    ink: token('--color-text-primary', light ? '#162832' : '#e6eeef'),
    muted: token('--color-text-secondary', light ? '#455e69' : '#b3c2ca'),
    line: token('--color-border', light ? '#d8e2e6' : '#2b383e'),
    point: light ? '#1972b3' : '#6cbcf5',
    model: light ? '#ca480e' : '#ff945d',
    bin: token('--color-warning', light ? '#ab6305' : '#ffd879'),
    font: token('--font-sans', 'system-ui, sans-serif'),
  };
}

function domain(data: TransitPoint[]) {
  let start = Infinity, end = -Infinity, low = Infinity, high = -Infinity;
  for (const { t, f } of data) {
    start = Math.min(start, t);
    end = Math.max(end, t);
    low = Math.min(low, f);
    high = Math.max(high, f);
  }
  const pad = (high - low) * 0.08 || 0.01;
  return { start, end: end > start ? end : start + 1, low: low - pad, high: high + pad };
}

/** Both panels use identical flux coordinates and a readable major tick interval. */
function fluxTicks(low: number, high: number, height: number) {
  const ideal = (high - low) / Math.max(2, Math.min(6, Math.floor(height / 36)));
  const base = 10 ** Math.floor(Math.log10(ideal));
  const step = ([1, 2, 5, 10].find((n) => n * base >= ideal) ?? 10) * base;
  const first = Math.ceil(low / step);
  const digits = Math.max(0, -Math.floor(Math.log10(step)));
  const ticks: Array<{ value: number; label: string }> = [];
  for (let i = 0; i < 10; i++) {
    const value = (first + i) * step;
    if (value > high) break;
    ticks.push({ value, label: digits > 7 ? value.toExponential(6) : value.toFixed(digits) });
  }
  return ticks;
}

export function drawTransitChart(canvas: HTMLCanvasElement, state: PlotState) {
  const { data, detection, fit, showFolded, synthetic, zh } = state;
  canvas.width = canvas.clientWidth || 760;
  canvas.height = canvas.clientHeight || 420;
  const g = canvas.getContext('2d');
  if (!g) return;
  const c = palette(canvas);
  const w = canvas.width, h = canvas.height;
  const small = w < 560 || h < 470;
  const margin = small ? 12 : 24;
  const font = (size: number, weight = 400) => `${weight} ${size}px ${c.font}`;
  const normal = font(small ? 11 : 12);
  const compact = h < 330 || (w < 460 && h < 390);
  const title = font(compact ? 12 : small ? 13 : 16, 600);
  const widthOf = (str: string) => g.measureText(str).width;
  g.fillStyle = c.paper;
  g.fillRect(0, 0, w, h);
  g.textBaseline = 'middle';

  if (!data || data.length < 2) {
    g.textAlign = 'center';
    g.fillStyle = c.ink;
    g.font = title;
    g.fillText(zh ? '凌星光变曲线' : 'Transit light curve', w / 2, h / 2 - 34);
    g.fillStyle = c.muted;
    g.font = font(13);
    g.fillText(zh ? '请导入至少 20 行光变数据，时间单位为天。' : 'Import at least 20 light-curve samples, with time in days.', w / 2, h / 2, w - 24);
    g.fillText(zh ? '也可以在参数栏选择「演示 · 合成光变」。' : 'Or choose “Demo · synthetic curve” in Parameters.', w / 2, h / 2 + 24, w - 24);
    return;
  }

  const rule = (x: number, y: number, x2: number, y2: number, color = c.line) => {
    g.beginPath();
    g.strokeStyle = color;
    g.moveTo(x, y);
    g.lineTo(x2, y2);
    g.stroke();
  };
  const point = (x: number, y: number, diamond = false) => {
    g.beginPath();
    if (diamond) {
      g.moveTo(x, y - 4);
      g.lineTo(x + 4, y);
      g.lineTo(x, y + 4);
      g.lineTo(x - 4, y);
      g.closePath();
      g.strokeStyle = c.paper;
      g.stroke();
    } else {
      g.arc(x, y, 2, 0, Math.PI * 2);
    }
    g.fillStyle = diamond ? c.bin : c.point;
    g.fill();
  };
  const period = fit?.params.P ?? detection?.period;
  const epoch = fit?.params.T0 ?? detection?.epoch;
  const folded = showFolded && period && epoch !== undefined ? phaseFold(data, period, epoch) : null;
  const { start, end, low, high } = domain(data);
  const warn = !!fit && !(fit.r2 >= TRANSIT_R2_WARNING);
  const diagnostics = fit ? [
    zh ? '拟合诊断' : 'Fit diagnostics',
    `${warn ? '⚠ ' : ''}R² = ${fmtMetric(fit.r2)}`,
    `RMSE = ${fmtMetric(fit.rmse)}`,
    `χ²/dof = ${fmtMetric(fit.chi2 / Math.max(1, fit.dof))}`,
    `T14 = ${fmtMetric(fit.params.T14)} d`,
    `T23 = ${fmtMetric(fit.params.T23)} d`,
    `τ = ${fmtMetric(ingressDuration(fit.params))} d`,
    // A standalone canvas export should carry the fit and its uncertainties,
    // even when the phase fold and the workbench result strip are hidden.
    `P = ${fmtMetric(fit.params.P)} ± ${fmtMetric(fit.sigma.P)} d`,
    `T0 = ${fmtMetric(fit.params.T0)} ± ${fmtMetric(fit.sigma.T0)} d`,
    `δ = ${fmtMetric(fit.params.delta)} ± ${fmtMetric(fit.sigma.delta)}`,
    `Rp/Rs = ${fmtMetric(Math.sqrt(Math.max(0, fit.params.delta)))}`,
  ] : detection ? [
    zh ? '箱型检测' : 'Box detection',
    `P = ${fmtMetric(detection.period)} d`,
    `δ = ${fmtMetric(detection.depth)}`,
    `BLS = ${fmtMetric(detection.score)}σ`,
  ] : [zh ? '选择「检测周期并拟合」开始分析' : 'Choose “Detect & Fit” to analyse the curve'];
  // Keep the aperture clear of diagnostic lines, including when a long
  // exponent, translated label or narrow split pane needs another row.
  let cursor = margin, row = 0;
  const footer = diagnostics.map((text, i) => {
    g.font = i ? normal : font(12, 600);
    const width = widthOf(text);
    if (cursor > margin && cursor + width > w - margin) {
      row++;
      cursor = margin;
    }
    const item = { text, x: cursor, row, font: g.font };
    cursor += width + (small ? 12 : 18);
    return item;
  });
  const lineHeight = compact ? 14 : small ? 16 : 20;
  const footHeight = (row + 1) * lineHeight + (compact ? 6 : small ? 10 : 22);
  const panelHeight = (h - footHeight) / (folded ? 2 : 1);
  const tight = panelHeight < 220;
  const headerHeight = compact ? 19 : tight ? 30 : 48;
  const wrapLegend = w < (zh ? 505 : 590);
  const graphTop = headerHeight + (wrapLegend ? 18 : 0);
  const graphHeight = panelHeight - graphTop - (compact ? 19 : tight ? 36 : 51);
  if (graphHeight < 22 || w < 230) {
    g.textAlign = 'center';
    g.fillStyle = c.muted;
    g.font = normal;
    g.fillText(zh ? '收起侧栏或进入沉浸全屏' : 'Collapse panels or enter fullscreen', w / 2, h / 2, Math.max(1, w - margin * 2));
    return;
  }
  g.font = normal;
  const ticks = fluxTicks(low, high, graphHeight);
  const left = margin + 30 + Math.max(24, ...ticks.map((t) => widthOf(t.label)));
  const right = w - margin - (small ? 12 : 20);
  const tickCount = right - left > 530 ? 8 : right - left > 290 ? 4 : 2;
  const step = (end - start) / tickCount;
  const timeDigits = Math.max(1, Math.min(10, Math.ceil(-Math.log10(step)) + 1));
  const timeLabels = Array.from({ length: tickCount + 1 }, (_, i) =>
    Number((start + i * step).toFixed(timeDigits)).toString());

  const panel = (top: number, phase: boolean) => {
    const y0 = top + graphTop, y1 = y0 + graphHeight;
    const x = (value: number) => left + (right - left) * (phase ? value + 0.5 : (value - start) / (end - start));
    const y = (value: number) => y1 - graphHeight * (value - low) / (high - low);
    const xAxis = phase ? (zh ? '轨道相位' : 'Orbital phase') : (zh ? '时间 (d)' : 'Time (d)');
    const panelName = phase ? (zh ? '相位折叠' : 'Phase fold') : (zh ? '凌星光变曲线' : 'Transit light curve');
    const heading = compact ? `${panelName}   ${xAxis}` : panelName;
    const detail = phase ? `P = ${fmtMetric(period!)} d` : `${data.length}${zh ? ' 个采样点' : ' samples'}`;
    const headerY = top + headerHeight / 2;
    g.textAlign = 'left';
    g.fillStyle = c.ink;
    g.font = title;
    g.fillText(heading, margin, headerY);
    const afterTitle = margin + widthOf(heading) + 12;
    g.font = normal;
    const legendY = headerY + (wrapLegend ? 19 : 0);
    let legendX = w - margin;
    const legend = (name: string, mark: 'dot' | 'model' | 'bin' | 'epoch') => {
      const size = mark === 'model' ? 20 : 9;
      const tx = legendX - widthOf(name);
      const cx = tx - 6 - size / 2;
      g.fillStyle = c.ink;
      g.fillText(name, tx, legendY);
      if (mark === 'model' || mark === 'epoch') {
        g.lineWidth = 2;
        rule(cx - size / 2, legendY, cx + size / 2, legendY, mark === 'model' ? c.model : c.bin);
        g.lineWidth = 1;
      } else point(cx, legendY, mark === 'bin');
      legendX = cx - size / 2 - (small ? 10 : 18);
    };
    if (phase) legend(zh ? '分箱均值' : 'Bin means', 'bin');
    if (fit) legend(zh ? '梯形模型' : 'Trapezoid', 'model');
    else if (detection && !phase) legend(zh ? '检测时刻' : 'Epochs', 'epoch');
    legend(synthetic ? (zh ? '合成采样点' : 'Synthetic') : (zh ? '采样点' : 'Samples'), 'dot');
    if (afterTitle + widthOf(detail) < (wrapLegend ? w - margin : legendX)) {
      g.fillStyle = c.muted;
      g.fillText(detail, afterTitle, headerY);
    }

    g.fillStyle = c.muted;
    for (const tick of ticks) {
      const sy = y(tick.value);
      g.globalAlpha = 0.65;
      rule(left, sy, right, sy);
      g.globalAlpha = 1;
      g.textAlign = 'right';
      g.fillText(tick.label, left - 8, sy);
    }
    g.textAlign = 'center';
    const labelSpace = (right - left) / tickCount;
    for (let i = 0; i <= tickCount; i++) {
      const sx = left + (right - left) * i / tickCount;
      const label = phase ? String(i / tickCount - 0.5).replace('-', '−') : timeLabels[i]!;
      g.globalAlpha = 0.65;
      rule(sx, y0, sx, y1);
      g.globalAlpha = 1;
      if (i % 2 === 0 || widthOf(label) + 8 < labelSpace) {
        g.fillText(label, sx, y1 + (tight ? 11 : 15), Math.min(labelSpace, (w - right) * 2 - 2));
      }
    }
    rule(left, y1, right, y1);
    rule(left, y0, left, y1);
    g.fillStyle = c.ink;
    if (!compact) g.fillText(xAxis, (left + right) / 2, top + panelHeight - (tight ? 10 : 14));
    g.save();
    g.translate(margin + 6, (y0 + y1) / 2);
    g.rotate(-Math.PI / 2);
    g.fillText(synthetic && !compact ? (zh ? '归一化流量' : 'Normalised flux') : (zh ? '流量' : 'Flux'), 0, 0, graphHeight);
    g.restore();

    g.save();
    g.beginPath();
    g.rect(left - 2, y0, right - left + 4, graphHeight);
    g.clip();
    g.globalAlpha = 0.84;
    if (phase && folded) {
      for (const d of folded) point(x(d.phase), y(d.f));
    } else {
      for (const d of data) point(x(d.t), y(d.f));
    }
    g.globalAlpha = 1;
    if (fit) {
      const samples = phase ? 300 : 900;
      g.strokeStyle = c.model;
      g.lineWidth = 1.8;
      g.beginPath();
      for (let i = 0; i <= samples; i++) {
        const value = phase ? i / samples - 0.5 : start + (end - start) * i / samples;
        const sy = y(trapezoidFlux(phase ? fit.params.T0 + value * fit.params.P : value, fit.params));
        if (i === 0) g.moveTo(x(value), sy);
        else g.lineTo(x(value), sy);
      }
      g.stroke();
      g.lineWidth = 1;
    } else if (detection && !phase) {
      const { epoch: t0, period: p } = detection;
      for (let k = Math.ceil((start - t0) / p); t0 + k * p <= end; k++) {
        const sx = x(t0 + k * p);
        rule(sx, y0, sx, y1, c.bin);
      }
    }
    if (phase && folded) {
      for (const bin of binFolded(folded, 30)) {
        if (bin.n > 0) point(x(bin.phase), y(bin.mean), true);
      }
    }
    g.restore();
    rule(margin, top + panelHeight, w - margin, top + panelHeight);
  };
  panel(0, false);
  if (folded) panel(panelHeight, true);
  g.textAlign = 'left';
  for (const item of footer) {
    g.font = item.font;
    g.fillStyle = item === footer[1] && warn ? c.bin : c.ink;
    g.fillText(item.text, item.x, h - footHeight / 2 + (item.row - row / 2) * lineHeight);
  }
}
