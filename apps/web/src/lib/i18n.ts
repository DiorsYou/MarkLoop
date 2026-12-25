import { useCallback } from 'react';
import type { AppLocale } from '@learning-os/shared';
import { useOSStore } from '../store/useOSStore';
import { osZhCN, type OsMessages } from '../locales/os.zh-CN';
import { osEn } from '../locales/os.en';
import { interpolate, type InterpolationParams } from './i18nCore';

export {
  LOCALE_STORAGE_KEY,
  applyLocaleToDom,
  getStoredLocale,
  hasStoredLocale,
  interpolate,
  normalizeLocale,
  setStoredLocale,
  tOs,
  type AppLocale,
  type InterpolationParams,
  type OsMessageKey,
  type OsMessages,
} from './i18nCore';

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

const osScopedI18n = createScopedI18n<OsMessages>({
  'zh-CN': osZhCN,
  en: osEn,
});

export const useOsI18n = osScopedI18n.useScopedI18n;
