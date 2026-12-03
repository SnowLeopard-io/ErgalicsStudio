// ==========================================================================
// Ergalics Studio Desktop — incremental auto-update (electron-updater)
// ==========================================================================
// NSIS differential updates: electron-builder ships a .blockmap next to the
// installer, and electron-updater hashes the installed files to download only
// the changed blocks — a renderer-only release transfers a fraction of the
// full installer. Artifacts come from the GitHub release channel declared in
// electron-builder.yml (publish.provider: github); every download is
// verified against the sha512 in latest.yml before it can be staged.
//
// Behaviour: check on startup (prod only), auto-download in the background,
// install on quit unless the user asks for an immediate restart. All state
// changes are forwarded to the renderer on the 'updater:event' channel.

import { autoUpdater } from 'electron-updater';
import { BrowserWindow, ipcMain } from 'electron';

export type UpdaterEvent =
  | { kind: 'checking' }
  | { kind: 'available'; version: string }
  | { kind: 'not-available' }
  | { kind: 'progress'; percent: number; transferred: number; total: number }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string };

function emit(event: UpdaterEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('updater:event', event);
  }
}

function wireEvents(): void {
  autoUpdater.on('checking-for-update', () => emit({ kind: 'checking' }));
  autoUpdater.on('update-available', (info) => emit({ kind: 'available', version: info.version ?? '' }));
  autoUpdater.on('update-not-available', () => emit({ kind: 'not-available' }));
  autoUpdater.on('download-progress', (progress) =>
    emit({
      kind: 'progress',
      percent: progress.percent ?? 0,
      transferred: progress.transferred ?? 0,
      total: progress.total ?? 0,
    }),
  );
  autoUpdater.on('update-downloaded', (info) => emit({ kind: 'downloaded', version: info.version ?? '' }));
  autoUpdater.on('error', (error) => emit({ kind: 'error', message: String(error?.message ?? error) }));
}

/** Install the staged update. `immediate` restarts now, otherwise on quit. */
function install(immediate: boolean): void {
  autoUpdater.autoInstallOnAppQuit = !immediate;
  if (immediate) {
    autoUpdater.quitAndInstall(false, true);
  }
}

/** Register the updater: startup check (prod), IPC surface, event bridge. */
export function registerUpdater(): void {
  // electron-updater supports NSIS (Windows) and AppImage (Linux); deb/rpm
  // have no in-app differential channel, so skip cleanly there.
  const supported =
    process.platform === 'win32' ||
    (process.platform === 'linux' && !!process.env.APPIMAGE);
  if (!supported) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: (msg) => console.log('[updater]', msg),
    warn: (msg) => console.warn('[updater]', msg),
    error: (msg) => console.error('[updater]', msg),
    debug: () => undefined,
  };
  wireEvents();

  ipcMain.handle('updater:check', async () => {
    try {
      const result = await autoUpdater.checkForUpdates();
      return {
        currentVersion: autoUpdater.currentVersion,
        updateAvailable: result?.updateInfo?.version !== autoUpdater.currentVersion,
        nextVersion: result?.updateInfo?.version ?? null,
      };
    } catch (error) {
      return { currentVersion: autoUpdater.currentVersion, updateAvailable: false, nextVersion: null, error: String(error) };
    }
  });
  ipcMain.handle('updater:download', async () => {
    try {
      await autoUpdater.downloadUpdate();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });
  ipcMain.handle('updater:install', () => install(true));
  ipcMain.handle('updater:installOnQuit', () => {
    install(false);
    return { ok: true };
  });

  // Background check after startup; offline / rate-limit failures are logged
  // by the error handler and are never fatal.
  void autoUpdater.checkForUpdates().catch(() => undefined);
}
