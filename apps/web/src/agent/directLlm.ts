import {
  PROVIDER_DEFAULT_BASE_URLS,
  PROVIDER_DEFAULT_MODELS,
  buildProviderHeaders,
  lookupFallbackModelCapability,
  parseModelsWithCapabilities,
  type AppSettings,
  type ModelCapabilityInfo,
  type ModelEndpointConfig,
  type ProviderKind,
} from '@learning-os/shared';
import type { AvailableModelsResponse, TestSettingsResult } from '../lib/api';
import {
  isAbortError,
  requestJsonDirect,
  streamPostDirect,
} from './httpTransport';

export type DirectModelRole = 'primary' | 'reasoner' | 'vision';

export type DirectReasoningEffort = 'low' | 'medium' | 'high';

export interface ResolvedDirectEndpoint {
  provider: ProviderKind;
  apiKey: string;
  baseUrl: string;
  model: string;
  role: DirectModelRole;
  headers: Record<string, string>;
}

export interface DirectToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface DirectToolCall {
  id: string;
  name: string;
  argumentsJson: string;
  arguments: Record<string, unknown>;
}

export type DirectContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; dataUrl: string };

export type DirectChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | DirectContentPart[] }
  | { role: 'assistant'; content: string; toolCalls?: DirectToolCall[] }
  | { role: 'tool'; toolCallId: string; toolName: string; content: string };

export interface DirectStreamCallbacks {
  onTextDelta?: (delta: string) => void | Promise<void>;
  onReasoningDelta?: (delta: string) => void | Promise<void>;
  onToolCallStart?: (info: { id: string; name: string }) => void | Promise<void>;
}

export interface DirectChatCompletionParams {
  settings: AppSettings;
  role?: DirectModelRole;
  sessionId?: string;
  system?: string;
  messages: DirectChatMessage[];
  tools?: DirectToolDefinition[];
  maxTokens?: number;
  temperature?: number;
  reasoningEffort?: DirectReasoningEffort;
  signal?: AbortSignal;
  callbacks?: DirectStreamCallbacks;
  endpoint?: ResolvedDirectEndpoint;
  timeoutMs?: number;
}

export interface DirectChatCompletionResult {
  text: string;
  reasoning: string;
  toolCalls: DirectToolCall[];
  finishReason?: string;
  usedNativeFallback: boolean;
  aborted: boolean;
  provider: ProviderKind;
  model: string;
}

const FALLBACK_BASE_URLS: Partial<Record<ProviderKind, string>> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  anthropic: 'https://api.anthropic.com',
  google: 'https://generativelanguage.googleapis.com',
};

function getDefaultBaseUrl(provider: ProviderKind): string {
  return PROVIDER_DEFAULT_BASE_URLS[provider] || FALLBACK_BASE_URLS[provider] || '';
}

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function resolveAnthropicApiBase(baseUrl: string): string {
  const cleaned = stripTrailingSlash(baseUrl || 'https://api.anthropic.com');
  if (cleaned === 'https://api.anthropic.com') {
    return 'https://api.anthropic.com/v1';
  }
  return cleaned;
}

function resolveGoogleApiBase(baseUrl: string): string {
  const cleaned = stripTrailingSlash(baseUrl || 'https://generativelanguage.googleapis.com');
  if (cleaned === 'https://generativelanguage.googleapis.com') {
    return 'https://generativelanguage.googleapis.com/v1beta';
  }
  return cleaned;
}

function getEffectiveRoleConfig(
  settings: AppSettings,
  role: DirectModelRole,
  useSeparateSlot = false,
): { cfg: ModelEndpointConfig & { enabled?: boolean }; effectiveRole: DirectModelRole } | null {
  if (role === 'vision') {
    if (!settings.vision?.enabled) return null;
    return { cfg: settings.vision, effectiveRole: 'vision' };
  }

  if (role === 'reasoner') {
    const cfg = settings.reasoner;
    const separateActive =
      Boolean(cfg) &&
      (useSeparateSlot || (cfg.enabled === true && Boolean(cfg.model?.trim())));

    if (!separateActive) {
      return settings.primary ? { cfg: settings.primary, effectiveRole: 'primary' } : null;
    }

    const sameProviderAsPrimary = cfg.provider === settings.primary.provider;
    return {
      cfg: {
        ...cfg,
        apiKey:
          cfg.apiKey?.trim() || (sameProviderAsPrimary ? settings.primary.apiKey?.trim() ?? '' : ''),
        baseUrl:
          cfg.baseUrl?.trim() || (sameProviderAsPrimary ? settings.primary.baseUrl?.trim() ?? '' : ''),
      },
      effectiveRole: 'reasoner',
    };
  }

  return settings.primary ? { cfg: settings.primary, effectiveRole: 'primary' } : null;
}

export function doesDirectPrimarySupportVision(settings: AppSettings): boolean {
  if (typeof settings.primarySupportsVision === 'boolean') {
    return settings.primarySupportsVision;
  }
  const modelName = settings.primary?.model?.trim() || '';
  if (!modelName) return false;
  return Boolean(lookupFallbackModelCapability(modelName).supportsVision);
}

/**
 * Resolves credentials, normalized baseUrl, model name, and extra gateway headers
 * for the requested role (`primary` | `reasoner` | `vision`).
 */
export function resolveDirectEndpoint(
  settings: AppSettings,
  role: DirectModelRole = 'primary',
  options: { sessionId?: string; useSeparateSlot?: boolean } = {},
): ResolvedDirectEndpoint | null {
  const resolvedCfg = getEffectiveRoleConfig(settings, role, Boolean(options.useSeparateSlot));
  if (!resolvedCfg) return null;

  const { cfg, effectiveRole } = resolvedCfg;
  const provider = cfg.provider;
  const apiKey = cfg.apiKey?.trim() ?? '';
  const baseUrl = stripTrailingSlash(cfg.baseUrl?.trim() || getDefaultBaseUrl(provider));
  const model = cfg.model?.trim() || PROVIDER_DEFAULT_MODELS[provider][effectiveRole];

  if (provider !== 'ollama' && !apiKey) {
    return null;
  }
  if (provider === 'openai-compatible' && !baseUrl) {
    return null;
  }

  const extraHeaders = buildProviderHeaders(baseUrl, options.sessionId) ?? {};
  return {
    provider,
    apiKey,
    baseUrl,
    model,
    role: effectiveRole,
    headers: extraHeaders,
  };
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return {};
  }
}

