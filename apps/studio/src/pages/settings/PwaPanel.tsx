// ==========================================================================
// FR-20 — PWA panel for the Settings page.
//
// Contract for the host page (SettingsPage mounts this as <PwaPanel />):
//   props.classPrefix?: string  — extra class on the root <section>
//   Everything else is self-contained; all copy goes through `pwa.*` i18n
//   keys (src/i18n/dicts/pwa.ts).
// ==========================================================================

import { Button } from '@ergalics/ui';
import { useEffect, useState } from 'react';
import { td, useT } from '@/i18n';
import {
  NETWORK_RESOURCES,
  getInstallPrompt,
  isOnline,
  isStandalone,
  requestInstall,
  subscribeInstallable,
  subscribeOnline,
  swSupported,
} from '@/core/pwa';

interface PwaPanelProps {
  classPrefix?: string;
}

// GitHub Releases hosts the platform builds produced by CI. The asset file
// names carry the tag (e.g. `...-2.4.0...`), so at runtime we try the releases
// API to resolve the latest tag, and fall back to the last published direct
// links when offline or API-limited. The fallback intentionally stays at the
// last released version until matching 2.5.0 assets exist. No auth needed for
// public releases.
const RELEASES_API = 'https://api.github.com/repos/SnowLeopard-io/ErgalicsStudio/releases/latest';
const RELEASES_PAGE = 'https://github.com/SnowLeopard-io/ErgalicsStudio/releases';
const FALLBACK_TAG = 'v2.4.0';
const RELEASE_DOWNLOAD = `https://github.com/SnowLeopard-io/ErgalicsStudio/releases/download/${FALLBACK_TAG}`;

type BuildKind = 'web' | 'windows' | 'appimage' | 'deb' | 'android';

interface BuildCard {
  kind: BuildKind;
  labelKey: string;
  hintKey: string;
  icon: string;
  /** Filename pattern (lowercased) used to match an asset from the API. */
  match: (name: string) => boolean;
  /** Last known asset filename for the fallback tag. */
  fallbackFile: string;
  /** Human-readable size for the fallback tag. */
  fallbackSize: string;
}

const BUILD_CARDS: BuildCard[] = [
  {
    kind: 'web',
    labelKey: 'pwa.dl.web',
    hintKey: 'pwa.dl.web_hint',
    icon: '{ }',
    match: (n) => n.endsWith('.zip') && n.startsWith('ergalics-studio-'),
    fallbackFile: `ergalics-studio-${FALLBACK_TAG}.zip`,
    fallbackSize: '156 MB',
  },
  {
    kind: 'windows',
    labelKey: 'pwa.dl.windows',
    hintKey: 'pwa.dl.windows_hint',
    icon: '⊞',
    match: (n) => n.endsWith('.exe'),
    fallbackFile: 'Ergalics.Studio.Desktop-2.4.0-Setup.exe',
    fallbackSize: '259 MB',
  },
  {
    kind: 'appimage',
    labelKey: 'pwa.dl.appimage',
    hintKey: 'pwa.dl.appimage_hint',
    icon: '◈',
    match: (n) => n.endsWith('.appimage'),
    fallbackFile: 'Ergalics.Studio.Desktop-2.4.0-x86_64.AppImage',
    fallbackSize: '277 MB',
  },
  {
    kind: 'deb',
    labelKey: 'pwa.dl.deb',
    hintKey: 'pwa.dl.deb_hint',
    icon: '▣',
    match: (n) => n.endsWith('.deb'),
    fallbackFile: 'Ergalics.Studio.Desktop-2.4.0-amd64.deb',
    fallbackSize: '243 MB',
  },
  {
    kind: 'android',
    labelKey: 'pwa.dl.android',
    hintKey: 'pwa.dl.android_hint',
    icon: '▤',
    match: (n) => n.endsWith('.apk'),
    fallbackFile: 'Ergalics-Studio-2.4.0-debug.apk',
    fallbackSize: '172 MB',
  },
];

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface ResolvedBuild {
  url: string;
  tag: string;
  size: string;
  live: boolean;
}

function formatAssetSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Resolve the newest release assets once; fall back per-card on any failure. */
async function resolveBuilds(): Promise<Record<BuildKind, ResolvedBuild>> {
  const fallback = (card: BuildCard): ResolvedBuild => ({
    url: `${RELEASE_DOWNLOAD}/${encodeURIComponent(card.fallbackFile)}`,
    tag: FALLBACK_TAG,
    size: card.fallbackSize,
    live: false,
  });
  const result = Object.fromEntries(
    BUILD_CARDS.map((card) => [card.kind, fallback(card)]),
  ) as Record<BuildKind, ResolvedBuild>;

  try {
    const response = await fetch(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!response.ok) return result;
    const data: { tag_name?: string; assets?: ReleaseAsset[] } = await response.json();
    const tag = data.tag_name ?? FALLBACK_TAG;
    const assets = data.assets ?? [];
    for (const card of BUILD_CARDS) {
      const hit = assets.find((a) => card.match(a.name.toLowerCase()));
      if (hit) {
        result[card.kind] = {
          url: hit.browser_download_url,
          tag,
          size: formatAssetSize(hit.size),
          live: true,
        };
      }
    }
  } catch {
    // Stay on the fallback links — they are stable public URLs.
  }
  return result;
}

/** Build the honest offline starter document (markdown + zero-config scripts). */
function offlineStarterText(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin + (window.location.pathname ?? '/') : '';
  return [
    '# Ergalics Studio — Offline Edition Starter',
    '',
    'This file is downloaded from the app (Settings → Offline & Install).',
    'It documents how to run the workstation fully offline.',
    '',
    '## 1. Get the offline build',
    '',
    `- The live app is served from: ${origin || 'https://…/app/'}`,
    '- Option A (recommended): install this page as an app (browser address-bar',
    '  install button, or the Install button in Settings). The service worker',
    '  caches the shell + core chunks, so relaunching works offline.',
    '- Option B: clone the repository and run `npm ci && npm run build:web`;',
    '  the `dist/` folder is the complete single-folder offline edition.',
    '',
    '## 2. Run the folder offline (double-click / LAN)',
    '',
    'Save one of these scripts next to the build output and run it:',
    '',
    '### start-offline.bat (Windows, zero config)',
    '```bat',
    '@echo off',
    'start http://localhost:8788',
    'python -m http.server 8788',
    '```',
    '',
    '### start-offline.sh (macOS / Linux)',
    '```sh',
    '#!/bin/sh',
    '(sleep 1 && xdg-open http://localhost:8788 2>/dev/null || open http://localhost:8788) &',
    'python3 -m http.server 8788',
    '```',
    '',
    '## 3. What works offline',
    '',
    '- Example projects, notebooks, plotting, statistics, SQL (DuckDB-WASM),',
    '  block coding, figures, reports — everything bundled in the build.',
    '- Python (Pyodide) / R (webR) / Blockly engines after their FIRST online',
    '  use (the service worker caches them from then on).',
    '',
    '## 4. What always needs network',
    '',
    '- Pyodide CDN fallback (cdn.jsdelivr.net) when the vendored copy is absent',
    '- Model weights imported from external URLs',
    '- External links (GitHub, online help)',
    '',
    'License: MIT. Generated by Ergalics Studio FR-20.',
  ].join('\n');
}

