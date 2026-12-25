import type { AppLocale } from '@learning-os/shared';
import { osZhCN, type OsMessageKey, type OsMessages } from '../locales/os.zh-CN';
import { osEn } from '../locales/os.en';

export type { AppLocale, OsMessageKey, OsMessages };

export const LOCALE_STORAGE_KEY = 'markloop-locale';

export type InterpolationParams = Record<string, string | number>;

export function normalizeLocale(value: unknown): AppLocale {
  return value === 'en' ? 'en' : 'zh-CN';
}

export function hasStoredLocale(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const val = localStorage.getItem(LOCALE_STORAGE_KEY);
    return val === 'en' || val === 'zh-CN';
  } catch {
    return false;
  }
}

export function getStoredLocale(): AppLocale {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const params = new URLSearchParams(window.location.search);
    const paramLang = params.get('lang');
    if (paramLang === 'en' || paramLang === 'zh-CN') {
      return paramLang;
    }
    const stored = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (stored === 'en' || stored === 'zh-CN') {
      return stored;
    }
  } catch {
    // Ignore storage / URL errors in restricted environments
  }
  return 'zh-CN';
}

export function setStoredLocale(locale: AppLocale): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function applyLocaleToDom(locale: AppLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.title = locale === 'en' ? 'MarkLoop' : '圈圈划划';
}

export function interpolate(
  template: string,
  params?: InterpolationParams,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
  );
}

export function tOs(
  locale: AppLocale,
  key: OsMessageKey,
  params?: InterpolationParams,
): string {
  const dict = locale === 'en' ? osEn : osZhCN;
  return interpolate(dict[key] ?? osZhCN[key] ?? key, params);
}
