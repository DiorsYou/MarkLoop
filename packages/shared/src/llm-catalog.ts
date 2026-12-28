import type { ModelCapabilityInfo, ProviderKind } from './index.js';

export const OPENCODE_DEFAULT_BASE_URL = 'https://opencode.ai/zen/go/v1';

export const PROVIDER_DEFAULT_BASE_URLS: Partial<Record<ProviderKind, string>> = {
  deepseek: 'https://api.deepseek.com/v1',
  ollama: 'http://127.0.0.1:11434/v1',
  openai: 'https://api.openai.com/v1',
};

export const PROVIDER_DEFAULT_MODELS: Record<
  ProviderKind,
  { primary: string; reasoner: string; vision: string }
> = {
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
        : typeof m.display_name === 'string' &&
            m.display_name.trim() &&
            m.display_name.trim() !== rawId
          ? m.display_name.trim()
          : typeof m.displayName === 'string' &&
              m.displayName.trim() &&
              m.displayName.trim() !== rawId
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
