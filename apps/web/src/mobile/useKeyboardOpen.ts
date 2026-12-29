import { useEffect, useState } from 'react';
import { isCapacitorNativeApp, isDesktopApp } from '../lib/desktop';

export interface MobileKeyboardState {
  keyboardOpen: boolean;
  keyboardHeight: number;
}

interface CapacitorPluginListenerHandle {
  remove: () => Promise<void> | void;
}

interface CapacitorKeyboardInfo {
  keyboardHeight?: number;
}

type KeyboardEventName =
  | 'keyboardWillShow'
  | 'keyboardDidShow'
  | 'keyboardWillHide'
  | 'keyboardDidHide';

interface CapacitorKeyboardPluginLike {
  addListener?: (
    eventName: KeyboardEventName,
    listenerFunc: (info?: CapacitorKeyboardInfo) => void,
  ) => Promise<CapacitorPluginListenerHandle> | CapacitorPluginListenerHandle;
}

interface CapacitorKeyboardGlobalLike {
  isNativePlatform?: () => boolean;
  Plugins?: {
    Keyboard?: CapacitorKeyboardPluginLike;
  };
}

const KEYBOARD_OPEN_SHRINK_THRESHOLD_PX = 140;
const KEYBOARD_CLOSE_SHRINK_THRESHOLD_PX = 80;

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

const CLOSED_STATE: MobileKeyboardState = {
  keyboardOpen: false,
  keyboardHeight: 0,
};

function getCapacitorKeyboardPlugin(): CapacitorKeyboardPluginLike | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorKeyboardGlobalLike })
    .Capacitor;
  if (!cap) return null;
  if (typeof cap.isNativePlatform === 'function') {
    try {
      if (!cap.isNativePlatform()) return null;
    } catch {
      return null;
    }
  } else if (!isCapacitorNativeApp()) {
    return null;
  }
  const plugin = cap.Plugins?.Keyboard;
  if (!plugin || typeof plugin.addListener !== 'function') return null;
  return plugin;
}

function isEditableElementFocused(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;

  if (active.isContentEditable) return true;
  if (active.getAttribute('contenteditable') === 'true') return true;

  const tag = active.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const inputType = (active as HTMLInputElement).type?.toLowerCase() ?? 'text';
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
}

function isMobileOrTouchEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  if (isDesktopApp()) return false;
  if (isCapacitorNativeApp()) return true;
  try {
    const narrow =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 1023px)').matches;
    const coarse =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const touch =
      typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
    return narrow || coarse || touch;
  } catch {
    return false;
  }
}

/**
 * Tracks mobile soft-keyboard visibility & height.
 * Bridges Capacitor 6's `Keyboard` plugin dynamically (`window.Capacitor.Plugins.Keyboard`)
 * and falls back to `window.visualViewport` resize heuristics on mobile Web / PWA.
 * Safe no-op returning `{ keyboardOpen: false, keyboardHeight: 0 }` on SSR and desktop.
 */
