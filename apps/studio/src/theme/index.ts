import { useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'ergalics:theme';

type Listener = () => void;
const listeners = new Set<Listener>();

let preference: ThemePreference = detectInitialPreference();

function detectInitialPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) as ThemePreference | null;
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    /* ignore */
  }
  // Default to the instrument-console dark look; 'system' stays opt-in via
  // the switcher. Saved user choices always win.
  return 'dark';
}

function systemDark(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function apply() {
  const resolved = preference === 'system' ? (systemDark() ? 'dark' : 'light') : preference;
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = resolved;
  }
}

function emit() {
  listeners.forEach((l) => l());
}

function getThemePreference(): ThemePreference {
  return preference;
}

export function getResolvedTheme(): 'light' | 'dark' {
  return preference === 'system' ? (systemDark() ? 'dark' : 'light') : preference;
}

/** View Transitions are feature-detected; widen Document instead of
 *  re-declaring the interface (TS may already ship the type). */
type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { finished: Promise<void> };
};

/** Commit a theme / system-scheme swap with the motion the browser supports.
 *  Where View Transitions exist, the new palette is revealed as a soft circle
 *  expanding from the control just used; otherwise the transient class eases
 *  the colour-bearing surfaces as before. Reduced motion commits instantly.
 *  The old path stays as the fallback, so behaviour is unchanged on browsers
 *  without the API. */
function runThemeTransition(commit: () => void): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    commit();
    return;
  }
  const root = document.documentElement;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    commit();
    return;
  }
  const doc = document as ViewTransitionDocument;
  if (typeof doc.startViewTransition === 'function') {
    try {
      // The focused menu item (or switcher trigger) is the natural origin;
      // fall back to the viewport centre when focus is elsewhere.
      const el = document.activeElement as HTMLElement | null;
      const rect = el?.getBoundingClientRect?.();
      const cx = rect && rect.width > 0 ? rect.left + rect.width / 2 : window.innerWidth / 2;
      const cy = rect && rect.height > 0 ? rect.top + rect.height / 2 : window.innerHeight / 2;
      root.style.setProperty('--vt-origin-x', `${Math.round(cx)}px`);
      root.style.setProperty('--vt-origin-y', `${Math.round(cy)}px`);
      root.classList.add('theme-vt');
      const transition = doc.startViewTransition(commit);
      void transition.finished.finally(() => root.classList.remove('theme-vt'));
      return;
    } catch {
      root.classList.remove('theme-vt');
      // fall through to the class-based path
    }
  }
  root.classList.add('theme-transition');
  commit();
  window.setTimeout(() => root.classList.remove('theme-transition'), 320);
}

export function setThemePreference(next: ThemePreference) {
  preference = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
  runThemeTransition(() => {
    apply();
    emit();
  });
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Keep theme in sync with system changes when in "system" mode. This is set
// up lazily (not at module top level) so importing this module in a test or
// non-browser context can't crash on `window.matchMedia` being unavailable.
function watchSystemTheme(): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystemChange = () => {
    if (preference === 'system') {
      runThemeTransition(() => {
        apply();
        emit();
      });
    }
  };
  if (mediaQuery?.addEventListener) {
    mediaQuery.addEventListener('change', onSystemChange);
  } else if (mediaQuery?.addListener) {
    mediaQuery.addListener(onSystemChange);
  }
}
watchSystemTheme();

export function useTheme(): {
  preference: ThemePreference;
  resolved: 'light' | 'dark';
  setPreference: (p: ThemePreference) => void;
} {
  useSyncExternalStore(subscribe, getThemePreference, getThemePreference);
  return {
    preference,
    resolved: getResolvedTheme(),
    setPreference: setThemePreference,
  };
}

// Apply immediately on module load (no-op when document is unavailable).
apply();