import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { isCapacitorNativeApp, isDesktopApp } from '../lib/desktop';

/**
 * Priority bands for the unified LIFO back-navigation stack.
 * Higher numbers are evaluated first; within the same priority, the most
 * recently registered handler wins (LIFO).
 */
export const BACK_PRIORITY = {
  /** Dropdowns, slash/mention menus, tool flyouts */
  POPOVER: 100,
  /** SettingsModal, CommandPalette, ForgePluginModal, MobileBottomSheet, XRayDrawer, Shortcuts */
  MODAL: 80,
  /** Active Ink draw mode, active split compare */
  SUBMODE: 60,
  /** StudyWorkbench plugin view -> goHome */
  LEVEL: 40,
  /** Non-default mobile home tab -> switch back to 'libraries' */
  HOME_TAB: 20,
} as const;

export type BackPriority =
  | (typeof BACK_PRIORITY)[keyof typeof BACK_PRIORITY]
  | number;

export type BackHandlerFn = () => boolean;
export type BackDispatchOutcome = 'handled' | 'exit-prompt' | 'exiting';

export const EXIT_BACK_WINDOW_MS = 2200;

interface BackStackEntry {
  id: string;
  priority: number;
  seq: number;
  token: symbol;
  handler: BackHandlerFn;
}

interface CapacitorPluginListenerHandle {
  remove: () => Promise<void> | void;
}

interface CapacitorAppPluginLike {
  addListener?: (
    eventName: 'backButton',
    listenerFunc: (event: { canGoBack?: boolean }) => void,
  ) => Promise<CapacitorPluginListenerHandle> | CapacitorPluginListenerHandle;
  exitApp?: () => Promise<void> | void;
}

interface CapacitorBackGlobalLike {
  isNativePlatform?: () => boolean;
  Plugins?: {
    App?: CapacitorAppPluginLike;
  };
}

interface MarkLoopHistoryState {
  __markloopGuard?: boolean;
  [key: string]: unknown;
}

const HISTORY_GUARD_KEY = '__markloopGuard';

let allowingNativeExit = false;
let allowingExitResetTimer: number | null = null;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasHistoryGuardSentinel(): boolean {
  if (typeof window === 'undefined') return false;
  const state = window.history.state as MarkLoopHistoryState | null;
  return Boolean(state && state[HISTORY_GUARD_KEY] === true);
}

function getCapacitorAppPlugin(): CapacitorAppPluginLike | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorBackGlobalLike })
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
  const appPlugin = cap.Plugins?.App;
  if (!appPlugin) return null;
  return appPlugin;
}

function shouldUseBrowserBackGuard(): boolean {
  if (typeof window === 'undefined') return false;
  if (isDesktopApp()) return false;
  if (getCapacitorAppPlugin()?.addListener) return false;
  try {
    const narrowViewport =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 1023px)').matches;
    const coarsePointer =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const touchCapable =
      typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
    return narrowViewport || coarsePointer || touchCapable;
  } catch {
    return false;
  }
}

function pushHistoryGuardSentinel(): void {
  if (typeof window === 'undefined') return;
  if (!shouldUseBrowserBackGuard()) return;
  if (hasHistoryGuardSentinel()) return;
  try {
    const baseState = isPlainRecord(window.history.state)
      ? window.history.state
      : {};
    const nextState: MarkLoopHistoryState = {
      ...baseState,
      [HISTORY_GUARD_KEY]: true,
    };
    window.history.pushState(nextState, '', window.location.href);
  } catch {
    // Ignore history API restrictions in sandboxed/opaque origins
  }
}

