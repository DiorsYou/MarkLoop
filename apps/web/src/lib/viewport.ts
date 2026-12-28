import { useEffect, useState } from 'react';

function readMediaMatches(query: string, fallback: boolean): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return fallback;
  }
  return window.matchMedia(query).matches;
}

function subscribeMediaQuery(
  mql: MediaQueryList,
  listener: (event: MediaQueryListEvent) => void
): () => void {
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', listener);
    return () => mql.removeEventListener('change', listener);
  }
  // Legacy Safari / older WebView fallback
  mql.addListener(listener);
  return () => mql.removeListener(listener);
}

/**
 * Tracks whether the viewport meets or exceeds `minWidthPx` (default 1024px, matching Tailwind `lg:`)
 * via `window.matchMedia`, allowing components to mount only the active Desktop OR Mobile tree
 * instead of keeping dual DOM trees alive in RAM.
 */
export function useIsDesktopViewport(minWidthPx = 1024): boolean {
  const query = `(min-width: ${minWidthPx}px)`;
  const [matches, setMatches] = useState<boolean>(() =>
    readMediaMatches(query, true)
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(query);
    setMatches((prev) => (prev === mql.matches ? prev : mql.matches));
    const handleChange = (event: MediaQueryListEvent) => {
      setMatches(event.matches);
    };
    return subscribeMediaQuery(mql, handleChange);
  }, [query]);

  return matches;
}

/**
 * Tracks whether the viewport height is at or below `maxHeightPx` (default 680px)
 * so dense panels can compact cleanly on short laptop screens or high-DPI displays.
 */
export function useIsShortViewport(maxHeightPx = 680): boolean {
  const query = `(max-height: ${maxHeightPx}px)`;
  const [matches, setMatches] = useState<boolean>(() =>
    readMediaMatches(query, false)
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(query);
    setMatches((prev) => (prev === mql.matches ? prev : mql.matches));
    const handleChange = (event: MediaQueryListEvent) => {
      setMatches(event.matches);
    };
    return subscribeMediaQuery(mql, handleChange);
  }, [query]);

  return matches;
}

/**
 * Returns `true` while the browser window is actively being resized, settling back to
 * `false` after `settleMs` of inactivity. Useful for pausing expensive recomputations
 * during fast border-drag resizes.
 */
export function useWindowResizing(settleMs = 160): boolean {
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timerId: number | null = null;

    const onResize = () => {
      setResizing((prev) => (prev ? prev : true));
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
      timerId = window.setTimeout(() => {
        timerId = null;
        setResizing(false);
      }, settleMs);
    };

    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [settleMs]);

  return resizing;
}
