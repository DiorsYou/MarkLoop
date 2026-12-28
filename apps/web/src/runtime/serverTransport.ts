import type {
  ContextBudgetSnapshot,
  HarnessTraceEvent,
} from '@learning-os/shared';
import { getStoredLocale, tOs } from '../lib/i18nCore';
import type { OsMessageKey } from '../locales/os.zh-CN';
import type { AgentStreamHandlers, ReferenceFileItem } from './types';

const API_BASE = '/api';

export const REMOTE_TOKEN_STORAGE_KEY = 'markloop-remote-token';
export const SERVER_URL_STORAGE_KEY = 'markloop-server-url';
export const AUTH_REQUIRED_EVENT = 'markloop:auth-required';
export const OUTBOX_CHANGED_EVENT = 'markloop:outbox-changed';

export function tApi(key: OsMessageKey, vars?: Record<string, string | number>): string {
  return tOs(getStoredLocale(), key, vars);
}

export function normalizeServerBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const cleanedPath = parsed.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
    return `${parsed.origin}${cleanedPath}`;
  } catch {
    return '';
  }
}

export function getStoredServerBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeServerBaseUrl(localStorage.getItem(SERVER_URL_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function setStoredServerBaseUrl(url: string | null): string {
  const normalized = url ? normalizeServerBaseUrl(url) : '';
  if (typeof window === 'undefined') return normalized;
  try {
    if (normalized) {
      localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
    } else {
      localStorage.removeItem(SERVER_URL_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
  return normalized;
}

export function buildApiUrl(path: string, baseOverride?: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base =
    baseOverride !== undefined
      ? normalizeServerBaseUrl(baseOverride)
      : getStoredServerBaseUrl();
  return base ? `${base}${API_BASE}${normalizedPath}` : `${API_BASE}${normalizedPath}`;
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network request failed') ||
      msg.includes('load failed') ||
      msg.includes('fetch failed') ||
      msg.includes('offline')
    );
  }
  return false;
}

export function notifyOutboxChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OUTBOX_CHANGED_EVENT));
}

export function getStoredRemoteToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(REMOTE_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredRemoteToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim()) {
      localStorage.setItem(REMOTE_TOKEN_STORAGE_KEY, token.trim());
    } else {
      localStorage.removeItem(REMOTE_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function withAuthHeaders(headers?: HeadersInit, tokenOverride?: string): Headers {
  const out = new Headers(headers);
  const token =
    tokenOverride !== undefined ? tokenOverride.trim() : getStoredRemoteToken();
  if (token && !out.has('X-MarkLoop-Token')) {
    out.set('X-MarkLoop-Token', token);
  }
  return out;
}

export function notifyAuthRequired(message: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(AUTH_REQUIRED_EVENT, {
      detail: { message },
    }),
  );
}

export function getServerReferenceRawUrl(
  pluginId: string,
  refName: string,
  baseOverride?: string,
  tokenOverride?: string,
): string {
  const base = buildApiUrl(
    `/plugins/${encodeURIComponent(pluginId)}/references/raw?name=${encodeURIComponent(refName)}`,
    baseOverride,
  );
  const token =
    tokenOverride !== undefined ? tokenOverride.trim() : getStoredRemoteToken();
  return token ? `${base}&token=${encodeURIComponent(token)}` : base;
}

export function getServerVideoFrameUrl(
  pluginId: string,
  cardId: string,
  assetId: string,
  baseOverride?: string,
  tokenOverride?: string,
): string {
  const base = buildApiUrl(
    `/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/frames/${encodeURIComponent(assetId)}`,
    baseOverride,
  );
  const token =
    tokenOverride !== undefined ? tokenOverride.trim() : getStoredRemoteToken();
  return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = withAuthHeaders(init?.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(buildApiUrl(path), {
    ...init,
    headers,
  });

  const text = await res.text();
  let parsed: unknown = null;
  let jsonParseFailed = false;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
      jsonParseFailed = true;
    }
  }

  if (res.status === 401) {
    const authFlag =
      typeof parsed === 'object' &&
      parsed !== null &&
      'authRequired' in parsed &&
      Boolean((parsed as { authRequired?: unknown }).authRequired);
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : tApi('api.authRequiredDefault');
    if (authFlag || path !== '/auth/verify') {
      notifyAuthRequired(errMsg);
    }
    throw new Error(errMsg);
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : typeof parsed === 'object' && parsed !== null && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : tApi('api.requestFailed', { status: res.status });
    throw new Error(errMsg);
  }

  if (jsonParseFailed) {
    const trimmedLower = text.trimStart().toLowerCase();
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const looksHtml =
      trimmedLower.startsWith('<!doctype') ||
      trimmedLower.startsWith('<html') ||
      contentType.includes('text/html');
    throw new Error(
      looksHtml ? tApi('api.htmlFallbackError') : tApi('api.invalidJsonError'),
    );
  }

  return parsed as T;
}

