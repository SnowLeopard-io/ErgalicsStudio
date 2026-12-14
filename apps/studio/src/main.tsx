import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Must run before any git code: isomorphic-git expects the Node Buffer global
// in the browser (see polyfills/buffer.ts).
import '@/polyfills/buffer';
import App from './App';
import { installGlobalErrorHandlers } from '@/core/errors';
import { initPwa, registerServiceWorker } from '@/core/pwa';
import { initOrientationLock } from '@/core/orientation';
import { restoreAppliedTheme } from '@/core/theme-pack/registry';
import { registerPluginBridges } from '@/core/plugin-host/register-bridges';
import './styles/global.css';
import '@ergalics/ui/styles.css';
import './styles/app.css';
import './styles/industrial-workbench.css';
import './styles/blocks.css';
import './styles/animations.css';
import './styles/lab-polish.css';
import './styles/ambience.css';
import './styles/data-editor.css';
import './styles/scientific-controls.css';
import './styles/research-details.css';
import './styles/research-workspace.css';

// Wire host IoC bridges (figure store, ambience audio, pyodide status, chart
// palette) before any plugin or plot helper runs.
registerPluginBridges();

// v2.8: publish suite `invoke` facets into the shared capability table after
// first paint; lazy handlers keep the solver out of the initial bundle.
void import('@/core/capabilities/suites')
  .then(({ ensureSuiteCapabilities }) => ensureSuiteCapabilities())
  .catch(() => undefined);

// Global error capture (spec §11.2 application-level boundary). Every
// uncaught error / rejection is normalised into the error registry (dedup,
// bounded ring, logger + subscriber notification); the teardown is kept for
// hot-reload environments so listeners are not attached twice.
const teardownGlobalHandlers = installGlobalErrorHandlers();

// FR-20: PWA — capture install prompt / connectivity and register the
// hand-written offline service worker (production builds only).
initPwa();
window.addEventListener('load', () => void registerServiceWorker());

// Mobile adaptation: force landscape at startup and re-lock whenever the
// engine rotates back to portrait (see core/orientation.ts for the layering
// and the fallback guard on engines without a lock API).
const teardownOrientationLock = initOrientationLock();

// FR-21: re-apply the user's chosen .cstheme before first paint.
restoreAppliedTheme();

// Ambience system (sounds / motion / XP / badges): boot fire-and-forget after
// the first paint so it can never delay startup. The engine wires event-bus
// XP hooks, the daily-login streak and global interaction sounds.
void import('@/core/ambience/engine')
  .then((m) => m.initAmbienceEngine())
  .catch(() => undefined);

// R1.1: load Pyodide + sympy in an offscreen worker after first paint. The
// first symbolic call then reuses a warm interpreter instead of stalling on
// a multi-MB wheel download.
window.addEventListener('load', () => {
  const warm = () => void import('@/core/cas')
    .then(({ getCasService }) => getCasService().pool.warmup())
    .catch(() => undefined);
  if ('requestIdleCallback' in window) {
    (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void })
      .requestIdleCallback(warm, { timeout: 4000 });
  } else {
    setTimeout(warm, 1500);
  }
});

// FR-05: restore user-added trusted publisher keys from IndexedDB so sources
// the user trusted in an earlier session install without re-confirming.
// Fire-and-forget: a storage failure must never block startup (built-in keys
// are already in the in-memory registry).
void import('@/core/plugin-signing')
  .then(({ loadTrustedKeysFromStorage }) => loadTrustedKeysFromStorage())
  .catch(() => undefined);

// Keyboard shortcut: Ctrl+S saves the current project (spec §4.2) and
// auto-commits §3.4-style (`save: <project name>`); autosave never commits.
const onKeyDown = (event: KeyboardEvent) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    void import('@/stores/projectStore').then(({ useProjectStore }) =>
      useProjectStore.getState().save({ gitCommit: true }),
    );
  }
};
window.addEventListener('keydown', onKeyDown);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Release listeners on HMR re-execution so dev re-runs do not stack them.
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    teardownGlobalHandlers();
    teardownOrientationLock();
    window.removeEventListener('keydown', onKeyDown);
  });
}