function triggerNativeOrWebExit(fromPopState: boolean): void {
  if (typeof window === 'undefined') return;

  const appPlugin = getCapacitorAppPlugin();
  if (appPlugin && typeof appPlugin.exitApp === 'function') {
    try {
      void appPlugin.exitApp();
    } catch {
      // Ignore native exit exceptions
    }
    return;
  }

  if (isDesktopApp()) return;

  allowingNativeExit = true;
  if (allowingExitResetTimer !== null) {
    window.clearTimeout(allowingExitResetTimer);
  }
  allowingExitResetTimer = window.setTimeout(() => {
    allowingNativeExit = false;
    allowingExitResetTimer = null;
  }, 600);

  try {
    if (!fromPopState && hasHistoryGuardSentinel()) {
      const current = isPlainRecord(window.history.state)
        ? { ...window.history.state }
        : {};
      delete current[HISTORY_GUARD_KEY];
      window.history.replaceState(current, '', window.location.href);
    }
    window.history.back();
  } catch {
    allowingNativeExit = false;
  }
}

export class BackStackController {
  private entries = new Map<string, BackStackEntry>();
  private seqCounter = 0;
  private exitPromptVisible = false;
  private exitPromptDeadline = 0;
  private exitPromptTimer: number | null = null;
  private exitListeners = new Set<() => void>();

  register(
    id: string,
    priority: number,
    handler: BackHandlerFn,
  ): () => void {
    const token = Symbol(id);
    this.seqCounter += 1;
    this.entries.set(id, {
      id,
      priority,
      seq: this.seqCounter,
      token,
      handler,
    });

    return () => {
      const current = this.entries.get(id);
      if (current && current.token === token) {
        this.entries.delete(id);
      }
    };
  }

  unregister(id: string): void {
    this.entries.delete(id);
  }

  size(): number {
    return this.entries.size;
  }

  hasHandlers(): boolean {
    return this.entries.size > 0;
  }

  getExitPromptVisible(): boolean {
    return this.exitPromptVisible;
  }

  clearExitPrompt(): void {
    if (this.exitPromptTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.exitPromptTimer);
      this.exitPromptTimer = null;
    }
    this.exitPromptDeadline = 0;
    if (this.exitPromptVisible) {
      this.exitPromptVisible = false;
      this.emitExitPromptChange();
    }
  }

  subscribeExitPrompt(listener: () => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  dispatchBackWithOutcome(options?: {
    triggerExit?: boolean;
    fromPopState?: boolean;
  }): BackDispatchOutcome {
    const sorted = Array.from(this.entries.values()).sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.seq - a.seq;
    });

    for (const entry of sorted) {
      const current = this.entries.get(entry.id);
      if (!current || current.token !== entry.token) {
        continue;
      }
      try {
        const consumed = current.handler();
        if (consumed) {
          this.clearExitPrompt();
          return 'handled';
        }
      } catch (err) {
        console.warn('[mobile/navigationStack] back handler threw:', err);
      }
    }

    const now = Date.now();
    if (this.exitPromptVisible && now <= this.exitPromptDeadline) {
      this.clearExitPrompt();
      if (options?.triggerExit !== false) {
        triggerNativeOrWebExit(Boolean(options?.fromPopState));
      }
      return 'exiting';
    }

    this.showExitPrompt();
    return 'exit-prompt';
  }

  dispatchBack(): boolean {
    const outcome = this.dispatchBackWithOutcome();
    return outcome !== 'exiting';
  }

  private showExitPrompt(): void {
    if (this.exitPromptTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.exitPromptTimer);
      this.exitPromptTimer = null;
    }
    this.exitPromptDeadline = Date.now() + EXIT_BACK_WINDOW_MS;
    if (!this.exitPromptVisible) {
      this.exitPromptVisible = true;
      this.emitExitPromptChange();
    }
    if (typeof window !== 'undefined') {
      this.exitPromptTimer = window.setTimeout(() => {
        this.exitPromptTimer = null;
        this.exitPromptDeadline = 0;
        if (this.exitPromptVisible) {
          this.exitPromptVisible = false;
          this.emitExitPromptChange();
        }
      }, EXIT_BACK_WINDOW_MS);
    }
  }

  private emitExitPromptChange(): void {
    for (const listener of this.exitListeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber exceptions
      }
    }
  }
}

export const backStack = new BackStackController();

export function registerBackHandler(
  id: string,
  priority: number,
  handler: BackHandlerFn,
): () => void {
  return backStack.register(id, priority, handler);
}

export function dispatchBack(): boolean {
  return backStack.dispatchBack();
}