function parseDataUrl(
  dataUrl: string,
): { kind: 'base64'; mimeType: string; data: string } | { kind: 'url'; url: string } {
  const trimmed = dataUrl.trim();
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(trimmed);
  if (match) {
    return {
      kind: 'base64',
      mimeType: match[1],
      data: match[2].replace(/\s+/g, ''),
    };
  }
  return { kind: 'url', url: trimmed };
}

function extractApiErrorMessage(status: number, rawText: string, parsed?: unknown): string {
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (obj.error && typeof obj.error === 'object') {
      const errObj = obj.error as Record<string, unknown>;
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        return `HTTP ${status}: ${errObj.message.trim()}`;
      }
    }
    if (typeof obj.error === 'string' && obj.error.trim()) {
      return `HTTP ${status}: ${obj.error.trim()}`;
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      return `HTTP ${status}: ${obj.message.trim()}`;
    }
  }
  if (rawText.trim()) {
    try {
      const json: unknown = JSON.parse(rawText);
      if (json && typeof json === 'object') {
        return extractApiErrorMessage(status, '', json);
      }
    } catch {
      // ignore non-JSON body
    }
    return `HTTP ${status}: ${rawText.trim().slice(0, 280)}`;
  }
  return `HTTP ${status}`;
}

function isReasoningOptionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('reasoning_effort') ||
    msg.includes('thinking') ||
    msg.includes('unsupported') ||
    msg.includes('unknown field') ||
    msg.includes('invalid parameter') ||
    msg.includes('http 400') ||
    msg.includes('http 422')
  );
}

/**
 * Iterates Server-Sent Events blocks (`event` + `data`) from a streaming `Response`.
 */
async function consumeSseResponse(
  response: Response,
  signal: AbortSignal | undefined,
  onEvent: (eventName: string, data: string) => void | Promise<void>,
): Promise<{ aborted: boolean }> {
  if (!response.body) {
    const fallbackText = await response.text().catch(() => '');
    if (fallbackText.trim()) {
      await onEvent('message', fallbackText);
    }
    return { aborted: Boolean(signal?.aborted) };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const dispatchBlock = async (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        const val = line.slice(5);
        dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
      }
    }
    if (dataLines.length === 0) return;
    await onEvent(eventName, dataLines.join('\n'));
  };

  try {
    while (true) {
      if (signal?.aborted) return { aborted: true };
      const { value, done } = await reader.read();
      if (done || signal?.aborted) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundaryIdx = buffer.indexOf('\n\n');
      while (boundaryIdx !== -1) {
        const block = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        if (block.trim() && !signal?.aborted) {
          await dispatchBlock(block);
        }
        boundaryIdx = buffer.indexOf('\n\n');
      }
    }

    if (!signal?.aborted) {
      buffer += decoder.decode().replace(/\r\n/g, '\n');
      if (buffer.trim()) {
        await dispatchBlock(buffer);
      }
    }

    return { aborted: Boolean(signal?.aborted) };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      return { aborted: true };
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// OpenAI / DeepSeek / Ollama / OpenAI-Compatible Wire Adapter
// ---------------------------------------------------------------------------

function buildOpenAiMessages(
  system: string | undefined,
  messages: DirectChatMessage[],
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (system?.trim()) {
    out.push({ role: 'system', content: system });
  }

  for (const msg of messages) {
    if (msg.role === 'system') {
      out.push({ role: 'system', content: msg.content });
      continue;
    }

    if (msg.role === 'user') {
      if (typeof msg.content === 'string') {
        out.push({ role: 'user', content: msg.content });
      } else {
        const parts = msg.content.map((part) => {
          if (part.type === 'text') {
            return { type: 'text', text: part.text };
          }
          return {
            type: 'image_url',
            image_url: { url: part.dataUrl },
          };
        });
        out.push({ role: 'user', content: parts });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        out.push({
          role: 'assistant',
          content: msg.content || null,
          tool_calls: msg.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: tc.argumentsJson || JSON.stringify(tc.arguments ?? {}),
            },
          })),
        });
      } else {
        out.push({ role: 'assistant', content: msg.content });
      }
      continue;
    }

    if (msg.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: msg.toolCallId,
        content: msg.content,
      });
    }
  }

  return out;
}

async function emitOpenAiJsonResponse(
  data: Record<string, unknown>,
  callbacks?: DirectStreamCallbacks,
): Promise<{
  text: string;
  reasoning: string;
  toolCalls: DirectToolCall[];
  finishReason?: string;
}> {
  const choices = Array.isArray(data.choices) ? (data.choices as Array<Record<string, unknown>>) : [];
  const first = choices[0] ?? {};
  const message = (first.message && typeof first.message === 'object'
    ? first.message
    : {}) as Record<string, unknown>;

  const reasoning =
    typeof message.reasoning_content === 'string'
      ? message.reasoning_content
      : typeof message.reasoning === 'string'
        ? message.reasoning
        : '';

  if (reasoning) {
    await callbacks?.onReasoningDelta?.(reasoning);
  }

  const text = typeof message.content === 'string' ? message.content : '';
  if (text) {
    await callbacks?.onTextDelta?.(text);
  }

  const toolCalls: DirectToolCall[] = [];
  if (Array.isArray(message.tool_calls)) {
    for (let i = 0; i < message.tool_calls.length; i += 1) {
      const rawTc = message.tool_calls[i] as Record<string, unknown>;
      const fn = (rawTc.function && typeof rawTc.function === 'object'
        ? rawTc.function
        : {}) as Record<string, unknown>;
      const name = typeof fn.name === 'string' ? fn.name.trim() : '';
      if (!name) continue;
      const id =
        typeof rawTc.id === 'string' && rawTc.id.trim()
          ? rawTc.id.trim()
          : `call_${Date.now().toString(36)}_${i}`;
      const argumentsJson =
        typeof fn.arguments === 'string'
          ? fn.arguments
          : fn.arguments && typeof fn.arguments === 'object'
            ? JSON.stringify(fn.arguments)
            : '{}';
      await callbacks?.onToolCallStart?.({ id, name });
      toolCalls.push({
        id,
        name,
        argumentsJson,
        arguments: safeParseJsonObject(argumentsJson),
      });
    }
  }

  const finishReason =
    typeof first.finish_reason === 'string' ? first.finish_reason : undefined;
  return { text, reasoning, toolCalls, finishReason };
}

