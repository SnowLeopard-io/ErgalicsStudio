// ==========================================================================
// Ergalics Studio — World Clock (utility toolkit)
//
// Renders the current instant across timezones using the platform's
// Intl database (ICU): no network calls, no deps. One selected zone gets
// the big readout with its UTC offset; the rest stay one click away.
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useEffect, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import { ToolShell } from '@/components/ToolShell';
import { PageHead } from '@/pages/research/ResearchPageHead';

interface Zone {
  tz: string;
  zh: string;
  en: string;
}

const ZONES: Zone[] = [
  { tz: 'UTC', zh: '协调世界时', en: 'UTC' },
  { tz: 'Asia/Shanghai', zh: '北京', en: 'Beijing' },
  { tz: 'Asia/Hong_Kong', zh: '香港', en: 'Hong Kong' },
  { tz: 'Asia/Taipei', zh: '台北', en: 'Taipei' },
  { tz: 'Asia/Singapore', zh: '新加坡', en: 'Singapore' },
  { tz: 'Asia/Tokyo', zh: '东京', en: 'Tokyo' },
  { tz: 'Asia/Seoul', zh: '首尔', en: 'Seoul' },
  { tz: 'Asia/Kolkata', zh: '孟买', en: 'Mumbai' },
  { tz: 'Asia/Dubai', zh: '迪拜', en: 'Dubai' },
  { tz: 'Europe/Moscow', zh: '莫斯科', en: 'Moscow' },
  { tz: 'Europe/Berlin', zh: '柏林', en: 'Berlin' },
  { tz: 'Europe/Paris', zh: '巴黎', en: 'Paris' },
  { tz: 'Europe/London', zh: '伦敦', en: 'London' },
  { tz: 'America/New_York', zh: '纽约', en: 'New York' },
  { tz: 'America/Chicago', zh: '芝加哥', en: 'Chicago' },
  { tz: 'America/Denver', zh: '丹佛', en: 'Denver' },
  { tz: 'America/Los_Angeles', zh: '洛杉矶', en: 'Los Angeles' },
  { tz: 'America/Sao_Paulo', zh: '圣保罗', en: 'São Paulo' },
  { tz: 'Australia/Sydney', zh: '悉尼', en: 'Sydney' },
  { tz: 'Pacific/Auckland', zh: '奥克兰', en: 'Auckland' },
];

/** Hour-min-sec in an explicit timezone. */
function timeIn(tz: string, at: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(at);
}

/** Localised date (weekday + day + month + year) in a timezone. */
function dateIn(tz: string, at: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: tz, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long',
  }).format(at);
}

/** Numeric UTC offset like +08:00 for a zone at the given instant. */
function offsetIn(tz: string, at: Date): string {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' });
  const part = fmt.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  return part.replace('GMT', 'UTC') || 'UTC+0';
}

/** Parse an Intl `longOffset` timeZoneName into minutes.
 *  "GMT" (zero offset — Intl omits the suffix) → 0; "GMT+08:00" → 480;
 *  "GMT-05:30" → −330; anything else → null. Exported for regression tests. */
export function parseGmtOffset(name: string): number | null {
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!m) return name === 'GMT' ? 0 : null;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

/** Offset of a zone relative to the viewer's local zone, in minutes. */
function offsetDiffMinutes(tz: string, at: Date): number {
  const localMinutes = -at.getTimezoneOffset();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' });
  const name = fmt.formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+00:00';
  const off = parseGmtOffset(name);
  return off === null ? 0 : off - localMinutes;
}

export default function WorldClockPage() {
  const t = useT();
  const { locale } = useLocale();
  const [now, setNow] = useState(() => new Date());
  const [active, setActive] = useState('Asia/Shanghai');

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const zone = ZONES.find((z) => z.tz === active) ?? ZONES[1]!;
  const diff = offsetDiffMinutes(zone.tz, now);
  const diffLabel = diff === 0
    ? t('wc.same_as_local')
    : t('wc.diff_local', { sign: diff > 0 ? '+' : '−', h: Math.floor(Math.abs(diff) / 60), m: Math.abs(diff) % 60 });
  const zoneName = locale === 'zh-CN' ? zone.zh : zone.en;
  const localTime = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(now);

  return (
    <ToolShell toolId="world-clock">
      <div className="util-page">
        <PageHead toolId="world-clock" />
        <div className="util-card wc-main">
          <div className="wc-head">
            <span className="util-card-title">{zoneName}</span>
            <span className="util-note util-mono">{offsetIn(zone.tz, now)} · {diffLabel}</span>
          </div>
          <div className="util-readout wc-time">{timeIn(zone.tz, now)}</div>
          <div className="wc-date">{dateIn(zone.tz, now, locale)}</div>
          <div className="util-note">{t('wc.local')} — <span className="util-mono">{localTime}</span></div>
          <div className="util-row" role="radiogroup" aria-label={t('wc.zones')}>
            {ZONES.map((z) => (
              <Button unstyled
                key={z.tz}
                role="radio"
                aria-checked={active === z.tz}
                className={`util-chip${active === z.tz ? ' util-chip-on' : ''}`}
                onClick={() => setActive(z.tz)}
              >
                {locale === 'zh-CN' ? z.zh : z.en}
              </Button>
            ))}
          </div>
        </div>

        <div className="util-card">
          <h2 className="util-card-title">{t('wc.all_zones')}</h2>
          <div className="util-table-wrap">
            <table className="util-table">
              <tbody>
                {ZONES.map((z) => {
                  const d = offsetDiffMinutes(z.tz, now);
                  return (
                    <tr
                      key={z.tz}
                      className="calc-history-row"
                      onClick={() => setActive(z.tz)}
                    >
                      <td>{locale === 'zh-CN' ? z.zh : z.en}</td>
                      <td className="util-mono">{z.tz}</td>
                      <td className="util-mono wc-row-time">{timeIn(z.tz, now)}</td>
                      <td className="util-mono wc-row-diff">
                        {d === 0 ? '—' : `${d > 0 ? '+' : '−'}${Math.floor(Math.abs(d) / 60)}h${Math.abs(d) % 60 ? ` ${Math.abs(d) % 60}m` : ''}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </ToolShell>
  );
}