export async function requestMultipartJson<T>(
  path: string,
  form: FormData,
): Promise<T> {
  const res = await fetch(buildApiUrl(path), {
    method: 'POST',
    headers: withAuthHeaders(),
    body: form,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (res.status === 401) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : tApi('api.authRequiredDefault');
    notifyAuthRequired(errMsg);
    throw new Error(errMsg);
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed !== null && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : typeof parsed === 'object' && parsed !== null && 'message' in parsed
          ? String((parsed as { message: unknown }).message)
          : tApi('api.uploadReferenceFailed', { status: res.status });
    throw new Error(errMsg);
  }

  return parsed as T;
}

export function unwrapArray<T>(data: unknown, keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    for (const key of keys) {
      const val = (data as Record<string, unknown>)[key];
      if (Array.isArray(val)) return val as T[];
    }
  }
  return [];
}

export function unwrapObject<T>(data: unknown, key: string): T {
  if (data && typeof data === 'object' && key in data) {
    const val = (data as Record<string, unknown>)[key];
    if (val && typeof val === 'object') return val as T;
  }
  return data as T;
}

export function normalizeReferenceFile(
  raw: Record<string, unknown>,
  pluginId: string,
): ReferenceFileItem {
  const name =
    typeof raw.name === 'string' && raw.name
      ? raw.name
      : typeof raw.filename === 'string'
        ? raw.filename
        : 'reference';
  const filename =
    typeof raw.filename === 'string' && raw.filename ? raw.filename : name;
  const size =
    typeof raw.size === 'number'
      ? raw.size
      : typeof raw.sizeBytes === 'number'
        ? raw.sizeBytes
        : 0;
  const sizeBytes = typeof raw.sizeBytes === 'number' ? raw.sizeBytes : size;
  const ext =
    typeof raw.ext === 'string'
      ? raw.ext
      : name.includes('.')
        ? `.${name.split('.').pop()?.toLowerCase() ?? ''}`
        : '';
  const source: 'uploaded' | 'linked' | 'web' | undefined =
    raw.source === 'linked'
      ? 'linked'
      : raw.source === 'web'
        ? 'web'
        : raw.source === 'uploaded'
          ? 'uploaded'
          : undefined;
  const sourceKind: 'webpage' | 'llms-txt' | 'github' | undefined =
    raw.sourceKind === 'webpage' ||
    raw.sourceKind === 'llms-txt' ||
    raw.sourceKind === 'github'
      ? raw.sourceKind
      : undefined;
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const modifiedAt =
    typeof raw.modifiedAt === 'string'
      ? raw.modifiedAt
      : typeof raw.uploadedAt === 'string'
        ? raw.uploadedAt
        : undefined;
  const uploadedAt =
    typeof raw.uploadedAt === 'string'
      ? raw.uploadedAt
      : (modifiedAt ?? '');
  const id =
    typeof raw.id === 'string' && raw.id
      ? raw.id
      : `${source ?? 'ref'}:${typeof raw.linkId === 'string' ? raw.linkId : ''}:${name}`;

  return {
    id,
    pluginId: typeof raw.pluginId === 'string' ? raw.pluginId : pluginId,
    name,
    filename,
    ext,
    size,
    sizeBytes,
    source,
    sourceUrl: typeof raw.sourceUrl === 'string' ? raw.sourceUrl : undefined,
    sourceKind,
    enabled,
    localPath: typeof raw.localPath === 'string' ? raw.localPath : undefined,
    linkId: typeof raw.linkId === 'string' ? raw.linkId : undefined,
    modifiedAt,
    uploadedAt,
  };
}

