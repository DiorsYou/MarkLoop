import { useCallback, useEffect, useSyncExternalStore } from 'react';

export type MobileFontScale = 'compact' | 'normal' | 'large';

export interface MobilePrefs {
  fontScale: MobileFontScale;
  /** null = auto 1-line compact capsule; custom number 84..460 when user drags handle */
  agentComposerHeightPx: number | null;
  /** default false on mobile so chat history gets maximum vertical room */
  agentHeaderExpanded: boolean;
  /** default true on mobile for minimal non-obstructive ink dock */
  inkDockCompact: boolean;
}

export const MOBILE_PREFS_STORAGE_KEY = 'markloop-mobile-prefs-v1';
export const MOBILE_COMPOSER_MIN_HEIGHT = 84;
export const MOBILE_COMPOSER_MAX_HEIGHT = 460;

export const DEFAULT_MOBILE_PREFS: MobilePrefs = Object.freeze({
  fontScale: 'normal',
  agentComposerHeightPx: null,
  agentHeaderExpanded: false,
  inkDockCompact: true,
});

function isValidFontScale(value: unknown): value is MobileFontScale {
  return value === 'compact' || value === 'normal' || value === 'large';
}

function sanitizeComposerHeight(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(
    Math.max(
      MOBILE_COMPOSER_MIN_HEIGHT,
      Math.min(MOBILE_COMPOSER_MAX_HEIGHT, value),
    ),
  );
}

function sanitizeMobilePrefs(raw: unknown): MobilePrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MOBILE_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    fontScale: isValidFontScale(obj.fontScale)
      ? obj.fontScale
      : DEFAULT_MOBILE_PREFS.fontScale,
    agentComposerHeightPx:
      obj.agentComposerHeightPx === undefined
        ? DEFAULT_MOBILE_PREFS.agentComposerHeightPx
        : sanitizeComposerHeight(obj.agentComposerHeightPx),
    agentHeaderExpanded:
      typeof obj.agentHeaderExpanded === 'boolean'
        ? obj.agentHeaderExpanded
        : DEFAULT_MOBILE_PREFS.agentHeaderExpanded,
    inkDockCompact:
      typeof obj.inkDockCompact === 'boolean'
        ? obj.inkDockCompact
        : DEFAULT_MOBILE_PREFS.inkDockCompact,
  };
}

export function applyMobileFontScaleToDom(scale: MobileFontScale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-mobile-font', scale);
}

function readStoredPrefs(): MobilePrefs {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_MOBILE_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(MOBILE_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MOBILE_PREFS };
    return sanitizeMobilePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_MOBILE_PREFS };
  }
}

function writeStoredPrefs(prefs: MobilePrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      MOBILE_PREFS_STORAGE_KEY,
      JSON.stringify(prefs),
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

let cachedPrefs: MobilePrefs = readStoredPrefs();
const listeners = new Set<() => void>();

// Sync DOM attribute on boot so CSS selectors targeting [data-mobile-font] apply immediately
applyMobileFontScaleToDom(cachedPrefs.fontScale);

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber exceptions
    }
  }
}

export function getMobilePrefs(): MobilePrefs {
  return cachedPrefs;
}

export function updateMobilePrefs(patch: Partial<MobilePrefs>): MobilePrefs {
  const next = sanitizeMobilePrefs({ ...cachedPrefs, ...patch });
  const unchanged =
    next.fontScale === cachedPrefs.fontScale &&
    next.agentComposerHeightPx === cachedPrefs.agentComposerHeightPx &&
    next.agentHeaderExpanded === cachedPrefs.agentHeaderExpanded &&
    next.inkDockCompact === cachedPrefs.inkDockCompact;

  applyMobileFontScaleToDom(next.fontScale);

  if (unchanged) {
    return cachedPrefs;
  }

  cachedPrefs = next;
  writeStoredPrefs(next);
  emitChange();
  return cachedPrefs;
}

export function resetMobilePrefs(): MobilePrefs {
  return updateMobilePrefs(DEFAULT_MOBILE_PREFS);
}

export function subscribeMobilePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface UseMobilePrefsResult {
  prefs: MobilePrefs;
  fontScale: MobileFontScale;
  agentComposerHeightPx: number | null;
  agentHeaderExpanded: boolean;
  inkDockCompact: boolean;
  setFontScale: (scale: MobileFontScale) => void;
  setAgentComposerHeightPx: (height: number | null) => void;
  setAgentHeaderExpanded: (expanded: boolean) => void;
  setInkDockCompact: (compact: boolean) => void;
  updatePrefs: (patch: Partial<MobilePrefs>) => void;
  resetPrefs: () => void;
}

export function useMobilePrefs(): UseMobilePrefsResult {
  const prefs = useSyncExternalStore(
    subscribeMobilePrefs,
    getMobilePrefs,
    () => DEFAULT_MOBILE_PREFS,
  );

  useEffect(() => {
    applyMobileFontScaleToDom(prefs.fontScale);
  }, [prefs.fontScale]);

  const setFontScale = useCallback((scale: MobileFontScale) => {
    updateMobilePrefs({ fontScale: scale });
  }, []);

  const setAgentComposerHeightPx = useCallback((height: number | null) => {
    updateMobilePrefs({ agentComposerHeightPx: height });
  }, []);

  const setAgentHeaderExpanded = useCallback((expanded: boolean) => {
    updateMobilePrefs({ agentHeaderExpanded: expanded });
  }, []);

  const setInkDockCompact = useCallback((compact: boolean) => {
    updateMobilePrefs({ inkDockCompact: compact });
  }, []);

  const updatePrefs = useCallback((patch: Partial<MobilePrefs>) => {
    updateMobilePrefs(patch);
  }, []);

  const resetPrefs = useCallback(() => {
    resetMobilePrefs();
  }, []);

  return {
    prefs,
    fontScale: prefs.fontScale,
    agentComposerHeightPx: prefs.agentComposerHeightPx,
    agentHeaderExpanded: prefs.agentHeaderExpanded,
    inkDockCompact: prefs.inkDockCompact,
    setFontScale,
    setAgentComposerHeightPx,
    setAgentHeaderExpanded,
    setInkDockCompact,
    updatePrefs,
    resetPrefs,
  };
}
