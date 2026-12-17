import { useSyncExternalStore } from 'react';
import type { Locale, LocaleDictionary } from './types';
import { LOCALES } from './types';
import { zhCN } from './zh-CN';
import { enUS } from './en-US';
import { MODULE_ZH, MODULE_EN } from './modules';

const STORAGE_KEY = 'ergalics:lang';

const dictionaries: Record<Locale, LocaleDictionary> = {
  'zh-CN': { ...zhCN, ...MODULE_ZH },
  'en-US': { ...enUS, ...MODULE_EN },
};

/** Every key declared by a base or feature dictionary. */
export type TranslationKey = keyof typeof zhCN | keyof typeof MODULE_ZH;

type TranslateParams = Record<string, string | number>;
type Listener = () => void;
const listeners = new Set<Listener>();
const reportedMissingKeys = new Set<string>();

let currentLocale: Locale = detectInitialLocale();

function isDevelopment(): boolean {
  try {
    return import.meta.env?.DEV ?? true;
  } catch {
    return true;
  }
}

function detectInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) as Locale | null;
    if (saved && saved in dictionaries) return saved;
    const nav = navigator.language?.toLowerCase() ?? '';
    if (nav.startsWith('zh')) return 'zh-CN';
  } catch {
    /* ignore */
  }
  return 'zh-CN';
}

function normalizeLocale(locale: Locale | string): Locale {
  return String(locale).toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

function reportMissing(key: string, locale: Locale): void {
  const id = `${locale}:${key}`;
  if (reportedMissingKeys.has(id) || !isDevelopment()) return;
  reportedMissingKeys.add(id);
  console.warn(`[i18n] Missing "${key}" in ${locale}; falling back to zh-CN or the raw key.`);
}

/**
 * Whether a key resolves to a real dictionary entry in any supported locale.
 * Runtime-composed keys (e.g. capability titles) must be screened with this
 * before translation, otherwise `td()` echoes the raw key to the user.
 */
export function hasTranslationKey(key: string): boolean {
  return Object.values(dictionaries).some((dictionary) => dictionary[key] !== undefined);
}

/** Missing keys observed at runtime. Useful for diagnostics and tests. */
export function getMissingTranslationKeys(): readonly string[] {
  return [...reportedMissingKeys];
}

export function clearMissingTranslationKeys(): void {
  reportedMissingKeys.clear();
}

function interpolate(text: string, params?: TranslateParams): string {
  if (!params) return text;
  let out = text;
  for (const [key, value] of Object.entries(params)) {
    out = out.replaceAll(`{${key}}`, String(value));
  }
  return out;
}

function translate(locale: Locale, key: string, params?: TranslateParams): string {
  const direct = dictionaries[locale][key];
  if (direct !== undefined) return interpolate(direct, params);
  reportMissing(key, locale);
  const fallback = dictionaries['zh-CN'][key];
  return fallback === undefined ? key : interpolate(fallback, params);
}

/** Translate a statically known key using the active locale. */
export function t(key: TranslationKey, params?: TranslateParams): string {
  return translate(currentLocale, key, params);
}

/** Translate a statically known key using an explicit locale (pure helpers). */
export function tl(locale: Locale | string, key: TranslationKey, params?: TranslateParams): string {
  return translate(normalizeLocale(locale), key, params);
}

/** Escape hatch for runtime-composed keys; missing keys are reported in dev. */
export function td(key: string, params?: TranslateParams): string {
  return translate(currentLocale, key, params);
}

/** Explicit-locale counterpart of `td`. */
export function tdl(locale: Locale | string, key: string, params?: TranslateParams): string {
  return translate(normalizeLocale(locale), key, params);
}

function emit() {
  listeners.forEach((l) => l());
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale) {
  if (!(locale in dictionaries)) return;
  currentLocale = locale;
  try {
    localStorage.setItem(STORAGE_KEY, locale);
    document.documentElement.lang = locale;
  } catch {
    /* ignore */
  }
  emit();
}

export function subscribeLocale(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reactive locale hook — components re-render on locale change. */
export function useLocale(): { locale: Locale; setLocale: (l: Locale) => void } {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return { locale, setLocale };
}

/** Reactive translation function hook. */
export function useT(): typeof t {
  useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return t;
}

export { LOCALES };
export { dictionaries };
export type { Locale, LocaleDictionary };
