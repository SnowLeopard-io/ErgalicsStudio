// ==========================================================================
// Example plugin: Solar Elevation & Day Length
//
// Textbook solar geometry for the geography classroom: declination via the
// Cooper approximation, noon elevation 90°−|φ−δ|, and day length from the
// sunrise hour angle arccos(−tanφ·tanδ). Two stacked panels plot the annual
// day-length and noon-elevation curves with a marker on the chosen date —
// polar day/night appears naturally as the flat 24 h / 0 h plateaus.
//
// Pure geometry, no ephemeris: it intentionally ignores atmospheric
// refraction and the equation of time (both ≲ a few minutes) so the
// classroom numbers match the formula sheet.
// ==========================================================================

import type { ContainerCapabilities, ParamDefinition, Plugin, PluginApi } from '@ergalics/plugin-sdk';
import {
  actionButton,
  actionFired,
} from '@ergalics/plugin-sdk/tools';
import { isZh } from '@ergalics/plugin-sdk/tools';
import { pushPanelsToFigure, panelTag, panelPlace, FIGURE_PANEL_WIDTH, FIGURE_PANEL_HEIGHT } from '@ergalics/plugin-sdk/bridges';
import type { FigurePanelSpec, Bilingual } from '@ergalics/plugin-sdk/bridges';
import { solarManifest } from './manifest';

export { solarManifest } from './manifest';

// Solar geometry & daily radiation live in kernel.ts (pure, validated).
export {
  OBLIQUITY_DEG, SOLAR_CONSTANT_MJ, solarDeclination, noonElevation, polarState,
  dayLengthHours, sunriseSunset, equationOfTimeMinutes, timezoneFromLongitude,
  solarToClockHours, monthDayToDoy, extraterrestrialRadiation, clearSkyRadiation,
  runSolarBenchmarks, type PolarState, type SolarBenchmark,
} from './kernel';
import {
  solarDeclination, noonElevation, polarState, dayLengthHours, sunriseSunset,
  equationOfTimeMinutes, timezoneFromLongitude, solarToClockHours, monthDayToDoy,
  extraterrestrialRadiation, clearSkyRadiation,
} from './kernel';

// ---- Figure Studio panels (exported for tests) ------------------------------

function annualCurvePoints(pick: (decl: number) => number): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let d = 1; d <= 365; d += 1) pts.push({ x: d, y: pick(solarDeclination(d)) });
  return pts;
}

/**
 * Figure sheet for one latitude: annual day length, annual noon elevation
 * and annual daily radiation (extraterrestrial R_a + clear-sky R_so lines).
 */
export function solarFigurePanels(lat: number): FigurePanelSpec[] {
  const panels: FigurePanelSpec[] = [];
  panels.push({
    ...panelPlace(panels.length),
    tag: panelTag(panels.length),
    spec: {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: `Annual day length — lat ${lat}°`,
      xLabel: 'day of year',
      yLabel: 'hours',
      ticks: 5,
      grid: true,
      series: [{ name: 'day length', kind: 'line', color: '#E6A23C', points: annualCurvePoints((d) => dayLengthHours(lat, d)) }],
    },
  });
  panels.push({
    ...panelPlace(panels.length),
    tag: panelTag(panels.length),
    spec: {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: `Annual noon solar elevation — lat ${lat}°`,
      xLabel: 'day of year',
      yLabel: '°',
      ticks: 5,
      grid: true,
      series: [{ name: 'noon elevation', kind: 'line', color: '#4DA3FF', points: annualCurvePoints((d) => Math.max(0, noonElevation(lat, d))) }],
    },
  });
  panels.push({
    ...panelPlace(panels.length),
    tag: panelTag(panels.length),
    spec: {
      width: FIGURE_PANEL_WIDTH,
      height: FIGURE_PANEL_HEIGHT,
      title: `Daily radiation — lat ${lat}°`,
      xLabel: 'day of year',
      yLabel: 'MJ·m⁻²·day⁻¹',
      ticks: 5,
      grid: true,
      legend: true,
      series: [
        { name: 'R_a extraterrestrial', kind: 'line', color: '#B07AA1', points: annualCurvePoints((d) => extraterrestrialRadiation(lat, solarDeclination(d), d)) },
        { name: 'R_so clear-sky', kind: 'line', color: '#5FD0A5', dash: [4, 2], points: annualCurvePoints((d) => clearSkyRadiation(extraterrestrialRadiation(lat, solarDeclination(d), d))) },
      ],
    },
  });
  return panels;
}

