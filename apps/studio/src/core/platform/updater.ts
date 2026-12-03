// ==========================================================================
// Desktop differential auto-update — renderer-side bridge hook.
// ==========================================================================
// The Electron main process owns the electron-updater channel (NSIS
// differential downloads via the GitHub release blockmaps). This hook keeps
// the renderer informed: subscribe on mount when running inside a desktop
// shell that exposes the updater API, and surface meaningful milestones
// through the global notification system. No-ops on the web edition and on
// older shells without `updater`.

import { useEffect } from 'react';
import { IS_DESKTOP, desktopBridge, type DesktopUpdaterApi } from './index';
import { useAppStore } from '@/stores/appStore';
import { t } from '@/i18n';
import { logger } from '@ergalics/plugin-sdk';

/** Web edition / old shells: null instead of throwing. */
function safeUpdater(): DesktopUpdaterApi | null {
  if (!IS_DESKTOP) return null;
  try {
    return desktopBridge().updater ?? null;
  } catch {
    return null;
  }
}

/**
 * Live auto-update notifications. Mount once at the app root; the main
 * process already checks on startup and downloads automatically.
 */
export function useDesktopUpdater(): void {
  useEffect(() => {
    const updater = safeUpdater();
    if (!updater) return;
    let announcedVersion: string | null = null;
    return updater.onEvent((event) => {
      switch (event.kind) {
        case 'available':
          if (event.version && event.version !== announcedVersion) {
            announcedVersion = event.version;
            useAppStore.getState().notify('info', t('about.update_available', { version: event.version }));
          }
          break;
        case 'downloaded':
          useAppStore.getState().notify(
            'success',
            t('about.update_downloaded', { version: event.version ?? '' }),
          );
          break;
        case 'error':
          logger.warn('updater', 'auto-update failed', event.message);
          useAppStore.getState().notify('error', t('about.update_failed', { message: event.message ?? '' }));
          break;
        default:
          break;
      }
    });
  }, []);
}

export { safeUpdater as getDesktopUpdater };
