/**
 * Direct HTTP Transport for standalone Web & Capacitor Android APK.
 *
 * CRITICAL Capacitor 6 rule:
 * We deliberately keep `CapacitorHttp.enabled = false` in capacitor.config so
 * `window.fetch` retains true `ReadableStream` SSE streaming & PDF.js Range reads.
 * Instead, this module tries native `fetch()` first and falls back transparently to
 * `window.Capacitor.Plugins.CapacitorHttp.request(...)` only when `fetch()` fails
 * with a CORS / network TypeError on a native Capacitor runtime.
 */

export interface DirectHttpRequestInit {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface DirectHttpTextResult {
  ok: boolean;
  status: number;
  text: string;
  headers: Record<string, string>;
  usedNativeFallback: boolean;
}

export interface DirectHttpJsonResult<T = unknown> {
  ok: boolean;
  status: number;
  data: T | null;
  rawText: string;
  headers: Record<string, string>;
  usedNativeFallback: boolean;
}

export type DirectStreamPostResult =
  | {
      kind: 'stream';
      response: Response;
    }
  | {
      kind: 'native-fallback-required';
      error: Error;
    };

interface CapacitorHttpRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: 'text' | 'json' | 'blob' | 'arraybuffer';
  connectTimeout?: number;
  readTimeout?: number;
}

interface CapacitorHttpResponse {
  data: unknown;
  status: number;
  headers?: Record<string, string>;
  url?: string;
}

interface CapacitorHttpPlugin {
  request(options: CapacitorHttpRequestOptions): Promise<CapacitorHttpResponse>;
}

interface CapacitorGlobalLike {
  isNativePlatform?: () => boolean;
  Plugins?: {
    CapacitorHttp?: CapacitorHttpPlugin;
  };
}

export function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function isLikelyCorsOrNetworkFetchError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed') ||
      msg.includes('cors') ||
      msg.includes('access-control-allow-origin')
    );
  }
  return false;
}

function getCapacitorHttpPlugin(): CapacitorHttpPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobalLike }).Capacitor;
  if (!cap) return null;
  if (typeof cap.isNativePlatform === 'function') {
    try {
      if (!cap.isNativePlatform()) return null;
    } catch {
      return null;
    }
  }
  const plugin = cap.Plugins?.CapacitorHttp;
  if (!plugin || typeof plugin.request !== 'function') return null;
  return plugin;
}

/**
 * Returns true when native CapacitorHttp is available to bypass WebView CORS restrictions
 * if standard `fetch()` is blocked by a third-party endpoint lacking CORS headers.
 */
export function supportsNativeCorsFallback(): boolean {
  return getCapacitorHttpPlugin() !== null;
}

function normalizeHeaders(raw?: Headers | Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  if (typeof Headers !== 'undefined' && raw instanceof Headers) {
    raw.forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      out[k.toLowerCase()] = v;
    }
  }
  return out;
}

