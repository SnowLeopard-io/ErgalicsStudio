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

/** Last pointer position, used as the reveal origin when focus is not on the
 *  control that changed the theme (keyboard shortcuts, market cards, etc.). */
let lastPointer: { x: number; y: number } | null = null;

function watchPointer(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener(
    'pointerdown',
    (event) => {
      lastPointer = { x: event.clientX, y: event.clientY };
    },
    { passive: true },
  );
}

/** Resolve where the new theme should grow from: the focused control first,
 *  then the last pointer position, then the viewport centre. */
function revealOrigin(): { x: number; y: number } {
  const el = document.activeElement as HTMLElement | null;
  const rect = el?.getBoundingClientRect?.();
  if (rect && rect.width > 0 && rect.height > 0 && el !== document.body) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  if (lastPointer) return lastPointer;
  return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
}

/** Commit a theme / system-scheme swap with the motion the browser supports.
 *  View Transitions reveal the new palette as a light-tinted circle expanding
 *  from the control just used while the old one dims; browsers without the
 *  API get a one-shot glow sweep plus eased colour surfaces. Reduced motion
 *  commits instantly. Exported so theme packs (`.cstheme`) share the same
 *  transition instead of snapping. */
export function runThemeTransition(commit: () => void): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    commit();
    return;
  }
  const root = document.documentElement;
  // Honour both the OS setting and the in-app motion preference shared with
  // the ambience system; a user who turned motion off does not want a full
  // screen sweep every time they change colour mode.
  if (
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    root.dataset.motion === 'off' ||
    root.dataset.motion === 'reduced'
  ) {
    commit();
    return;
  }
  const origin = revealOrigin();
  root.style.setProperty('--vt-origin-x', `${Math.round(origin.x)}px`);
  root.style.setProperty('--vt-origin-y', `${Math.round(origin.y)}px`);

  const doc = document as ViewTransitionDocument;
  if (typeof doc.startViewTransition === 'function') {
    try {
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
  window.setTimeout(() => root.classList.remove('theme-transition'), 560);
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
watchPointer();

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