async function runOpenAiCompatibleCompletion(
  endpoint: ResolvedDirectEndpoint,
  params: DirectChatCompletionParams,
  allowStream: boolean,
  includeReasoningOption: boolean,
): Promise<DirectChatCompletionResult> {
  const url = `${endpoint.baseUrl}/chat/completions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: allowStream ? 'text/event-stream' : 'application/json',
    Authorization: `Bearer ${endpoint.apiKey || 'ollama'}`,
    ...endpoint.headers,
  };

  const supportsTools =
    !endpoint.model.toLowerCase().includes('reasoner') &&
    Boolean(params.tools && params.tools.length > 0);

  const buildPayload = (stream: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model: endpoint.model,
      messages: buildOpenAiMessages(params.system, params.messages),
      stream,
    };
    if (params.maxTokens !== undefined) {
      body.max_tokens = params.maxTokens;
    }
    if (params.temperature !== undefined) {
      body.temperature = params.temperature;
    }
    if (supportsTools && params.tools) {
      body.tools = params.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        },
      }));
    }
    if (includeReasoningOption && params.reasoningEffort) {
      body.reasoning_effort = params.reasoningEffort;
    }
    return body;
  };

  const runNonStreamingFallback = async (): Promise<DirectChatCompletionResult> => {
    const res = await requestJsonDirect<Record<string, unknown>>(url, {
      method: 'POST',
      headers: { ...headers, Accept: 'application/json' },
      body: buildPayload(false),
      signal: params.signal,
      timeoutMs: params.timeoutMs ?? 90_000,
    });
    if (!res.ok) {
      throw new Error(extractApiErrorMessage(res.status, res.rawText, res.data));
    }
    const parsed = await emitOpenAiJsonResponse(res.data ?? {}, params.callbacks);
    return {
      ...parsed,
      usedNativeFallback: res.usedNativeFallback,
      aborted: Boolean(params.signal?.aborted),
      provider: endpoint.provider,
      model: endpoint.model,
    };
  };

  if (!allowStream) {
    return runNonStreamingFallback();
  }

  const streamAttempt = await streamPostDirect(
    url,
    headers,
    buildPayload(true),
    params.signal,
    params.timeoutMs ?? 45_000,
  );

  if (streamAttempt.kind === 'native-fallback-required') {
    return runNonStreamingFallback();
  }

  const response = streamAttempt.response;
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(extractApiErrorMessage(response.status, errText));
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = await emitOpenAiJsonResponse(json, params.callbacks);
    return {
      ...parsed,
      usedNativeFallback: false,
      aborted: Boolean(params.signal?.aborted),
      provider: endpoint.provider,
      model: endpoint.model,
    };
  }

  let text = '';
  let reasoning = '';
  let finishReason: string | undefined;
  const toolAcc = new Map<
    number,
    { id: string; name: string; argumentsJson: string; started: boolean }
  >();

  const { aborted } = await consumeSseResponse(response, params.signal, async (_evt, data) => {
    const trimmed = data.trim();
    if (!trimmed || trimmed === '[DONE]') return;

    let chunk: Record<string, unknown>;
    try {
      chunk = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    if (chunk.error) {
      throw new Error(extractApiErrorMessage(500, '', chunk));
    }

    const choices = Array.isArray(chunk.choices)
      ? (chunk.choices as Array<Record<string, unknown>>)
      : [];
    const choice = choices[0];
    if (!choice) return;

    if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
      finishReason = choice.finish_reason;
    }

    const delta = (
      choice.delta && typeof choice.delta === 'object'
        ? choice.delta
        : choice.message && typeof choice.message === 'object'
          ? choice.message
          : null
    ) as Record<string, unknown> | null;
    if (!delta) return;

    const reasoningDelta =
      typeof delta.reasoning_content === 'string'
        ? delta.reasoning_content
        : typeof delta.reasoning === 'string'
          ? delta.reasoning
          : '';
    if (reasoningDelta) {
      reasoning += reasoningDelta;
      await params.callbacks?.onReasoningDelta?.(reasoningDelta);
    }

    if (typeof delta.content === 'string' && delta.content) {
      text += delta.content;
      await params.callbacks?.onTextDelta?.(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (let i = 0; i < delta.tool_calls.length; i += 1) {
        const rawTc = delta.tool_calls[i] as Record<string, unknown>;
        const idx = typeof rawTc.index === 'number' ? rawTc.index : i;
        let slot = toolAcc.get(idx);
        const incomingId = typeof rawTc.id === 'string' && rawTc.id.trim() ? rawTc.id.trim() : '';
        if (!slot) {
          slot = {
            id: incomingId,
            name: '',
            argumentsJson: '',
            started: false,
          };
          toolAcc.set(idx, slot);
        } else if (incomingId && !slot.id) {
          slot.id = incomingId;
        }

        const fn = (rawTc.function && typeof rawTc.function === 'object'
          ? rawTc.function
          : null) as Record<string, unknown> | null;
        if (fn) {
          if (typeof fn.name === 'string' && fn.name) {
            slot.name += fn.name;
          }
          if (typeof fn.arguments === 'string' && fn.arguments) {
            slot.argumentsJson += fn.arguments;
          }
        }

        if (!slot.started && slot.id && slot.name.trim()) {
          slot.started = true;
          await params.callbacks?.onToolCallStart?.({ id: slot.id, name: slot.name.trim() });
        }
      }
    }
  });

  const toolCalls: DirectToolCall[] = Array.from(toolAcc.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([idx, slot]) => ({
      id: slot.id || `call_${Date.now().toString(36)}_${idx}`,
      name: slot.name.trim(),
      argumentsJson: slot.argumentsJson || '{}',
      arguments: safeParseJsonObject(slot.argumentsJson || '{}'),
    }))
    .filter((tc) => tc.name.length > 0);

  return {
    text,
    reasoning,
    toolCalls,
    finishReason,
    usedNativeFallback: false,
    aborted,
    provider: endpoint.provider,
    model: endpoint.model,
  };
}

// ---------------------------------------------------------------------------
// Anthropic Messages Wire Adapter
// ---------------------------------------------------------------------------

function buildAnthropicMessages(
  messages: DirectChatMessage[],
): Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> {
  const out: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];

  const pushBlocks = (role: 'user' | 'assistant', blocks: Array<Record<string, unknown>>) => {
    if (blocks.length === 0) return;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.content.push(...blocks);
    } else {
      out.push({ role, content: [...blocks] });
    }
  };

  for (const msg of messages) {
    if (msg.role === 'system') continue;

    if (msg.role === 'user') {
      if (typeof msg.content === 'string') {
        if (msg.content) {
          pushBlocks('user', [{ type: 'text', text: msg.content }]);
        }
      } else {
        const blocks: Array<Record<string, unknown>> = [];
        for (const part of msg.content) {
          if (part.type === 'text') {
            if (part.text) blocks.push({ type: 'text', text: part.text });
          } else {
            const parsed = parseDataUrl(part.dataUrl);
            if (parsed.kind === 'base64') {
              blocks.push({
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: parsed.mimeType,
                  data: parsed.data,
                },
              });
            } else {
              blocks.push({
                type: 'image',
                source: { type: 'url', url: parsed.url },
              });
            }
          }
        }
        pushBlocks('user', blocks);
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: tc.arguments ?? {},
          });
        }
      }
      pushBlocks('assistant', blocks);
      continue;
    }

    if (msg.role === 'tool') {
      pushBlocks('user', [
        {
          type: 'tool_result',
          tool_use_id: msg.toolCallId,
          content: msg.content,
        },
      ]);
    }
  }

  if (out.length > 0 && out[0].role === 'assistant') {
    out.unshift({ role: 'user', content: [{ type: 'text', text: '(conversation context)' }] });
  }

  return out;
}

async function emitAnthropicJsonResponse(
  data: Record<string, unknown>,
  callbacks?: DirectStreamCallbacks,
): Promise<{
  text: string;
  reasoning: string;
  toolCalls: DirectToolCall[];
  finishReason?: string;
}> {
  let text = '';
  let reasoning = '';
  const toolCalls: DirectToolCall[] = [];
  const blocks = Array.isArray(data.content)
    ? (data.content as Array<Record<string, unknown>>)
    : [];

  for (const block of blocks) {
    if (block.type === 'thinking' && typeof block.thinking === 'string') {
      reasoning += block.thinking;
      await callbacks?.onReasoningDelta?.(block.thinking);
    } else if (block.type === 'text' && typeof block.text === 'string') {
      text += block.text;
      await callbacks?.onTextDelta?.(block.text);
    } else if (block.type === 'tool_use' && typeof block.name === 'string') {
      const id =
        typeof block.id === 'string' && block.id.trim()
          ? block.id.trim()
          : `toolu_${Date.now().toString(36)}_${toolCalls.length}`;
      const inputObj =
        block.input && typeof block.input === 'object' && !Array.isArray(block.input)
          ? (block.input as Record<string, unknown>)
          : {};
      await callbacks?.onToolCallStart?.({ id, name: block.name });
      toolCalls.push({
        id,
        name: block.name,
        argumentsJson: JSON.stringify(inputObj),
        arguments: inputObj,
      });
    }
  }

  const finishReason = typeof data.stop_reason === 'string' ? data.stop_reason : undefined;
  return { text, reasoning, toolCalls, finishReason };
}

async function runAnthropicCompletion(
  endpoint: ResolvedDirectEndpoint,
  params: DirectChatCompletionParams,
  allowStream: boolean,
  includeReasoningOption: boolean,
): Promise<DirectChatCompletionResult> {
  const effectiveBase = resolveAnthropicApiBase(endpoint.baseUrl);
  const url = `${effectiveBase}/messages`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: allowStream ? 'text/event-stream' : 'application/json',
    'x-api-key': endpoint.apiKey,
    'anthropic-version': '2023-06-01',
    'anthropic-dangerous-direct-browser-access': 'true',
    ...endpoint.headers,
  };

  const supportsThinking = /claude[-_.]?(3[.-]7|4|sonnet-4|opus-4|haiku-4)/i.test(endpoint.model);
  const enableThinking =
    includeReasoningOption &&
    supportsThinking &&
    (params.reasoningEffort === 'medium' || params.reasoningEffort === 'high');
  const thinkingBudget = params.reasoningEffort === 'high' ? 8192 : 2048;

  const baseMaxTokens = params.maxTokens ?? 4096;
  const effectiveMaxTokens = enableThinking
    ? Math.max(baseMaxTokens, thinkingBudget + 2048)
    : baseMaxTokens;

  const buildPayload = (stream: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model: endpoint.model,
      max_tokens: effectiveMaxTokens,
      messages: buildAnthropicMessages(params.messages),
      stream,
    };
    if (params.system?.trim()) {
      body.system = params.system;
    }
    if (params.temperature !== undefined && !enableThinking) {
      body.temperature = params.temperature;
    }
    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }
    if (enableThinking) {
      body.thinking = {
        type: 'enabled',
        budget_tokens: thinkingBudget,
      };
    }
    return body;
  };

  const runNonStreamingFallback = async (): Promise<DirectChatCompletionResult> => {
    const res = await requestJsonDirect<Record<string, unknown>>(url, {
      method: 'POST',
      headers: { ...headers, Accept: 'application/json' },
      body: buildPayload(false),
      signal: params.signal,
      timeoutMs: params.timeoutMs ?? 90_000,
    });
    if (!res.ok) {
      throw new Error(extractApiErrorMessage(res.status, res.rawText, res.data));
    }
    const parsed = await emitAnthropicJsonResponse(res.data ?? {}, params.callbacks);
    return {
      ...parsed,
      usedNativeFallback: res.usedNativeFallback,
      aborted: Boolean(params.signal?.aborted),
      provider: endpoint.provider,
      model: endpoint.model,
    };
  };

  if (!allowStream) {
    return runNonStreamingFallback();
  }

  const streamAttempt = await streamPostDirect(
    url,
    headers,
    buildPayload(true),
    params.signal,
    params.timeoutMs ?? 45_000,
  );

  if (streamAttempt.kind === 'native-fallback-required') {
    return runNonStreamingFallback();
  }

  const response = streamAttempt.response;
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(extractApiErrorMessage(response.status, errText));
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = await emitAnthropicJsonResponse(json, params.callbacks);
    return {
      ...parsed,
      usedNativeFallback: false,
      aborted: Boolean(params.signal?.aborted),
      provider: endpoint.provider,
      model: endpoint.model,
    };
  }

  let text = '';
  let reasoning = '';
  let finishReason: string | undefined;
  const toolBlocks = new Map<number, { id: string; name: string; inputJson: string }>();

  const { aborted } = await consumeSseResponse(response, params.signal, async (eventName, data) => {
    const trimmed = data.trim();
    if (!trimmed) return;

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = typeof payload.type === 'string' ? payload.type : eventName;

    if (type === 'error') {
      throw new Error(extractApiErrorMessage(500, '', payload));
    }

    if (type === 'content_block_start') {
      const idx = typeof payload.index === 'number' ? payload.index : toolBlocks.size;
      const block = (payload.content_block && typeof payload.content_block === 'object'
        ? payload.content_block
        : null) as Record<string, unknown> | null;
      if (block && block.type === 'tool_use' && typeof block.name === 'string') {
        const id =
          typeof block.id === 'string' && block.id.trim()
            ? block.id.trim()
            : `toolu_${Date.now().toString(36)}_${idx}`;
        toolBlocks.set(idx, { id, name: block.name, inputJson: '' });
        await params.callbacks?.onToolCallStart?.({ id, name: block.name });
      }
      return;
    }

    if (type === 'content_block_delta') {
      const idx = typeof payload.index === 'number' ? payload.index : -1;
      const delta = (payload.delta && typeof payload.delta === 'object'
        ? payload.delta
        : null) as Record<string, unknown> | null;
      if (!delta) return;

      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        text += delta.text;
        await params.callbacks?.onTextDelta?.(delta.text);
      } else if (
        delta.type === 'thinking_delta' &&
        typeof delta.thinking === 'string' &&
        delta.thinking
      ) {
        reasoning += delta.thinking;
        await params.callbacks?.onReasoningDelta?.(delta.thinking);
      } else if (
        delta.type === 'input_json_delta' &&
        typeof delta.partial_json === 'string'
      ) {
        const slot = toolBlocks.get(idx);
        if (slot) {
          slot.inputJson += delta.partial_json;
        }
      }
      return;
    }

    if (type === 'message_delta') {
      const delta = (payload.delta && typeof payload.delta === 'object'
        ? payload.delta
        : null) as Record<string, unknown> | null;
      if (delta && typeof delta.stop_reason === 'string') {
        finishReason = delta.stop_reason;
      }
    }
  });

  const toolCalls: DirectToolCall[] = Array.from(toolBlocks.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, slot]) => ({
      id: slot.id,
      name: slot.name,
      argumentsJson: slot.inputJson || '{}',
      arguments: safeParseJsonObject(slot.inputJson || '{}'),
    }));

  return {
    text,
    reasoning,
    toolCalls,
    finishReason,
    usedNativeFallback: false,
    aborted,
    provider: endpoint.provider,
    model: endpoint.model,
  };
}

// ---------------------------------------------------------------------------
// Google Gemini Wire Adapter
// ---------------------------------------------------------------------------

function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'object', properties: {} };
  }
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  if (typeof src.type === 'string') {
    out.type = src.type;
  }
  if (typeof src.description === 'string') {
    out.description = src.description;
  }
  if (Array.isArray(src.enum)) {
    out.enum = src.enum.filter((v) => typeof v === 'string');
  }
  if (src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)) {
    const cleanProps: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src.properties as Record<string, unknown>)) {
      cleanProps[k] = sanitizeGeminiSchema(v);
    }
    out.properties = cleanProps;
  }
  if (Array.isArray(src.required)) {
    const req = src.required.filter((v): v is string => typeof v === 'string');
    if (req.length > 0) out.required = req;
  }
  if (src.items && typeof src.items === 'object') {
    out.items = sanitizeGeminiSchema(src.items);
  }
  return out;
}

function buildGeminiContents(
  messages: DirectChatMessage[],
): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  const out: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

  const pushParts = (role: 'user' | 'model', parts: Array<Record<string, unknown>>) => {
    if (parts.length === 0) return;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      out.push({ role, parts: [...parts] });
    }
  };

  for (const msg of messages) {
    if (msg.role === 'system') continue;

    if (msg.role === 'user') {
      if (typeof msg.content === 'string') {
        if (msg.content) pushParts('user', [{ text: msg.content }]);
      } else {
        const parts: Array<Record<string, unknown>> = [];
        for (const p of msg.content) {
          if (p.type === 'text') {
            if (p.text) parts.push({ text: p.text });
          } else {
            const parsed = parseDataUrl(p.dataUrl);
            if (parsed.kind === 'base64') {
              parts.push({
                inlineData: {
                  mimeType: parsed.mimeType,
                  data: parsed.data,
                },
              });
            } else {
              parts.push({ text: `[Image URL: ${parsed.url}]` });
            }
          }
        }
        pushParts('user', parts);
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content) {
        parts.push({ text: msg.content });
      }
      if (msg.toolCalls) {
        for (const tc of msg.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: tc.arguments ?? {},
            },
          });
        }
      }
      pushParts('model', parts);
      continue;
    }

    if (msg.role === 'tool') {
      let responseObj: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(msg.content);
        responseObj =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : { result: parsed };
      } catch {
        responseObj = { result: msg.content };
      }
      pushParts('user', [
        {
          functionResponse: {
            name: msg.toolName,
            response: responseObj,
          },
        },
      ]);
    }
  }

  if (out.length > 0 && out[0].role === 'model') {
    out.unshift({ role: 'user', parts: [{ text: '(conversation context)' }] });
  }

  return out;
}

async function processGeminiPayload(
  payload: Record<string, unknown>,
  acc: {
    text: string;
    reasoning: string;
    toolCalls: DirectToolCall[];
    finishReason?: string;
  },
  callbacks?: DirectStreamCallbacks,
): Promise<void> {
  if (payload.error) {
    throw new Error(extractApiErrorMessage(500, '', payload));
  }
  const candidates = Array.isArray(payload.candidates)
    ? (payload.candidates as Array<Record<string, unknown>>)
    : [];
  const first = candidates[0];
  if (!first) return;

  if (typeof first.finishReason === 'string' && first.finishReason) {
    acc.finishReason = first.finishReason;
  }

  const content = (first.content && typeof first.content === 'object'
    ? first.content
    : null) as Record<string, unknown> | null;
  const parts = content && Array.isArray(content.parts)
    ? (content.parts as Array<Record<string, unknown>>)
    : [];

  for (const part of parts) {
    if (part.thought === true && typeof part.text === 'string' && part.text) {
      acc.reasoning += part.text;
      await callbacks?.onReasoningDelta?.(part.text);
    } else if (typeof part.text === 'string' && part.text) {
      acc.text += part.text;
      await callbacks?.onTextDelta?.(part.text);
    }

    if (part.functionCall && typeof part.functionCall === 'object') {
      const fc = part.functionCall as Record<string, unknown>;
      const name = typeof fc.name === 'string' ? fc.name.trim() : '';
      if (!name) continue;
      const argsObj =
        fc.args && typeof fc.args === 'object' && !Array.isArray(fc.args)
          ? (fc.args as Record<string, unknown>)
          : {};
      const id = `call_gemini_${Date.now().toString(36)}_${acc.toolCalls.length}`;
      await callbacks?.onToolCallStart?.({ id, name });
      acc.toolCalls.push({
        id,
        name,
        argumentsJson: JSON.stringify(argsObj),
        arguments: argsObj,
      });
    }
  }
}

async function runGoogleGeminiCompletion(
  endpoint: ResolvedDirectEndpoint,
  params: DirectChatCompletionParams,
  allowStream: boolean,
): Promise<DirectChatCompletionResult> {
  const effectiveBase = resolveGoogleApiBase(endpoint.baseUrl);
  const cleanModel = endpoint.model.replace(/^models\//i, '');
  const streamUrl = `${effectiveBase}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(endpoint.apiKey)}`;
  const nonStreamUrl = `${effectiveBase}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(endpoint.apiKey)}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...endpoint.headers,
  };

  const payload: Record<string, unknown> = {
    contents: buildGeminiContents(params.messages),
  };
  if (params.system?.trim()) {
    payload.systemInstruction = {
      parts: [{ text: params.system }],
    };
  }
  if (params.tools && params.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: params.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: sanitizeGeminiSchema(t.parameters),
        })),
      },
    ];
  }
  const generationConfig: Record<string, unknown> = {};
  if (params.maxTokens !== undefined) generationConfig.maxOutputTokens = params.maxTokens;
  if (params.temperature !== undefined) generationConfig.temperature = params.temperature;
  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  const acc: {
    text: string;
    reasoning: string;
    toolCalls: DirectToolCall[];
    finishReason?: string;
  } = {
    text: '',
    reasoning: '',
    toolCalls: [],
  };

  const runNonStreamingFallback = async (): Promise<DirectChatCompletionResult> => {
    const res = await requestJsonDirect<Record<string, unknown>>(nonStreamUrl, {
      method: 'POST',
      headers: { ...headers, Accept: 'application/json' },
      body: payload,
      signal: params.signal,
      timeoutMs: params.timeoutMs ?? 90_000,
    });
    if (!res.ok) {
      throw new Error(extractApiErrorMessage(res.status, res.rawText, res.data));
    }
    if (res.data) {
      await processGeminiPayload(res.data, acc, params.callbacks);
    }
    return {
      ...acc,
      usedNativeFallback: res.usedNativeFallback,
      aborted: Boolean(params.signal?.aborted),
      provider: endpoint.provider,
      model: endpoint.model,
    };
  };

  if (!allowStream) {
    return runNonStreamingFallback();
  }

  const streamAttempt = await streamPostDirect(
    streamUrl,
    { ...headers, Accept: 'text/event-stream' },
    payload,
    params.signal,
    params.timeoutMs ?? 45_000,
  );

  if (streamAttempt.kind === 'native-fallback-required') {
    return runNonStreamingFallback();
  }

  const response = streamAttempt.response;
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(extractApiErrorMessage(response.status, errText));
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    await processGeminiPayload(json, acc, params.callbacks);
    return {
      ...acc,
      usedNativeFallback: false,
      aborted: Boolean(params.signal?.aborted),
      provider: endpoint.provider,
      model: endpoint.model,
    };
  }

  const { aborted } = await consumeSseResponse(response, params.signal, async (_evt, data) => {
    const trimmed = data.trim();
    if (!trimmed || trimmed === '[DONE]') return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    await processGeminiPayload(parsed, acc, params.callbacks);
  });

  return {
    ...acc,
    usedNativeFallback: false,
    aborted,
    provider: endpoint.provider,
    model: endpoint.model,
  };
}