export function useMobileKeyboardOpen(): MobileKeyboardState {
  const [state, setState] = useState<MobileKeyboardState>(CLOSED_STATE);

  useEffect(() => {
    if (typeof window === 'undefined' || isDesktopApp()) {
      return;
    }

    let disposed = false;
    let nativeEventObserved = false;
    const cleanups: Array<() => void> = [];

    const updateState = (open: boolean, height: number) => {
      if (disposed) return;
      const safeHeight = open ? Math.max(0, Math.round(height)) : 0;
      setState((prev) =>
        prev.keyboardOpen === open && prev.keyboardHeight === safeHeight
          ? prev
          : { keyboardOpen: open, keyboardHeight: safeHeight },
      );
    };

    const keyboardPlugin = getCapacitorKeyboardPlugin();
    if (keyboardPlugin && typeof keyboardPlugin.addListener === 'function') {
      const attachNative = (
        eventName: KeyboardEventName,
        cb: (info?: CapacitorKeyboardInfo) => void,
      ) => {
        try {
          const maybeHandle = keyboardPlugin.addListener?.(eventName, cb);
          if (
            maybeHandle &&
            typeof (maybeHandle as Promise<CapacitorPluginListenerHandle>)
              .then === 'function'
          ) {
            let resolvedHandle: CapacitorPluginListenerHandle | null = null;
            void (maybeHandle as Promise<CapacitorPluginListenerHandle>)
              .then((handle) => {
                if (disposed) {
                  void handle?.remove?.();
                } else {
                  resolvedHandle = handle;
                }
              })
              .catch(() => {
                // Ignore native listener registration error
              });
            cleanups.push(() => {
              void resolvedHandle?.remove?.();
            });
          } else if (
            maybeHandle &&
            typeof (maybeHandle as CapacitorPluginListenerHandle).remove ===
              'function'
          ) {
            const syncHandle = maybeHandle as CapacitorPluginListenerHandle;
            cleanups.push(() => {
              void syncHandle.remove();
            });
          }
        } catch {
          // Ignore native plugin errors and rely on visualViewport fallback
        }
      };

      const onShow = (info?: CapacitorKeyboardInfo) => {
        nativeEventObserved = true;
        const h =
          typeof info?.keyboardHeight === 'number' && info.keyboardHeight > 0
            ? info.keyboardHeight
            : 280;
        updateState(true, h);
      };

      const onHide = () => {
        nativeEventObserved = true;
        updateState(false, 0);
      };

      attachNative('keyboardWillShow', onShow);
      attachNative('keyboardDidShow', onShow);
      attachNative('keyboardWillHide', onHide);
      attachNative('keyboardDidHide', onHide);
    }

    // Fallback: window.visualViewport heuristic for mobile browsers / PWAs
    const vv = window.visualViewport;
    if (vv && isMobileOrTouchEnvironment()) {
      let baselineHeight = Math.max(window.innerHeight, vv.height);
      let lastWidth = vv.width;
      let focusOutTimer: number | null = null;

      const evaluateViewport = () => {
        if (disposed || nativeEventObserved) return;

        // Reset baseline after orientation / major width change
        if (Math.abs(vv.width - lastWidth) > 80) {
          lastWidth = vv.width;
          baselineHeight = Math.max(window.innerHeight, vv.height);
        }

        const focused = isEditableElementFocused();
        const currentHeight = vv.height;

        if (!focused && currentHeight > baselineHeight) {
          baselineHeight = currentHeight;
        }
        if (window.innerHeight > baselineHeight) {
          baselineHeight = window.innerHeight;
        }

        const shrinkFromInner = Math.max(0, window.innerHeight - currentHeight);
        const shrinkFromBaseline = Math.max(0, baselineHeight - currentHeight);
        const shrink = Math.max(shrinkFromInner, shrinkFromBaseline);

        if (focused && shrink > KEYBOARD_OPEN_SHRINK_THRESHOLD_PX) {
          updateState(true, shrink);
        } else if (!focused || shrink <= KEYBOARD_CLOSE_SHRINK_THRESHOLD_PX) {
          updateState(false, 0);
        }
      };

      const onFocusOut = () => {
        if (focusOutTimer !== null) {
          window.clearTimeout(focusOutTimer);
        }
        // Delay slightly so moving focus directly between two inputs does not flicker
        focusOutTimer = window.setTimeout(() => {
          focusOutTimer = null;
          evaluateViewport();
        }, 90);
      };

      const onOrientationChange = () => {
        window.setTimeout(() => {
          if (disposed) return;
          lastWidth = vv.width;
          baselineHeight = Math.max(window.innerHeight, vv.height);
          evaluateViewport();
        }, 180);
      };

      vv.addEventListener('resize', evaluateViewport);
      window.addEventListener('focusin', evaluateViewport);
      window.addEventListener('focusout', onFocusOut);
      window.addEventListener('orientationchange', onOrientationChange);

      cleanups.push(() => {
        vv.removeEventListener('resize', evaluateViewport);
        window.removeEventListener('focusin', evaluateViewport);
        window.removeEventListener('focusout', onFocusOut);
        window.removeEventListener('orientationchange', onOrientationChange);
        if (focusOutTimer !== null) {
          window.clearTimeout(focusOutTimer);
        }
      });
    }

    return () => {
      disposed = true;
      for (const fn of cleanups) {
        try {
          fn();
        } catch {
          // Ignore teardown errors
        }
      }
    };
  }, []);

  return state;
}