const MONTHS_ZH = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---- Plugin ----------------------------------------------------------------

interface State {
  lat: number;
  lon: number;
  month: number;
  day: number;
  place: string;
}

export class SolarPlugin implements Plugin {
  readonly manifest = solarManifest;
  private api!: PluginApi;
  private ctx: ContainerCapabilities | null = null;
  private state: State = { lat: 40, lon: 116.4, month: 6, day: 22, place: '' };

  async init(api: PluginApi) {
    this.api = api;
  }

  async destroy() {
    this.ctx = null;
  }

  async activate(context: { container: ContainerCapabilities }) {
    this.ctx = context.container;
  }

  async deactivate() {}

  render(container: ContainerCapabilities) {
    this.ctx = container;
    this.draw();
  }

  updateParams(params: Record<string, unknown>) {

    if (actionFired(params, 'sendToFigure')) {
      void this.sendToFigure();
      return;
    }
    let redraw = false;
    if (typeof params.lat === 'number') {
      this.state.lat = Math.max(-66.5, Math.min(66.5, params.lat));
      redraw = true;
    }
    if (typeof params.lon === 'number') {
      this.state.lon = Math.max(-180, Math.min(180, params.lon));
      redraw = true;
    }
    const m = Number(params.month);
    if (Number.isFinite(m) && m >= 1 && m <= 12) {
      this.state.month = Math.round(m);
      redraw = true;
    }
    if (typeof params.day === 'number') {
      this.state.day = Math.max(1, Math.min(31, Math.round(params.day)));
      redraw = true;
    }
    if (redraw) this.draw();
  }

  getParams(): ParamDefinition[] {
    return [
      {
        key: 'lat',
        label: 'Latitude (°N, −66.5…66.5)',
        labelI18n: { 'zh-CN': '纬度（°N，−66.5…66.5）', 'en-US': 'Latitude (°N, −66.5…66.5)' },
        type: 'range',
        min: -66.5,
        max: 66.5,
        step: 0.5,
        value: this.state.lat,
      },
      {
        key: 'lon',
        label: 'Longitude (°E)',
        labelI18n: { 'zh-CN': '经度（°E）', 'en-US': 'Longitude (°E)' },
        type: 'range',
        min: -180,
        max: 180,
        step: 0.1,
        value: this.state.lon,
      },
      {
        key: 'month',
        label: 'Month',
        labelI18n: { 'zh-CN': '月份', 'en-US': 'Month' },
        type: 'select',
        value: String(this.state.month),
        options: MONTHS_ZH.map((m, i) => ({
          value: String(i + 1),
          label: m,
          labelI18n: { 'zh-CN': m, 'en-US': MONTHS_EN[i]! },
        })),
      },
      {
        key: 'day',
        label: 'Day of month',
        labelI18n: { 'zh-CN': '日', 'en-US': 'Day of month' },
        type: 'range',
        min: 1,
        max: 31,
        step: 1,
        value: this.state.day,
      },
      actionButton('sendToFigure', 'Send to Figure Studio', '发送到 Figure Studio'),
    ];
  }

  /** Stream the annual-geometry sheet (day length / elevation / radiation). */
  private async sendToFigure(): Promise<void> {
    const caption: Bilingual = {
      zh: `纬度 ${this.state.lat}° 的年昼长、正午太阳高度与日辐射曲线。R_a = (24·60/π)·Gsc·dr·(ωs·sinφ·sinδ + cosφ·cosδ·sinωs)，R_so = (0.75 + 2·10⁻⁵·z)·R_a（FAO-56）。`,
      en: `Annual day length, noon solar elevation and daily radiation at lat ${this.state.lat}°. R_a = (24·60/π)·Gsc·dr·(ωs·sinφ·sinδ + cosφ·cosδ·sinωs), R_so = (0.75 + 2·10⁻⁵·z)·R_a (FAO-56).`,
    };
    await pushPanelsToFigure(
      this.api,
      { zh: '太阳几何与辐射', en: 'Solar geometry & radiation' },
      caption,
      solarFigurePanels(this.state.lat),
    );
  }

  getSupportedFormats() {
    return this.manifest.formats ?? [];
  }