// ---------------------------------------------------------------------------
// Public Multi-Provider Completion, Test & Discovery APIs
// ---------------------------------------------------------------------------

/**
 * Streams a chat completion directly from the configured provider (OpenAI-compatible,
 * DeepSeek, OpenAI, Anthropic, Google Gemini, or Ollama) with automatic non-streaming
 * `CapacitorHttp` fallback when native WebView CORS blocks `fetch()`.
 */
export async function streamDirectChatCompletion(
  params: DirectChatCompletionParams,
): Promise<DirectChatCompletionResult> {
  const endpoint =
    params.endpoint ??
    resolveDirectEndpoint(params.settings, params.role ?? 'primary', {
      sessionId: params.sessionId,
    });

  if (!endpoint) {
    throw new Error('No direct LLM endpoint configured (missing API key or Base URL).');
  }

  let emittedAnyProgress = false;
  const wrappedCallbacks: DirectStreamCallbacks | undefined = params.callbacks
    ? {
        onTextDelta: async (delta) => {
          emittedAnyProgress = true;
          await params.callbacks?.onTextDelta?.(delta);
        },
        onReasoningDelta: async (delta) => {
          emittedAnyProgress = true;
          await params.callbacks?.onReasoningDelta?.(delta);
        },
        onToolCallStart: async (info) => {
          emittedAnyProgress = true;
          await params.callbacks?.onToolCallStart?.(info);
        },
      }
    : undefined;

  const effectiveParams: DirectChatCompletionParams = {
    ...params,
    callbacks: wrappedCallbacks,
  };

  const execute = (includeReasoning: boolean) => {
    switch (endpoint.provider) {
      case 'anthropic':
        return runAnthropicCompletion(endpoint, effectiveParams, true, includeReasoning);
      case 'google':
        return runGoogleGeminiCompletion(endpoint, effectiveParams, true);
      case 'openai':
      case 'deepseek':
      case 'ollama':
      case 'openai-compatible':
      default:
        return runOpenAiCompatibleCompletion(endpoint, effectiveParams, true, includeReasoning);
    }
  };

  const shouldTryReasoning = Boolean(params.reasoningEffort && endpoint.provider !== 'google');
  try {
    return await execute(shouldTryReasoning);
  } catch (err) {
    if (
      shouldTryReasoning &&
      !emittedAnyProgress &&
      !params.signal?.aborted &&
      !isAbortError(err) &&
      isReasoningOptionError(err)
    ) {
      return execute(false);
    }
    throw err;
  }
}