async function downloadStarter(): Promise<void> {
  const blob = new Blob([offlineStarterText()], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ergalics-offline-starter.md';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function PwaPanel({ classPrefix }: PwaPanelProps) {
  const t = useT();
  const [, bump] = useState(0);
  const [swState, setSwState] = useState<'unknown' | 'none' | 'ready' | 'pending'>('unknown');
  const [downloaded, setDownloaded] = useState(false);
  const [installOutcome, setInstallOutcome] = useState<'accepted' | 'dismissed' | 'unavailable' | null>(null);
  const [builds, setBuilds] = useState<Record<BuildKind, ResolvedBuild> | null>(null);

  useEffect(() => {
    let cancelled = false;
    void resolveBuilds().then((resolved) => {
      if (!cancelled) setBuilds(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const un1 = subscribeOnline(() => bump((n) => n + 1));
    const un2 = subscribeInstallable(() => bump((n) => n + 1));
    return () => {
      un1();
      un2();
    };
  }, []);

  useEffect(() => {
    if (!swSupported() || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setSwState('none');
      return;
    }
    let cancelled = false;
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (cancelled) return;
      if (!reg || !reg.active) setSwState(reg ? 'pending' : 'none');
      else setSwState('ready');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const online = isOnline();
  const standalone = isStandalone();
  const installable = getInstallPrompt() !== null;
  const liveBuilds = builds !== null && Object.values(builds).some((b) => b.live);
  const installHint = standalone || installOutcome === 'accepted'
    ? t('pwa.install.installed')
    : installable
      ? t('pwa.install.prompt_hint')
      : t('pwa.install.not_supported');
  const swStatus = swState === 'ready'
    ? t('pwa.offline.sw_ready')
    : swState === 'pending'
      ? t('pwa.offline.sw_pending')
      : t('pwa.offline.sw_none');

  return (
    <section className={`card settings-section pwa-panel${classPrefix ? ` ${classPrefix}-pwa` : ''}`}>
      <header className="pwa-hero">
        <span className="pwa-hero-icon" aria-hidden="true">⇩</span>
        <div className="pwa-hero-copy">
          <h2 className="settings-section-title">{t('pwa.section_title')}</h2>
          <p>{t('pwa.intro')}</p>
        </div>
        <a className="pwa-source-link" href={RELEASES_PAGE} target="_blank" rel="noreferrer">
          {t('pwa.dl.releases')} ↗
        </a>
      </header>

      <div className="pwa-block">
        <div className="pwa-section-heading">
          <h3 className="settings-section-title">{t('pwa.install.title')}</h3>
          <span className="pwa-section-rule" />
        </div>
        <div className="pwa-install-card">
          <span className="pwa-install-icon" aria-hidden="true">◇</span>
          <div className="pwa-install-copy">
            <strong>{standalone ? t('pwa.install.installed') : t('pwa.install.title')}</strong>
            <p>
              {installHint}
              {!standalone && ` ${t('pwa.install.ios_hint')}`}
            </p>
          </div>
          {!standalone && (
            <Button
              variant="primary"
              disabled={!installable}
              onClick={async () => {
                const outcome = await requestInstall();
                setInstallOutcome(outcome);
              }}
            >
              {t('pwa.install.button')}
            </Button>
          )}
        </div>
      </div>

      <div className="pwa-block">
        <div className="pwa-section-heading">
          <h3 className="settings-section-title">{t('pwa.offline.title')}</h3>
          <span className="pwa-section-rule" />
        </div>
        <div className="pwa-status-grid">
          <div className="pwa-status-tile">
            <span className={`pwa-status-dot ${online ? 'pwa-status-dot-ok' : 'pwa-status-dot-warn'}`} aria-hidden="true" />
            <span>{online ? t('pwa.offline.online') : t('pwa.offline.offline')}</span>
          </div>
          <div className="pwa-status-tile">
            <span className={`pwa-status-dot ${swState === 'ready' ? 'pwa-status-dot-ok' : 'pwa-status-dot-warn'}`} aria-hidden="true" />
            <span>{swStatus}</span>
          </div>
        </div>
        <p className="pwa-first-use">{t('pwa.offline.first_use')}</p>
      </div>

      <div className="pwa-block">
        <div className="pwa-section-heading">
          <h3 className="settings-section-title">{t('pwa.download.title')}</h3>
          <span className={`pwa-release-chip${liveBuilds ? ' is-live' : ''}`}>
            {liveBuilds ? t('pwa.dl.live') : t('pwa.dl.fallback')}
          </span>
          <span className="pwa-section-rule" />
        </div>
        <p className="pwa-section-hint">{t('pwa.download.hint')}</p>
        <div className="build-grid">
          {BUILD_CARDS.map((card) => {
            const build = builds?.[card.kind];
            return (
              <a
                className="build-card"
                key={card.kind}
                href={build?.url ?? `${RELEASE_DOWNLOAD}/${encodeURIComponent(card.fallbackFile)}`}
                target="_blank"
                rel="noreferrer"
                download
              >
                <span className="build-card-icon" aria-hidden="true">{card.icon}</span>
                <span className="build-card-body">
                  <span className="build-card-title">{td(card.labelKey)}</span>
                  <span className="build-card-hint">{td(card.hintKey)}</span>
                  <span className="build-card-meta">
                    <span className="build-card-tag">{build?.tag ?? FALLBACK_TAG}</span>
                    <span className="build-card-size">{build?.size ?? card.fallbackSize}</span>
                  </span>
                </span>
                <span className="build-card-arrow" aria-hidden="true">↓</span>
              </a>
            );
          })}
        </div>
        <div className="pwa-download-footer">
          <Button
            onClick={() => {
              void downloadStarter()
                .then(() => setDownloaded(true))
                .catch(() => setDownloaded(false));
            }}
          >
            {t('pwa.download.button')}
          </Button>
          {downloaded && <span className="tag tag-success">{t('pwa.download.done')}</span>}
          <span className="build-starter-hint">{t('pwa.dl.starter')}</span>
        </div>
      </div>

      <details className="pwa-network">
        <summary>{t('pwa.network.title')}</summary>
        <p>{t('pwa.network.hint')}</p>
        <ul>
          {NETWORK_RESOURCES.map((r) => (
            <li key={r.id}>
              <strong>{td(r.labelKey)}</strong>
              <span>{td(r.reasonKey)}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export default PwaPanel;
