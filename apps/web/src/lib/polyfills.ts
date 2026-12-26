/**
 * Lightweight ES2024+ polyfills for older Android System WebViews (< Chrome 119)
 * and iOS Safari (< 17.4). Imported first in main.tsx before React/App evaluation.
 */

if (
  typeof Promise !== 'undefined' &&
  typeof (Promise as unknown as { withResolvers?: unknown }).withResolvers !== 'function'
) {
  (
    Promise as unknown as {
      withResolvers: <T>() => {
        promise: Promise<T>;
        resolve: (value: T | PromiseLike<T>) => void;
        reject: (reason?: unknown) => void;
      };
    }
  ).withResolvers = function withResolvers<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

if (
  typeof AbortSignal !== 'undefined' &&
  typeof (AbortSignal as unknown as { any?: unknown }).any !== 'function'
) {
  (
    AbortSignal as unknown as {
      any: (signals: Iterable<AbortSignal>) => AbortSignal;
    }
  ).any = function any(signals: Iterable<AbortSignal>): AbortSignal {
    const controller = new AbortController();
    const list = Array.from(signals);
    for (const sig of list) {
      if (sig?.aborted) {
        controller.abort(sig.reason);
        return controller.signal;
      }
    }
    const cleanups: Array<() => void> = [];
    const onTriggered = (sig: AbortSignal) => {
      for (const cleanup of cleanups) {
        cleanup();
      }
      cleanups.length = 0;
      if (!controller.signal.aborted) {
        controller.abort(sig.reason);
      }
    };
    for (const sig of list) {
      if (!sig || typeof sig.addEventListener !== 'function') continue;
      const listener = () => onTriggered(sig);
      sig.addEventListener('abort', listener, { once: true });
      cleanups.push(() => sig.removeEventListener('abort', listener));
    }
    return controller.signal;
  };
}