function createCombinedSignal(
  externalSignal?: AbortSignal,
  timeoutMs?: number,
): { signal?: AbortSignal; clearTimeoutOnly: () => void; cleanup: () => void } {
  if (!externalSignal && (!timeoutMs || timeoutMs <= 0)) {
    return { signal: undefined, clearTimeoutOnly: () => {}, cleanup: () => {} };
  }
  if (externalSignal && (!timeoutMs || timeoutMs <= 0)) {
    return { signal: externalSignal, clearTimeoutOnly: () => {}, cleanup: () => {} };
  }

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const clearTimeoutOnly = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  if (timeoutMs && timeoutMs > 0) {
    timer = setTimeout(() => {
      controller.abort(new DOMException('Request timed out', 'AbortError'));
    }, timeoutMs);
  }

  return {
    signal: controller.signal,
    clearTimeoutOnly,
    cleanup: () => {
      clearTimeoutOnly();
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

function createAbortDomError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function prepareCapacitorPayload(
  body: DirectHttpRequestInit['body'],
  headers?: Record<string, string>,
): unknown {
  if (body === undefined) return undefined;
  if (typeof body !== 'string') return body;

  const contentTypeKey = Object.keys(headers ?? {}).find(
    (k) => k.toLowerCase() === 'content-type',
  );
  const contentType = contentTypeKey ? (headers?.[contentTypeKey] ?? '').toLowerCase() : '';
  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }
  return body;
}

async function requestViaCapacitorHttp(
  url: string,
  init: DirectHttpRequestInit,
  responseType: 'text' | 'json',
): Promise<DirectHttpTextResult> {
  const plugin = getCapacitorHttpPlugin();
  if (!plugin) {
    throw new Error('CapacitorHttp plugin is not available');
  }
  if (init.signal?.aborted) {
    throw createAbortDomError();
  }

  const timeout = init.timeoutMs && init.timeoutMs > 0 ? init.timeoutMs : 30_000;
  const method = init.method ?? (init.body !== undefined ? 'POST' : 'GET');
  const headers = init.headers ? { ...init.headers } : undefined;
  const data = prepareCapacitorPayload(init.body, headers);

  let abortReject: ((err: Error) => void) | null = null;
  const onAbort = () => {
    abortReject?.(createAbortDomError());
  };

  const abortPromise = init.signal
    ? new Promise<never>((_resolve, reject) => {
        abortReject = reject;
        init.signal!.addEventListener('abort', onAbort, { once: true });
      })
    : null;

  try {
    const reqPromise = plugin.request({
      url,
      method,
      ...(headers ? { headers } : {}),
      ...(data !== undefined ? { data } : {}),
      responseType,
      connectTimeout: Math.min(timeout, 20_000),
      readTimeout: timeout,
    });

    const nativeRes = abortPromise ? await Promise.race([reqPromise, abortPromise]) : await reqPromise;
    const status = typeof nativeRes.status === 'number' ? nativeRes.status : 0;
    const ok = status >= 200 && status < 300;
    const text =
      typeof nativeRes.data === 'string'
        ? nativeRes.data
        : nativeRes.data === undefined || nativeRes.data === null
          ? ''
          : JSON.stringify(nativeRes.data);

    return {
      ok,
      status,
      text,
      headers: normalizeHeaders(nativeRes.headers),
      usedNativeFallback: true,
    };
  } finally {
    if (init.signal) {
      init.signal.removeEventListener('abort', onAbort);
    }
  }
}

/**
 * Performs a direct HTTP request returning text, trying standard `fetch()` first and
 * falling back to `CapacitorHttp.request(...)` on native Capacitor if CORS blocks `fetch()`.
 */
export async function requestTextDirect(
  url: string,
  init: DirectHttpRequestInit = {},
): Promise<DirectHttpTextResult> {
  if (init.signal?.aborted) {
    throw createAbortDomError();
  }

  const method = init.method ?? (init.body !== undefined ? 'POST' : 'GET');
  const headers = init.headers ? { ...init.headers } : undefined;
  const serializedBody =
    init.body === undefined
      ? undefined
      : typeof init.body === 'string'
        ? init.body
        : JSON.stringify(init.body);

  const { signal, cleanup } = createCombinedSignal(init.signal, init.timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      ...(headers ? { headers } : {}),
      ...(serializedBody !== undefined ? { body: serializedBody } : {}),
      ...(signal ? { signal } : {}),
    });
    const text = await res.text();
    return {
      ok: res.ok,
      status: res.status,
      text,
      headers: normalizeHeaders(res.headers),
      usedNativeFallback: false,
    };
  } catch (err) {
    if (init.signal?.aborted || isAbortError(err)) {
      throw err;
    }
    if (isLikelyCorsOrNetworkFetchError(err) && supportsNativeCorsFallback()) {
      return requestViaCapacitorHttp(url, init, 'text');
    }
    throw err;
  } finally {
    cleanup();
  }
}

/**
 * Performs a direct HTTP request expecting JSON, trying standard `fetch()` first and
 * automatically falling back to `CapacitorHttp.request(...)` on native Capacitor if CORS blocks `fetch()`.
 */