export function normalizeReferencesList(
  raw: unknown,
  pluginId: string,
): ReferenceFileItem[] {
  const arr = unwrapArray<Record<string, unknown>>(raw, ['files', 'references', 'items']);
  return arr.map((item) => normalizeReferenceFile(item, pluginId));
}

function dispatchSseBlock(rawBlock: string, handlers: AgentStreamHandlers): void {
  const lines = rawBlock.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }

  if (dataLines.length === 0) return;

  const dataStr = dataLines.join('\n');
  let parsed: unknown = dataStr;
  try {
    parsed = JSON.parse(dataStr);
  } catch {
    parsed = dataStr;
  }

  switch (eventName) {
    case 'trace':
      handlers.onTrace?.(parsed as HarnessTraceEvent);
      break;
    case 'budget':
      handlers.onBudget?.(parsed as ContextBudgetSnapshot);
      break;
    case 'reasoning_delta': {
      let delta = '';
      if (typeof parsed === 'string') {
        delta = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.delta === 'string') delta = obj.delta;
        else if (typeof obj.text === 'string') delta = obj.text;
        else if (typeof obj.content === 'string') delta = obj.content;
      }
      if (delta) handlers.onReasoningDelta?.(delta);
      break;
    }
    case 'text_delta': {
      let delta = '';
      if (typeof parsed === 'string') {
        delta = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.delta === 'string') delta = obj.delta;
        else if (typeof obj.text === 'string') delta = obj.text;
        else if (typeof obj.content === 'string') delta = obj.content;
      }
      if (delta) handlers.onTextDelta?.(delta);
      break;
    }
    case 'state_patch':
      handlers.onStatePatch?.(
        parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
      );
      break;
    case 'done':
      handlers.onDone?.(
        parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
      );
      break;
    case 'error': {
      const message =
        typeof parsed === 'string'
          ? parsed
          : parsed && typeof parsed === 'object' && 'message' in parsed
            ? String((parsed as { message: unknown }).message)
            : parsed && typeof parsed === 'object' && 'error' in parsed
              ? String((parsed as { error: unknown }).error)
              : tApi('api.agentErrorDefault');
      handlers.onError?.({ message, raw: parsed });
      break;
    }
    case 'ping':
      break;
    default:
      break;
  }
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export async function streamSseEndpoint(
  path: string,
  body: unknown,
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;

  let res: Response;
  try {
    const headers = withAuthHeaders({
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    });
    res = await fetch(buildApiUrl(path), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    throw err;
  }

  if (signal?.aborted) return;

  if (res.status === 401) {
    const errText = await res.text().catch(() => '');
    let message = tApi('api.authRequiredDefault');
    if (errText) {
      try {
        const parsed = JSON.parse(errText) as { error?: string; message?: string };
        message = parsed.error ?? parsed.message ?? message;
      } catch {
        message = errText;
      }
    }
    notifyAuthRequired(message);
    handlers.onError?.({ message });
    return;
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let message = tApi('api.agentRequestFailed', { status: res.status });
    if (errText) {
      try {
        const parsed = JSON.parse(errText) as { error?: string; message?: string };
        message = parsed.error ?? parsed.message ?? message;
      } catch {
        message = errText;
      }
    }
    handlers.onError?.({ message });
    return;
  }

  if (!res.body) {
    handlers.onError?.({ message: tApi('api.streamBodyEmpty') });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done || signal?.aborted) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundaryIdx = buffer.indexOf('\n\n');
      while (boundaryIdx !== -1) {
        const block = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        if (block.trim() && !signal?.aborted) {
          dispatchSseBlock(block, handlers);
        }
        boundaryIdx = buffer.indexOf('\n\n');
      }
    }

    if (!signal?.aborted) {
      buffer += decoder.decode().replace(/\r\n/g, '\n');
      if (buffer.trim()) {
        dispatchSseBlock(buffer, handlers);
      }
    }
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) return;
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}