  /** Accept a location preset `{"name": "...", "lat": 39.9, "lon": 116.4}`. */
  async loadData(file: File) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      this.api.notify('warning', isZh(this.api.locale) ? 'JSON 解析失败' : 'Invalid JSON');
      return;
    }
    const obj = parsed as Record<string, unknown> | null;
    const lat = Number(obj?.lat);
    if (!obj || !Number.isFinite(lat)) {
      this.api.notify(
        'warning',
        isZh(this.api.locale) ? '需要 {"name": …, "lat": …} 位置预设' : 'Expected a {"name": …, "lat": …} preset',
      );
      return;
    }
    this.state.lat = Math.max(-66.5, Math.min(66.5, lat));
    const lon = Number(obj.lon);
    if (Number.isFinite(lon)) this.state.lon = Math.max(-180, Math.min(180, lon));
    if (typeof obj.name === 'string') this.state.place = obj.name;
    this.draw();
  }

  // ---- drawing -------------------------------------------------------------

  private draw() {
    const canvas = this.ctx?.canvas2d;
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 640;
    canvas.height = canvas.clientHeight || 420;
    const g = canvas.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(canvas).backgroundColor || '#0a0e13';
    g.fillRect(0, 0, canvas.width, canvas.height);

    const zh = isZh(this.api.locale);
    const { lat, lon, month, day } = this.state;
    const doy = monthDayToDoy(month, day);
    const decl = solarDeclination(doy);
    const elev = noonElevation(lat, decl);
    const len = dayLengthHours(lat, decl);
    const ss = sunriseSunset(lat, decl);

    g.textAlign = 'left';
    g.font = "12px 'Microsoft YaHei', Consolas, monospace";
    const title = this.state.place
      ? zh
        ? `${this.state.place}（${fmt(lat)}°N, ${fmt(lon)}°E）`
        : `${this.state.place} (${fmt(lat)}°N, ${fmt(lon)}°E)`
      : zh
        ? `纬度 ${fmt(lat)}°N，经度 ${fmt(lon)}°E`
        : `Latitude ${fmt(lat)}°N, Longitude ${fmt(lon)}°E`;
    g.fillStyle = 'rgba(230, 238, 248, 0.95)';
    g.fillText(title, 14, 20);

    g.fillStyle = 'rgba(170, 182, 200, 0.95)';
    const dateStr = zh ? `${month}月${day}日` : `${MONTHS_EN[month - 1]} ${day}`;
    const ra = extraterrestrialRadiation(lat, decl, doy);
    const rso = clearSkyRadiation(ra);
    const info =
      zh
        ? `太阳赤纬 δ = ${fmt(decl)}°\u3000正午太阳高度 H = ${fmt(elev)}°\u3000昼长 = ${fmt(len)} h`
        : `Declination δ = ${fmt(decl)}°\u3000Noon elevation H = ${fmt(elev)}°\u3000Day length = ${fmt(len)} h`;
    g.fillText(info, 14, 40);
    // Sun times on their own line: local apparent solar time plus zone clock
    // time (longitude + equation-of-time correction). In polar day/night
    // there is no sunrise/sunset — show the polar badge in this slot instead.
    const polar = polarState(lat, decl);
    if (ss) {
      const tz = timezoneFromLongitude(lon);
      const sign = tz >= 0 ? '+' : '';
      const clock = zh ? '钟表时' : 'clock';
      g.fillText(
        zh
          ? `日出 ${fmtH(ss[0])} / 日落 ${fmtH(ss[1])}（地方时）｜${clock} ${fmtH(solarToClockHours(ss[0], lon, doy))} / ${fmtH(solarToClockHours(ss[1], lon, doy))}（UTC${sign}${tz}）`
          : `Sunrise ${fmtH(ss[0])} / Sunset ${fmtH(ss[1])} (solar time) | ${clock} ${fmtH(solarToClockHours(ss[0], lon, doy))} / ${fmtH(solarToClockHours(ss[1], lon, doy))} (UTC${sign}${tz})`,
        14,
        58,
      );
    } else {
      g.fillStyle = polar === 'polar-day' ? 'rgba(255, 200, 90, 0.95)' : 'rgba(120, 180, 255, 0.95)';
      g.fillText(
        polar === 'polar-day' ? `☀ ${dateStr}：${zh ? '极昼' : 'Polar day'}` : `☾ ${dateStr}：${zh ? '极夜' : 'Polar night'}`,
        14,
        58,
      );
    }
    g.fillStyle = 'rgba(190, 200, 216, 0.95)';
    g.fillText(
      zh
        ? `日辐射（FAO-56）：R_a = ${ra.toFixed(1)} MJ·m⁻²\u3000R_so（晴空） = ${rso.toFixed(1)} MJ·m⁻²`
        : `Daily radiation (FAO-56): R_a = ${ra.toFixed(1)} MJ·m⁻²\u3000R_so (clear-sky) = ${rso.toFixed(1)} MJ·m⁻²`,
      14,
      76,
    );

    if (canvas.height < 180) return;
    this.drawAnnualCurve(g, canvas, true, doy);
    this.drawAnnualCurve(g, canvas, false, doy);
  }

  /** One stacked annual curve panel: `upper` = day length, else noon elevation. */
  private drawAnnualCurve(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement, upper: boolean, doy: number) {
    const zh = isZh(this.api.locale);
    const padL = 46;
    const padR = 14;
    // Two stacked bands below the header zone: day length on top (hours,
    // 0-24), noon elevation below (degrees, 0-90). Both share the same
    // 90 px header reserve — the lower band must NOT span the full canvas
    // or it overprints the upper band's curve and axis ticks.
    const bandTop = 90;
    const halfH = (canvas.height - bandTop) / 2;
    const gapTop = upper ? bandTop : bandTop + halfH;
    const x0 = padL;
    const x1 = canvas.width - padR;
    const y0 = gapTop + 14;
    const y1 = gapTop + halfH - 26;
    if (y1 - y0 < 30) return;

    // Horizontal frame + y ticks.
    const yMax = upper ? 24 : 90;
    g.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    g.fillStyle = 'rgba(150, 165, 185, 0.9)';
    g.lineWidth = 1;
    const yTicks = upper ? 6 : 3;
    for (let i = 0; i <= yTicks; i += 1) {
      const v = (yMax / yTicks) * i;
      const sy = y1 - ((y1 - y0) * v) / yMax;
      g.beginPath();
      g.moveTo(x0, sy);
      g.lineTo(x1, sy);
      g.stroke();
      g.textAlign = 'right';
      g.fillText(String(Math.round(v)), x0 - 6, sy + 4);
    }
    // Month ticks.
    g.textAlign = 'center';
    for (let m = 0; m < 12; m += 1) {
      const d = monthDayToDoy(m + 1, 1);
      const sx = x0 + ((x1 - x0) * (d - 1)) / 364;
      g.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      g.beginPath();
      g.moveTo(sx, y0);
      g.lineTo(sx, y1);
      g.stroke();
      g.fillStyle = 'rgba(150, 165, 185, 0.75)';
      g.fillText(zh ? `${m + 1}` : MONTHS_EN[m]!, sx, y1 + 14);
    }

    // Curve.
    g.strokeStyle = upper ? 'rgba(255, 200, 90, 0.95)' : 'rgba(120, 200, 255, 0.95)';
    g.lineWidth = 2;
    g.beginPath();
    for (let d = 1; d <= 365; d += 1) {
      const decl = solarDeclination(d);
      const v = upper ? dayLengthHours(this.state.lat, decl) : Math.max(0, noonElevation(this.state.lat, decl));
      const sx = x0 + ((x1 - x0) * (d - 1)) / 364;
      const sy = y1 - ((y1 - y0) * v) / yMax;
      if (d === 1) g.moveTo(sx, sy);
      else g.lineTo(sx, sy);
    }
    g.stroke();

    // Date marker.
    const mx = x0 + ((x1 - x0) * (doy - 1)) / 364;
    const decl = solarDeclination(doy);
    const mv = upper ? dayLengthHours(this.state.lat, decl) : Math.max(0, noonElevation(this.state.lat, decl));
    const my = y1 - ((y1 - y0) * mv) / yMax;
    g.strokeStyle = 'rgba(255, 120, 120, 0.6)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(mx, y0);
    g.lineTo(mx, y1);
    g.stroke();
    g.fillStyle = 'rgba(255, 120, 120, 0.95)';
    g.beginPath();
    g.arc(mx, my, 4, 0, Math.PI * 2);
    g.fill();

    g.textAlign = 'left';
    g.fillStyle = upper ? 'rgba(255, 200, 90, 0.95)' : 'rgba(120, 200, 255, 0.95)';
    g.fillText(
      upper
        ? zh
          ? `全年昼长（小时）— 纬度 ${fmt(this.state.lat)}°`
          : `Annual day length (hours) — lat ${fmt(this.state.lat)}°`
        : zh
          ? `全年正午太阳高度（°）`
          : `Annual noon solar elevation (°)`,
      x0 + 4,
      y0 - 2,
    );
    void canvas;
  }

}

function fmt(v: number): string {
  return String(parseFloat(v.toFixed(2)));
}

/** Hours (decimal) → `HH:MM`. */
function fmtH(h: number): string {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
}

export default function createSolarPlugin(): Plugin {
  return new SolarPlugin();
}