export async function requestJsonDirect<T = unknown>(
  url: string,
  init: DirectHttpRequestInit = {},
): Promise<DirectHttpJsonResult<T>> {
  const mergedHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init.headers ?? {}),
  };

  const textRes = await requestTextDirect(url, {
    ...init,
    headers: mergedHeaders,
  });

  let parsed: T | null = null;
  if (textRes.text.trim()) {
    try {
      parsed = JSON.parse(textRes.text) as T;
    } catch {
      parsed = null;
    }
  }

  return {
    ok: textRes.ok,
    status: textRes.status,
    data: parsed,
    rawText: textRes.text,
    headers: textRes.headers,
    usedNativeFallback: textRes.usedNativeFallback,
  };
}

/**
 * Initiates a streaming POST request via standard `fetch()` for true SSE `ReadableStream`.
 * If `fetch()` throws a CORS/network TypeError on native Capacitor where `CapacitorHttp` is available,
 * returns `{ kind: 'native-fallback-required', error }` so the caller can retry seamlessly using
 * non-streaming `requestJsonDirect` over `CapacitorHttp`.
 */
export async function streamPostDirect(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<DirectStreamPostResult> {
  if (signal?.aborted) {
    throw createAbortDomError();
  }

  const serializedBody = typeof body === 'string' ? body : JSON.stringify(body);
  const { signal: effectiveSignal, clearTimeoutOnly, cleanup } = createCombinedSignal(
    signal,
    timeoutMs,
  );

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: serializedBody,
      ...(effectiveSignal ? { signal: effectiveSignal } : {}),
    });
    // Cancel only the connection-setup timer once headers arrive; keep external abort signal
    // wired so the user can still cancel mid-stream.
    clearTimeoutOnly();
    return { kind: 'stream', response };
  } catch (err) {
    cleanup();
    if (signal?.aborted || isAbortError(err)) {
      throw err;
    }
    if (isLikelyCorsOrNetworkFetchError(err) && supportsNativeCorsFallback()) {
      return {
        kind: 'native-fallback-required',
        error: err instanceof Error ? err : new Error(String(err)),
      };
    }
    throw err;
  }
}

export interface FetchUrlTextDirectInit {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function isAbortSignalLike(value: unknown): value is AbortSignal {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    'aborted' in (value as Record<string, unknown>) &&
    typeof (value as AbortSignal).addEventListener === 'function'
  );
}

/**
 * Fetches arbitrary web URL text (webpages, `llms.txt`, GitHub raw/API) with transparent
 * CapacitorHttp CORS fallback on Android APK. Directly assignable to `localImport.ts`'s `WebFetchTextFn`.
 */
export async function fetchUrlTextDirect(
  url: string,
  signalOrInit?: AbortSignal | FetchUrlTextDirectInit,
  timeoutMs = 20_000,
): Promise<string> {
  let signal: AbortSignal | undefined;
  let customHeaders: Record<string, string> | undefined;
  let effectiveTimeoutMs = timeoutMs;

  if (isAbortSignalLike(signalOrInit)) {
    signal = signalOrInit;
  } else if (signalOrInit && typeof signalOrInit === 'object') {
    signal = signalOrInit.signal;
    customHeaders = signalOrInit.headers;
    if (typeof signalOrInit.timeoutMs === 'number') {
      effectiveTimeoutMs = signalOrInit.timeoutMs;
    }
  }

  const hasExplicitAccept = Boolean(
    customHeaders &&
      Object.keys(customHeaders).some((k) => k.toLowerCase() === 'accept'),
  );
  const headers: Record<string, string> = {
    ...(hasExplicitAccept
      ? {}
      : { Accept: 'text/html, text/markdown, text/plain, application/json, */*' }),
    ...(customHeaders ?? {}),
  };

  const res = await requestTextDirect(url, {
    method: 'GET',
    headers,
    signal,
    timeoutMs: effectiveTimeoutMs,
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return res.text;
}

export const DirectHttpTransport = {
  supportsNativeCorsFallback,
  requestJson: requestJsonDirect,
  requestText: requestTextDirect,
  streamPost: streamPostDirect,
  fetchText: fetchUrlTextDirect,
  fetchUrlTextDirect,
} as const;
