import { generateText, type LanguageModel } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type {
  AppSettings,
  ModelCapabilityInfo,
  ModelEndpointConfig,
  ProviderKind,
} from '@learning-os/shared';

export type ModelRole = 'primary' | 'reasoner' | 'vision';

export type ReasoningEffort = 'low' | 'medium' | 'high';

export interface ResolveModelOptions {
  sessionId?: string;
  /** Internal flag for endpoint testing of the dedicated reasoner slot without falling back to primary */
  useSeparateSlot?: boolean;
}

export interface ResolvedLanguageModel {
  model: LanguageModel;
  modelName: string;
  provider: ProviderKind;
  baseUrl: string;
}

export interface EndpointTestResult {
  ok: boolean;
  role: ModelRole;
  provider: ProviderKind;
  model: string;
  latencyMs: number;
  message: string;
}

export interface AvailableModelsResult {
  ok: boolean;
  models: string[];
  modelDetails: ModelCapabilityInfo[];
  activeCapability?: ModelCapabilityInfo;
  baseUrl: string;
  message?: string;
  error?: string;
}

const DEFAULT_BASE_URLS: Partial<Record<ProviderKind, string>> = {
  deepseek: 'https://api.deepseek.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  openai: 'https://api.openai.com/v1',
};

const DEFAULT_MODELS: Record<ProviderKind, { primary: string; reasoner: string; vision: string }> = {
  deepseek: {
    primary: 'deepseek-chat',
    reasoner: 'deepseek-reasoner',
    vision: 'deepseek-chat',
  },
  openai: {
    primary: 'gpt-4o-mini',
    reasoner: 'o3-mini',
    vision: 'gpt-4o-mini',
  },
  anthropic: {
    primary: 'claude-3-5-haiku-latest',
    reasoner: 'claude-3-7-sonnet-latest',
    vision: 'claude-3-5-sonnet-latest',
  },
  google: {
    primary: 'gemini-2.0-flash',
    reasoner: 'gemini-2.5-pro-exp-03-25',
    vision: 'gemini-2.0-flash',
  },
  ollama: {
    primary: 'qwen2.5:7b',
    reasoner: 'deepseek-r1:8b',
    vision: 'llava:7b',
  },
  'openai-compatible': {
    primary: 'deepseek-chat',
    reasoner: 'deepseek-reasoner',
    vision: 'qwen-vl-plus',
  },
};

export function isOpenCodeUrl(baseUrl: string | undefined): boolean {
  return Boolean(baseUrl && baseUrl.toLowerCase().includes('opencode.ai'));
}

export function buildProviderHeaders(
  baseUrl: string | undefined,
  sessionId?: string,
): Record<string, string> | undefined {
  if (!isOpenCodeUrl(baseUrl)) return undefined;
  const cleanId = (sessionId || 'default').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const sessionHeader = cleanId.startsWith('ses_') ? cleanId : `ses_${cleanId || 'default'}`;
  return {
    'x-opencode-session': sessionHeader,
  };
}

/**
 * Curated capability fallback catalog for gateways/endpoints that omit `limit` or `modalities`
 * on `/models`. Explicit API-provided fields always take precedence over catalog values.
 */
