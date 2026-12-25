import { useCallback } from 'react';
import type { AppLocale } from '@learning-os/shared';
import { useOSStore } from '../store/useOSStore';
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
    const val = localStorage.getItem('markloop-locale');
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
    const stored = localStorage.getItem('markloop-locale');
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
    localStorage.setItem('markloop-locale', locale);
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

export function createScopedI18n<M extends Record<string, string>>(
  dictionaries: Record<AppLocale, M>,
) {
  type MessageKey = keyof M & string;

  function translate(
    locale: AppLocale,
    key: MessageKey,
    params?: InterpolationParams,
  ): string {
    const dict = dictionaries[locale] ?? dictionaries['zh-CN'];
    const template = dict[key] ?? dictionaries['zh-CN'][key] ?? key;
    return interpolate(template, params);
  }

  function useScopedI18n() {
    const locale = useOSStore((s) => s.locale);
    const setLocale = useOSStore((s) => s.setLocale);
    const isEn = locale === 'en';
    const t = useCallback(
      (key: MessageKey, params?: InterpolationParams) => translate(locale, key, params),
      [locale],
    );
    return { locale, setLocale, isEn, t };
  }

  return { translate, useScopedI18n };
}

export function tOs(
  locale: AppLocale,
  key: OsMessageKey,
  params?: InterpolationParams,
): string {
  const dict = locale === 'en' ? osEn : osZhCN;
  return interpolate(dict[key] ?? osZhCN[key] ?? key, params);
}

const osScopedI18n = createScopedI18n<OsMessages>({
  'zh-CN': osZhCN,
  en: osEn,
});

export const useOsI18n = osScopedI18n.useScopedI18n;