/**
 * Executes a non-streaming direct chat completion (useful for pings, vision bridge,
 * plugin forging, and card extraction).
 */
export async function generateDirectChatCompletion(
  params: DirectChatCompletionParams,
): Promise<DirectChatCompletionResult> {
  const endpoint =
    params.endpoint ??
    resolveDirectEndpoint(params.settings, params.role ?? 'primary', {
      sessionId: params.sessionId,
    });

  if (!endpoint) {
    throw new Error('No direct LLM endpoint configured (missing API key or Base URL).');
  }

  switch (endpoint.provider) {
    case 'anthropic':
      return runAnthropicCompletion(endpoint, params, false, false);
    case 'google':
      return runGoogleGeminiCompletion(endpoint, params, false);
    case 'openai':
    case 'deepseek':
    case 'ollama':
    case 'openai-compatible':
    default:
      return runOpenAiCompatibleCompletion(endpoint, params, false, false);
  }
}

/**
 * Performs a minimal ping directly against the configured provider endpoint to verify
 * API key, Base URL, and model reachability on Web or Android APK.
 */
export async function testDirectEndpoint(
  settings: AppSettings,
  role: DirectModelRole,
): Promise<TestSettingsResult> {
  const rawCfg =
    role === 'vision'
      ? settings.vision
      : role === 'reasoner'
        ? settings.reasoner
        : settings.primary;

  if (role === 'vision' && !settings.vision?.enabled) {
    return {
      ok: false,
      role,
      provider: rawCfg.provider,
      model: rawCfg.model || '',
      latencyMs: 0,
      message: '视觉槽位（Vision Slot）尚未启用，请先打开开关并填写模型配置。',
      error: '视觉槽位尚未启用',
    };
  }

  if (role === 'reasoner') {
    if (settings.reasoner?.enabled !== true) {
      return {
        ok: false,
        role,
        provider: rawCfg.provider,
        model: rawCfg.model || '',
        latencyMs: 0,
        message: '独立深度思考模型尚未启用（当前默认使用主模型）。如需单独配置并测试，请先勾选开启。',
        error: '独立深度思考模型尚未启用',
      };
    }
    if (!rawCfg.model?.trim()) {
      return {
        ok: false,
        role,
        provider: rawCfg.provider,
        model: '',
        latencyMs: 0,
        message: '请先填写独立深度思考模型名称后再发起连通测试。',
        error: '缺少深度思考模型名称',
      };
    }
  }

  const endpoint = resolveDirectEndpoint(settings, role, {
    sessionId: 'ping',
    useSeparateSlot: role === 'reasoner',
  });

  if (!endpoint) {
    const msg =
      rawCfg.provider === 'openai-compatible' && !rawCfg.baseUrl?.trim()
        ? '缺少 Base URL，请填写兼容接口地址（如 https://.../v1）。'
        : '尚未填写 API Key，无法发起远程连通测试。';
    return {
      ok: false,
      role,
      provider: rawCfg.provider,
      model: rawCfg.model || '',
      latencyMs: 0,
      message: msg,
      error: msg,
    };
  }

  const startedAt = Date.now();
  try {
    const result = await generateDirectChatCompletion({
      settings,
      endpoint,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 16,
      timeoutMs: 15_000,
    });
    const latencyMs = Date.now() - startedAt;
    const reply = result.text.trim().slice(0, 40) || 'OK';
    return {
      ok: true,
      role,
      provider: endpoint.provider,
      model: endpoint.model,
      latencyMs,
      reply,
      message: `连接成功 (${latencyMs}ms) · 响应: ${reply}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      role,
      provider: endpoint.provider,
      model: endpoint.model,
      latencyMs,
      message: `连接失败: ${errMsg}`,
      error: errMsg,
    };
  }
}

/**
 * Discovers available models and capability metadata directly from the configured
 * provider endpoint (supports all 6 ProviderKind values with graceful fallback catalogs).
 */
export async function fetchDirectAvailableModels(
  settings: AppSettings,
  role: DirectModelRole = 'primary',
): Promise<AvailableModelsResponse> {
  const cfg =
    role === 'vision'
      ? settings.vision
      : role === 'reasoner'
        ? {
            ...settings.reasoner,
            apiKey:
              settings.reasoner.apiKey?.trim() ||
              (settings.reasoner.provider === settings.primary.provider
                ? settings.primary.apiKey?.trim() ?? ''
                : ''),
            baseUrl:
              settings.reasoner.baseUrl?.trim() ||
              (settings.reasoner.provider === settings.primary.provider
                ? settings.primary.baseUrl?.trim() ?? ''
                : ''),
          }
        : settings.primary;

  const provider = cfg.provider;
  const apiKey = cfg.apiKey?.trim() ?? '';
  const baseUrl = stripTrailingSlash(cfg.baseUrl?.trim() || getDefaultBaseUrl(provider));
  const activeModelId = cfg.model?.trim() || PROVIDER_DEFAULT_MODELS[provider][role];

  if (provider === 'anthropic') {
    const fallbackIds = [
      'claude-3-7-sonnet-latest',
      'claude-3-5-sonnet-latest',
      'claude-3-5-haiku-latest',
    ];
    const effectiveBase = resolveAnthropicApiBase(baseUrl);

    if (apiKey) {
      try {
        const res = await requestJsonDirect<unknown>(`${effectiveBase}/models`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
            ...(buildProviderHeaders(effectiveBase, 'default') ?? {}),
          },
          timeoutMs: 12_000,
        });
        if (res.ok && res.data) {
          const modelDetails = parseModelsWithCapabilities(res.data);
          if (modelDetails.length > 0) {
            const models = modelDetails.map((d) => d.id);
            const activeCapability =
              modelDetails.find((d) => d.id === activeModelId) ??
              (activeModelId ? lookupFallbackModelCapability(activeModelId) : undefined);
            return {
              ok: true,
              models,
              modelDetails,
              ...(activeCapability ? { activeCapability } : {}),
              baseUrl: effectiveBase,
            };
          }
        }
      } catch {
        // Fall through to curated Anthropic catalog
      }
    }

    const modelDetails: ModelCapabilityInfo[] = fallbackIds.map((id) =>
      lookupFallbackModelCapability(id),
    );
    const activeCapability =
      modelDetails.find((m) => m.id === activeModelId) ??
      lookupFallbackModelCapability(activeModelId);
    return {
      ok: true,
      models: fallbackIds,
      modelDetails,
      activeCapability,
      baseUrl: effectiveBase,
    };
  }

  if (provider === 'google') {
    const fallbackIds = ['gemini-2.5-pro-exp-03-25', 'gemini-2.0-flash', 'gemini-1.5-pro'];
    const effectiveBase = resolveGoogleApiBase(baseUrl);

    if (apiKey) {
      try {
        const res = await requestJsonDirect<unknown>(
          `${effectiveBase}/models?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              ...(buildProviderHeaders(effectiveBase, 'default') ?? {}),
            },
            timeoutMs: 12_000,
          },
        );
        if (res.ok && res.data && typeof res.data === 'object') {
          const obj = res.data as { models?: unknown; data?: unknown };
          const rawItems: unknown[] = Array.isArray(obj.models)
            ? obj.models
            : Array.isArray(obj.data)
              ? obj.data
              : [];
          const normalized = rawItems
            .filter((item): item is Record<string, unknown> =>
              Boolean(item && typeof item === 'object'),
            )
            .filter((item) => {
              const methods = item.supportedGenerationMethods;
              if (!Array.isArray(methods)) return true;
              return methods.some((m) => String(m).toLowerCase() === 'generatecontent');
            })
            .map((item) => {
              const rawId =
                typeof item.id === 'string' && item.id.trim()
                  ? item.id.trim()
                  : typeof item.name === 'string' && item.name.trim()
                    ? item.name.trim()
                    : '';
              const strippedId = rawId.replace(/^models\//i, '');
              return {
                ...item,
                id: strippedId,
                ...(typeof item.displayName === 'string' && item.displayName.trim()
                  ? { name: item.displayName.trim() }
                  : {}),
              };
            })
            .filter((item) => item.id.length > 0);

          const modelDetails = parseModelsWithCapabilities({ models: normalized });
          if (modelDetails.length > 0) {
            const models = modelDetails.map((d) => d.id);
            const activeCapability =
              modelDetails.find((d) => d.id === activeModelId) ??
              (activeModelId ? lookupFallbackModelCapability(activeModelId) : undefined);
            return {
              ok: true,
              models,
              modelDetails,
              ...(activeCapability ? { activeCapability } : {}),
              baseUrl: effectiveBase,
            };
          }
        }
      } catch {
        // Fall through to curated Gemini catalog
      }
    }

    const modelDetails: ModelCapabilityInfo[] = fallbackIds.map((id) =>
      lookupFallbackModelCapability(id),
    );
    const activeCapability =
      modelDetails.find((m) => m.id === activeModelId) ??
      lookupFallbackModelCapability(activeModelId);
    return {
      ok: true,
      models: fallbackIds,
      modelDetails,
      activeCapability,
      baseUrl: effectiveBase,
    };
  }

  if (!baseUrl) {
    return {
      ok: false,
      models: [],
      modelDetails: [],
      baseUrl: '',
      error: '未配置 Base URL，无法拉取模型列表。',
    };
  }

  if (provider !== 'ollama' && !apiKey) {
    return {
      ok: false,
      models: [],
      modelDetails: [],
      baseUrl,
      error: '尚未配置 API Key，无法向远程端点拉取可用模型。',
    };
  }

  const candidateBases = [baseUrl];
  if (baseUrl === 'https://opencode.ai/zen/go/v1') {
    candidateBases.push('https://opencode.ai/inference/go/openai/v1');
  }

  let lastError = '拉取模型列表失败';
  for (const candidateBase of candidateBases) {
    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(buildProviderHeaders(candidateBase, 'default') ?? {}),
      };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const res = await requestJsonDirect<unknown>(`${candidateBase}/models`, {
        method: 'GET',
        headers,
        timeoutMs: 12_000,
      });

      if (!res.ok) {
        lastError = `HTTP ${res.status} (${candidateBase}/models)`;
        continue;
      }

      const modelDetails = parseModelsWithCapabilities(res.data);
      const models = modelDetails.map((d) => d.id);
      const activeCapability =
        modelDetails.find((d) => d.id === activeModelId) ??
        (activeModelId ? lookupFallbackModelCapability(activeModelId) : undefined);

      return {
        ok: true,
        models,
        modelDetails,
        ...(activeCapability ? { activeCapability } : {}),
        baseUrl: candidateBase,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: false,
    models: [],
    modelDetails: [],
    baseUrl,
    error: lastError,
  };
}

/**
 * Vision Slot bridge for standalone mode: summarizes a single video frame or ink capture
 * using the dedicated vision endpoint when enabled.
 */
export async function describeFrameWithDirectVision(
  settings: AppSettings,
  frameDataUrl: string,
  userQuestion: string,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!frameDataUrl?.trim()) return null;
  const endpoint = resolveDirectEndpoint(settings, 'vision', { sessionId });
  if (!endpoint) return null;

  try {
    const result = await generateDirectChatCompletion({
      settings,
      endpoint,
      system:
        '你是学习操作系统的视觉转述桥（Vision Bridge）。请精准提取截图中与学习问题相关的公式、代码、图表坐标轴与趋势、PPT 关键标题与步骤，用简洁结构化中文输出（保留原始英文术语/公式符号），不要寒暄。',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `学习者针对当前画面提问：${userQuestion || '请解析当前画面重点'}\n\n请提取画面中的所有关键文字、公式、代码与图示关系：`,
            },
            { type: 'image', dataUrl: frameDataUrl.trim() },
          ],
        },
      ],
      maxTokens: 600,
      signal,
      timeoutMs: 25_000,
    });
    const text = result.text.trim();
    return text || null;
  } catch {
    return null;
  }
}