export function lookupFallbackModelCapability(modelId: string): ModelCapabilityInfo {
  const id = (modelId || '').trim();
  const lower = id.toLowerCase();

  if (/deepseek[-_.]?v4/i.test(lower)) {
    return {
      id,
      contextWindow: 1_000_000,
      maxOutputTokens: 384_000,
      supportsVision: true,
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/deepseek[-_.]?(chat|reasoner|v3|r1)/i.test(lower)) {
    const isReasoner = /reasoner|r1/i.test(lower);
    return {
      id,
      contextWindow: 128_000,
      maxOutputTokens: isReasoner ? 64_000 : 8_192,
      supportsVision: false,
      supportsReasoning: isReasoner,
      supportsTools: !isReasoner,
      source: 'catalog',
    };
  }
  if (/gemini[-_.]?(2|3)/i.test(lower)) {
    return {
      id,
      contextWindow: 1_000_000,
      maxOutputTokens: 65_536,
      supportsVision: true,
      supportsReasoning: /pro|thinking/i.test(lower),
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/claude[-_.]?(3\.5|3\.7|4|sonnet|opus|haiku)/i.test(lower)) {
    return {
      id,
      contextWindow: 200_000,
      maxOutputTokens: 16_384,
      supportsVision: true,
      supportsReasoning: /3\.7|4|sonnet|opus/i.test(lower),
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/gpt[-_.]?5/i.test(lower)) {
    return {
      id,
      contextWindow: 400_000,
      maxOutputTokens: 32_768,
      supportsVision: true,
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/gpt[-_.]?4o|o[134][-_.]?mini|^o[134]$/i.test(lower)) {
    return {
      id,
      contextWindow: 128_000,
      maxOutputTokens: 16_384,
      supportsVision: /4o|o3|o4/i.test(lower),
      supportsReasoning: /^o[134]/i.test(lower),
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/glm[-_.]?5/i.test(lower)) {
    return {
      id,
      contextWindow: 1_000_000,
      maxOutputTokens: 65_536,
      supportsVision: /v|vision/i.test(lower),
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/qwen[-_.]?[34]/i.test(lower)) {
    return {
      id,
      contextWindow: /max|plus|flash/i.test(lower) ? 1_000_000 : 256_000,
      maxOutputTokens: 32_768,
      supportsVision: /vl|vision/i.test(lower),
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/kimi[-_.]?k3/i.test(lower)) {
    return {
      id,
      contextWindow: 256_000,
      maxOutputTokens: 32_768,
      supportsVision: true,
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/minimax[-_.]?m[34]/i.test(lower)) {
    return {
      id,
      contextWindow: 1_000_000,
      maxOutputTokens: 65_536,
      supportsVision: false,
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/mimo[-_.]?v2/i.test(lower)) {
    return {
      id,
      contextWindow: 256_000,
      maxOutputTokens: 32_768,
      supportsVision: /vl|vision/i.test(lower),
      supportsReasoning: true,
      supportsTools: true,
      source: 'catalog',
    };
  }
  if (/llava|qwen[-_.]?vl|vision/i.test(lower)) {
    return {
      id,
      contextWindow: 128_000,
      maxOutputTokens: 8_192,
      supportsVision: true,
      supportsReasoning: false,
      supportsTools: false,
      source: 'catalog',
    };
  }

  return {
    id,
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    supportsVision: false,
    supportsReasoning: false,
    supportsTools: !lower.includes('reasoner'),
    source: 'fallback',
  };
}

function firstPositiveInt(...candidates: unknown[]): number | undefined {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return Math.floor(val);
    }
    if (typeof val === 'string' && val.trim()) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.floor(parsed);
      }
    }
  }
  return undefined;
}

/**
 * Parses `/models` payloads from OpenCode Go, OpenRouter, DeepSeek, Ollama, OpenAI, and Gemini
 * into structured `ModelCapabilityInfo[]`, preferring live API metadata and falling back to catalog.
 */
export function parseModelsWithCapabilities(payload: unknown): ModelCapabilityInfo[] {
  const rawList: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data
      : payload &&
          typeof payload === 'object' &&
          Array.isArray((payload as { models?: unknown }).models)
        ? (payload as { models: unknown[] }).models
        : [];

  const byId = new Map<string, ModelCapabilityInfo>();

  for (const item of rawList) {
    if (typeof item === 'string' && item.trim()) {
      const id = item.trim();
      if (!byId.has(id)) {
        byId.set(id, lookupFallbackModelCapability(id));
      }
      continue;
    }

    if (!item || typeof item !== 'object') continue;
    const m = item as Record<string, unknown>;
    const rawId =
      typeof m.id === 'string' && m.id.trim()
        ? m.id.trim()
        : typeof m.name === 'string' && m.name.trim()
          ? m.name.trim()
          : '';
    if (!rawId) continue;

    const limitObj = (m.limit && typeof m.limit === 'object' ? m.limit : {}) as Record<
      string,
      unknown
    >;
    const topProvider = (
      m.top_provider && typeof m.top_provider === 'object' ? m.top_provider : {}
    ) as Record<string, unknown>;
    const modalities = (
      m.modalities && typeof m.modalities === 'object' ? m.modalities : {}
    ) as Record<string, unknown>;
    const capabilities = (
      m.capabilities && typeof m.capabilities === 'object' ? m.capabilities : {}
    ) as Record<string, unknown>;
    const architecture = (
      m.architecture && typeof m.architecture === 'object' ? m.architecture : {}
    ) as Record<string, unknown>;

    const apiContext = firstPositiveInt(
      limitObj.context,
      m.context_length,
      m.max_model_len,
      m.inputTokenLimit,
      topProvider.context_length,
    );
    const apiOutput = firstPositiveInt(
      limitObj.output,
      m.max_output_tokens,
      m.outputTokenLimit,
      topProvider.max_completion_tokens,
    );

    let apiVision: boolean | undefined;
    if (Array.isArray(modalities.input)) {
      apiVision = modalities.input.some((x) => String(x).toLowerCase().startsWith('image'));
    } else if (typeof capabilities.vision === 'boolean') {
      apiVision = capabilities.vision;
    } else if (typeof architecture.modality === 'string') {
      apiVision = architecture.modality.toLowerCase().includes('image');
    }

    let apiReasoning: boolean | undefined;
    if (capabilities.reasoning && typeof capabilities.reasoning === 'object') {
      const rObj = capabilities.reasoning as Record<string, unknown>;
      if (typeof rObj.supported === 'boolean') {
        apiReasoning = rObj.supported;
      }
    } else if (typeof capabilities.reasoning === 'boolean') {
      apiReasoning = capabilities.reasoning;
    }

    let apiTools: boolean | undefined;
    if (typeof capabilities.tool_call === 'boolean') {
      apiTools = capabilities.tool_call;
    } else if (typeof capabilities.tools === 'boolean') {
      apiTools = capabilities.tools;
    }

    const hasApiMetadata =
      apiContext !== undefined ||
      apiOutput !== undefined ||
      apiVision !== undefined ||
      apiReasoning !== undefined;

    const fallback = lookupFallbackModelCapability(rawId);
    const displayName =
      typeof m.name === 'string' && m.name.trim() && m.name.trim() !== rawId
        ? m.name.trim()
        : typeof m.display_name === 'string' && m.display_name.trim() && m.display_name.trim() !== rawId
          ? m.display_name.trim()
          : typeof m.displayName === 'string' && m.displayName.trim() && m.displayName.trim() !== rawId
            ? m.displayName.trim()
            : undefined;

    byId.set(rawId, {
      id: rawId,
      ...(displayName ? { name: displayName } : {}),
      contextWindow: apiContext ?? fallback.contextWindow,
      maxOutputTokens: apiOutput ?? fallback.maxOutputTokens,
      supportsVision: apiVision ?? fallback.supportsVision,
      supportsReasoning: apiReasoning ?? fallback.supportsReasoning,
      supportsTools: apiTools ?? fallback.supportsTools,
      source: hasApiMetadata ? 'api' : fallback.source,
    });
  }

  return Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
}

export function buildReasoningProviderOptions(
  resolved: ResolvedLanguageModel,
  effort?: ReasoningEffort,
): Record<string, Record<string, string | number | boolean | Record<string, string | number | boolean>>> | undefined {
  if (!effort) return undefined;

  switch (resolved.provider) {
    case 'openai':
      return {
        openai: {
          reasoningEffort: effort,
        },
      };

    case 'anthropic': {
      // Only send extended thinking budget on Claude 3.7+ / 4+ models; skip on 'low' effort
      const supportsThinking = /claude[-_.]?(3[.-]7|4|sonnet-4|opus-4|haiku-4)/i.test(
        resolved.modelName,
      );
      if (!supportsThinking || effort === 'low') {
        return undefined;
      }
      return {
        anthropic: {
          thinking: {
            type: 'enabled',
            budgetTokens: effort === 'high' ? 8192 : 2048,
          },
        },
      };
    }

    case 'openai-compatible':
    case 'deepseek':
    case 'ollama':
      // @ai-sdk/openai-compatible maps providerOptions['openai-compatible'].reasoningEffort -> `reasoning_effort`
      return {
        'openai-compatible': {
          reasoningEffort: effort,
        },
      };

    default:
      return undefined;
  }
}

export function doesPrimarySupportVision(settings: AppSettings): boolean {
  if (typeof settings.primarySupportsVision === 'boolean') {
    return settings.primarySupportsVision;
  }
  const modelName = settings.primary?.model?.trim() || '';
  if (!modelName) return false;
  return Boolean(lookupFallbackModelCapability(modelName).supportsVision);
}

function getEffectiveConfig(
  settings: AppSettings,
  role: ModelRole,
  useSeparateSlot = false,
): { cfg: ModelEndpointConfig & { enabled?: boolean }; effectiveRole: ModelRole } | null {
  if (role === 'vision') {
    if (!settings.vision?.enabled) {
      return null;
    }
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

/**
 * Resolves a Vercel AI SDK LanguageModel for the requested role ('primary' | 'reasoner' | 'vision').
 * When role === 'reasoner' and `settings.reasoner.enabled !== true` (or model is blank), seamlessly
 * routes to `settings.primary` so unified modern models handle normal & deep-thinking modes cleanly.
 * Returns null when credentials are missing (except for local `ollama`) or when the vision slot is disabled.
 * Automatically injects `x-opencode-session` header whenever `baseUrl` targets `opencode.ai`.
 */
export function resolveLanguageModel(
  settings: AppSettings,
  role: ModelRole,
  options: ResolveModelOptions = {},
): ResolvedLanguageModel | null {
  const resolvedCfg = getEffectiveConfig(settings, role, Boolean(options.useSeparateSlot));
  if (!resolvedCfg) return null;

  const { cfg, effectiveRole } = resolvedCfg;
  const provider = cfg.provider;
  const apiKey = cfg.apiKey?.trim() ?? '';
  const baseUrl = cfg.baseUrl?.trim() || DEFAULT_BASE_URLS[provider] || '';
  const modelName = cfg.model?.trim() || DEFAULT_MODELS[provider][effectiveRole];
  const headers = buildProviderHeaders(baseUrl, options.sessionId);

  if (provider !== 'ollama' && !apiKey) {
    return null;
  }

  if (provider === 'openai-compatible' && !baseUrl) {
    return null;
  }

  switch (provider) {
    case 'deepseek': {
      const effectiveBaseUrl = baseUrl || 'https://api.deepseek.com/v1';
      const deepseek = createOpenAICompatible({
        name: 'deepseek',
        baseURL: effectiveBaseUrl,
        apiKey,
        ...(headers ? { headers } : {}),
      });
      return {
        model: deepseek(modelName),
        modelName,
        provider,
        baseUrl: effectiveBaseUrl,
      };
    }

    case 'ollama': {
      const effectiveBaseUrl = baseUrl || 'http://127.0.0.1:11434/v1';
      const ollama = createOpenAICompatible({
        name: 'ollama',
        baseURL: effectiveBaseUrl,
        apiKey: apiKey || 'ollama',
        ...(headers ? { headers } : {}),
      });
      return {
        model: ollama(modelName),
        modelName,
        provider,
        baseUrl: effectiveBaseUrl,
      };
    }

    case 'openai-compatible': {
      const compat = createOpenAICompatible({
        name: isOpenCodeUrl(baseUrl) ? 'opencode' : 'openai-compatible',
        baseURL: baseUrl,
        apiKey,
        ...(headers ? { headers } : {}),
      });
      return {
        model: compat(modelName),
        modelName,
        provider,
        baseUrl,
      };
    }

    case 'openai': {
      const openai = createOpenAI({
        apiKey,
        ...(baseUrl ? { baseURL: baseUrl } : {}),
        ...(headers ? { headers } : {}),
      });
      return {
        model: openai(modelName),
        modelName,
        provider,
        baseUrl: baseUrl || 'https://api.openai.com/v1',
      };
    }

    case 'anthropic': {
      const anthropic = createAnthropic({
        apiKey,
        ...(baseUrl ? { baseURL: baseUrl } : {}),
        ...(headers ? { headers } : {}),
      });
      return {
        model: anthropic(modelName),
        modelName,
        provider,
        baseUrl: baseUrl || 'https://api.anthropic.com',
      };
    }

    case 'google': {
      const google = createGoogleGenerativeAI({
        apiKey,
        ...(baseUrl ? { baseURL: baseUrl } : {}),
        ...(headers ? { headers } : {}),
      });
      return {
        model: google(modelName),
        modelName,
        provider,
        baseUrl: baseUrl || 'https://generativelanguage.googleapis.com',
      };
    }

    default:
      return null;
  }
}

/**
 * Fetches live available models + capabilities (`contextWindow`, `maxOutputTokens`,
 * `supportsVision`, `supportsReasoning`) from `<baseUrl>/models` using stored credentials.
 * Supports live discovery across all 6 providers (deepseek, openai, openai-compatible, ollama,
 * anthropic, and google) with graceful fallback catalogs for Anthropic and Google.
 */
export async function fetchAvailableModels(
  settings: AppSettings,
  role: ModelRole = 'primary',
  fetchImpl: typeof fetch = fetch,
): Promise<AvailableModelsResult> {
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
  const baseUrl = (cfg.baseUrl?.trim() || DEFAULT_BASE_URLS[provider] || '').replace(/\/+$/, '');
  const activeModelId = cfg.model?.trim() || DEFAULT_MODELS[provider][role];

  if (provider === 'anthropic') {
    const fallbackIds = [
      'claude-3-7-sonnet-latest',
      'claude-3-5-sonnet-latest',
      'claude-3-5-haiku-latest',
    ];
    const effectiveBase = baseUrl
      ? baseUrl === 'https://api.anthropic.com'
        ? 'https://api.anthropic.com/v1'
        : baseUrl
      : 'https://api.anthropic.com/v1';

    if (apiKey) {
      try {
        const res = await fetchImpl(`${effectiveBase}/models`, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            ...(buildProviderHeaders(effectiveBase, 'default') ?? {}),
          },
          signal: AbortSignal.timeout(12_000),
        });
        if (res.ok) {
          const json = (await res.json()) as unknown;
          const modelDetails = parseModelsWithCapabilities(json);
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
        // Fall back to known Claude models below
      }
    }

    const modelDetails = fallbackIds.map((id) => lookupFallbackModelCapability(id));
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
    const effectiveBase = baseUrl
      ? baseUrl === 'https://generativelanguage.googleapis.com'
        ? 'https://generativelanguage.googleapis.com/v1beta'
        : baseUrl
      : 'https://generativelanguage.googleapis.com/v1beta';

    if (apiKey) {
      try {
        const res = await fetchImpl(
          `${effectiveBase}/models?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              ...(buildProviderHeaders(effectiveBase, 'default') ?? {}),
            },
            signal: AbortSignal.timeout(12_000),
          },
        );
        if (res.ok) {
          const json = (await res.json()) as unknown;
          const rawItems: unknown[] =
            json && typeof json === 'object' && Array.isArray((json as { models?: unknown }).models)
              ? (json as { models: unknown[] }).models
              : json && typeof json === 'object' && Array.isArray((json as { data?: unknown }).data)
                ? (json as { data: unknown[] }).data
                : [];
          const normalized = rawItems
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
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
        // Fall back to known Gemini models below
      }
    }

    const modelDetails = fallbackIds.map((id) => lookupFallbackModelCapability(id));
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
    const msg = '未配置 Base URL，无法拉取模型列表。';
    return {
      ok: false,
      models: [],
      modelDetails: [],
      baseUrl: '',
      message: msg,
      error: msg,
    };
  }

  if (provider !== 'ollama' && !apiKey) {
    const msg = '尚未配置 API Key，无法向远程端点拉取可用模型。';
    return {
      ok: false,
      models: [],
      modelDetails: [],
      baseUrl,
      message: msg,
      error: msg,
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

      const res = await fetchImpl(`${candidateBase}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(12_000),
      });

      if (!res.ok) {
        lastError = `HTTP ${res.status} (${candidateBase}/models)`;
        continue;
      }

      const json = (await res.json()) as unknown;
      const modelDetails = parseModelsWithCapabilities(json);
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
        ...(models.length === 0 ? { message: '端点返回了空模型列表' } : {}),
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
    message: lastError,
    error: lastError,
  };
}

/**
 * Performs a minimal fast ping via generateText to verify API key, base URL, and model reachability.
 */
export async function testEndpointConnection(
  settings: AppSettings,
  role: ModelRole,
): Promise<EndpointTestResult> {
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
      };
    }
  }

  const resolved = resolveLanguageModel(settings, role, {
    sessionId: 'ping',
    useSeparateSlot: role === 'reasoner',
  });
  if (!resolved) {
    return {
      ok: false,
      role,
      provider: rawCfg.provider,
      model: rawCfg.model || '',
      latencyMs: 0,
      message:
        rawCfg.provider === 'openai-compatible' && !rawCfg.baseUrl?.trim()
          ? '缺少 Base URL，请填写兼容接口地址（如 https://.../v1）。'
          : '尚未填写 API Key，无法发起远程连通测试。',
    };
  }

  const startedAt = Date.now();
  try {
    const result = await generateText({
      model: resolved.model,
      prompt: 'Reply with OK.',
      maxTokens: 16,
      abortSignal: AbortSignal.timeout(15_000),
    });
    const latencyMs = Date.now() - startedAt;
    const replyPreview = result.text.trim().slice(0, 40) || 'OK';
    return {
      ok: true,
      role,
      provider: resolved.provider,
      model: resolved.modelName,
      latencyMs,
      message: `连接成功 (${latencyMs}ms) · 响应: ${replyPreview}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      role,
      provider: resolved.provider,
      model: resolved.modelName,
      latencyMs,
      message: `连接失败: ${errMsg}`,
    };
  }
}

export function parseImageDataUrl(frameDataUrl: string): { image: Buffer | string; mimeType?: string } {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(frameDataUrl.trim());
  if (match) {
    return {
      mimeType: match[1],
      image: Buffer.from(match[2], 'base64'),
    };
  }
  return { image: frameDataUrl.trim() };
}

/**
 * Vision Slot -> DeepSeek bridge:
 * Extracts structured formulas, code, charts, slide text, and visual details from a single video frame
 * when a dedicated Vision Slot is configured.
 */
export async function describeFrameWithVision(
  settings: AppSettings,
  frameDataUrl: string,
  userQuestion: string,
  sessionId?: string,
): Promise<string | null> {
  if (!frameDataUrl?.trim()) return null;

  const resolved = resolveLanguageModel(settings, 'vision', { sessionId });
  if (!resolved) return null;

  const parsed = parseImageDataUrl(frameDataUrl);

  try {
    const result = await generateText({
      model: resolved.model,
      system:
        '你是学习操作系统的视觉转述桥（Vision Bridge）。请精准提取截图中与学习问题相关的公式、代码、图表坐标轴与趋势、PPT 关键标题与步骤，用简洁结构化中文输出（保留原始英文术语/公式符号），不要寒暄。',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `学习者针对当前视频帧提问：${userQuestion || '请解析当前画面重点'}\n\n请提取画面中的所有关键文字、公式、代码与图示关系：`,
            },
            {
              type: 'image',
              image: parsed.image,
              ...(parsed.mimeType ? { mimeType: parsed.mimeType } : {}),
            },
          ],
        },
      ],
      maxTokens: 600,
      abortSignal: AbortSignal.timeout(25_000),
    });

    const text = result.text.trim();
    return text || null;
  } catch {
    return null;
  }
}