export function dispatchBackWithOutcome(options?: {
  triggerExit?: boolean;
  fromPopState?: boolean;
}): BackDispatchOutcome {
  return backStack.dispatchBackWithOutcome(options);
}

export function subscribeExitBackToast(listener: () => void): () => void {
  return backStack.subscribeExitPrompt(listener);
}

export function getExitBackToastVisible(): boolean {
  return backStack.getExitPromptVisible();
}

/**
 * Registers a back handler while `enabled` is true.
 * Uses a ref for `onBack` so re-renders preserve the handler's original LIFO
 * position within its priority band.
 * Returning `false` from `onBack` lets lower-priority handlers handle the event;
 * returning `true` or `void` marks the back action as consumed.
 */
export function useBackHandler(
  priority: number,
  enabled: boolean,
  onBack: () => void | boolean,
  id?: string,
): void {
  const autoId = useId();
  const handlerId = id ?? `back-handler:${autoId}`;
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!enabled) return;
    return backStack.register(handlerId, priority, () => {
      const result = onBackRef.current();
      return result !== false;
    });
  }, [handlerId, priority, enabled]);
}

/**
 * Reactive hook for the double-back-to-exit toast state (visible for 2200ms
 * after the first back press at the root screen).
 */
export function useExitBackToast(): boolean {
  return useSyncExternalStore(
    subscribeExitBackToast,
    getExitBackToastVisible,
    () => false,
  );
}

let bridgeRefCount = 0;
let activeBridgeTeardown: (() => void) | null = null;

function mountMobileBackBridge(): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  let disposed = false;
  const cleanups: Array<() => void> = [];

  // Engine 1: Capacitor Android native hardware/gesture back button
  const appPlugin = getCapacitorAppPlugin();
  if (appPlugin && typeof appPlugin.addListener === 'function') {
    try {
      const maybeHandle = appPlugin.addListener('backButton', () => {
        backStack.dispatchBack();
      });

      if (
        maybeHandle &&
        typeof (maybeHandle as Promise<CapacitorPluginListenerHandle>).then ===
          'function'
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
            // Ignore plugin listener errors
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
      // Fall through silently if native plugin fails to register
    }
  } else if (!isDesktopApp()) {
    // Engine 2: Browser / PWA history guard sentinel (never touches Electron desktop)
    const primeSentinel = () => {
      pushHistoryGuardSentinel();
    };

    primeSentinel();

    const onFirstInteraction = () => {
      primeSentinel();
    };

    const onPopState = (event: PopStateEvent) => {
      if (allowingNativeExit) {
        return;
      }
      const state = event.state as MarkLoopHistoryState | null;
      if (state && state[HISTORY_GUARD_KEY] === true) {
        return;
      }
      if (!shouldUseBrowserBackGuard()) {
        return;
      }

      const outcome = backStack.dispatchBackWithOutcome({
        triggerExit: true,
        fromPopState: true,
      });

      if (outcome === 'handled' || outcome === 'exit-prompt') {
        pushHistoryGuardSentinel();
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('pointerdown', onFirstInteraction, {
      passive: true,
      once: true,
    });
    window.addEventListener('touchstart', onFirstInteraction, {
      passive: true,
      once: true,
    });

    cleanups.push(() => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('pointerdown', onFirstInteraction);
      window.removeEventListener('touchstart', onFirstInteraction);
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
}

/**
 * Idempotently initializes the dual-engine mobile back bridge (Capacitor
 * Android `App.addListener('backButton')` or Browser/PWA history guard).
 * Returns a reference-counted cleanup function safe for React StrictMode.
 */
export function initMobileBackBridge(): () => void {
  bridgeRefCount += 1;
  if (bridgeRefCount === 1) {
    activeBridgeTeardown = mountMobileBackBridge();
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    bridgeRefCount = Math.max(0, bridgeRefCount - 1);
    if (bridgeRefCount === 0 && activeBridgeTeardown) {
      const teardown = activeBridgeTeardown;
      activeBridgeTeardown = null;
      teardown();
    }
  };
}
