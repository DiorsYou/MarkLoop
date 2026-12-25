import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  Code2,
  Copy,
  Eye,
  Gauge,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Unlock,
  Wifi,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  ModelCapabilityInfo,
  NetworkInfoResponse,
  ProviderKind,
} from '@learning-os/shared';
import * as api from '../../lib/api';
import { isDesktopApp } from '../../lib/desktop';
import { useOSStore } from '../../store/useOSStore';

type RoleKey = 'primary' | 'reasoner' | 'vision';
type ContextBudgetMode = 'agile' | 'deep' | 'max' | 'custom';

interface EndpointDraft {
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  enabled?: boolean;
}

interface TranscriptionDraft {
  enabled: boolean;
  provider: 'openai-compatible' | 'local-whisper';
  baseUrl: string;
  model: string;
  apiKey: string;
}

interface RemoteAccessDraft {
  enabled: boolean;
  publicUrl: string;
  accessToken: string;
}

interface DiscoveredModelsState {
  models: string[];
  modelDetails: ModelCapabilityInfo[];
  activeCapability?: ModelCapabilityInfo;
  error?: string;
}

const PROVIDER_DEFAULTS: Record<
  ProviderKind,
  { baseUrl: string; primaryModel: string; reasonerModel: string; visionModel: string }
> = {
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    primaryModel: 'deepseek-chat',
    reasonerModel: 'deepseek-reasoner',
    visionModel: 'deepseek-chat',
  },
  'openai-compatible': {
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    primaryModel: 'qwen-plus',
    reasonerModel: 'qwq-plus',
    visionModel: 'qwen-vl-plus',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    primaryModel: 'gpt-4o-mini',
    reasonerModel: 'o3-mini',
    visionModel: 'gpt-4o-mini',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    primaryModel: 'claude-3-7-sonnet-latest',
    reasonerModel: 'claude-3-7-sonnet-latest',
    visionModel: 'claude-3-7-sonnet-latest',
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    primaryModel: 'gemini-2.0-flash',
    reasonerModel: 'gemini-2.5-pro-preview-03-25',
    visionModel: 'gemini-2.0-flash',
  },
  ollama: {
    baseUrl: 'http://127.0.0.1:11434/v1',
    primaryModel: 'qwen2.5:7b',
    reasonerModel: 'deepseek-r1:8b',
    visionModel: 'qwen2.5vl:7b',
  },
};

function formatTokenCompact(tokens?: number): string {
  if (!tokens || tokens <= 0) return '--';
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

export function SettingsModal() {
  const settingsOpen = useOSStore((s) => s.settingsOpen);
  const settingsTab = useOSStore((s) => s.settingsTab);
  const settings = useOSStore((s) => s.settings);
  const customTools = useOSStore((s) => s.customTools);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setSettingsTab = useOSStore((s) => s.setSettingsTab);
  const saveSettings = useOSStore((s) => s.saveSettings);
  const refreshCustomTools = useOSStore((s) => s.refreshCustomTools);
  const toggleCustomTool = useOSStore((s) => s.toggleCustomTool);
  const removeCustomTool = useOSStore((s) => s.removeCustomTool);

  const [primary, setPrimary] = useState<EndpointDraft>({
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKey: '',
  });
  const [reasoner, setReasoner] = useState<EndpointDraft>({
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-reasoner',
    apiKey: '',
  });
  const [vision, setVision] = useState<EndpointDraft>({
    provider: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-vl-plus',
    apiKey: '',
    enabled: false,
  });
  const [transcription, setTranscription] = useState<TranscriptionDraft>({
    enabled: false,
    provider: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'whisper-1',
    apiKey: '',
  });
  const [remoteAccess, setRemoteAccess] = useState<RemoteAccessDraft>({
    enabled: false,
    publicUrl: '',
    accessToken: '',
  });
  const [compactionPct, setCompactionPct] = useState(75);
  const [maxTokens, setMaxTokens] = useState(128_000);
  const [budgetMode, setBudgetMode] = useState<ContextBudgetMode>('agile');
  const [customCeilingUnlocked, setCustomCeilingUnlocked] = useState(false);
  const [permissionGate, setPermissionGate] = useState(true);

  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [testingRole, setTestingRole] = useState<RoleKey | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<RoleKey, api.TestSettingsResult>>
  >({});
  const [fetchingModelsRole, setFetchingModelsRole] = useState<RoleKey | null>(null);
  const [availableModels, setAvailableModels] = useState<
    Partial<Record<RoleKey, DiscoveredModelsState>>
  >({});

  const [networkInfo, setNetworkInfo] = useState<NetworkInfoResponse | null>(null);
  const [loadingNetwork, setLoadingNetwork] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [freshGeneratedToken, setFreshGeneratedToken] = useState<string | null>(null);
  const [remoteNotice, setRemoteNotice] = useState<string | null>(null);
  const [confirmDeleteToolId, setConfirmDeleteToolId] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsOpen || !settings) return;
    setPrimary({
      provider: settings.primary.provider,
      baseUrl: settings.primary.baseUrl,
      model: settings.primary.model,
      apiKey: '',
    });
    setReasoner({
      provider: settings.reasoner.provider,
      baseUrl: settings.reasoner.baseUrl,
      model: settings.reasoner.model,
      apiKey: '',
    });
    setVision({
      provider: settings.vision.provider,
      baseUrl: settings.vision.baseUrl,
      model: settings.vision.model,
      apiKey: '',
      enabled: settings.vision.enabled,
    });
    setTranscription({
      enabled: Boolean(settings.transcription?.enabled),
      provider: settings.transcription?.provider ?? 'openai-compatible',
      baseUrl: settings.transcription?.baseUrl || 'https://api.openai.com/v1',
      model: settings.transcription?.model || 'whisper-1',
      apiKey: '',
    });
    setRemoteAccess({
      enabled: Boolean(settings.remoteAccess?.enabled),
      publicUrl: settings.remoteAccess?.publicUrl ?? '',
      accessToken: '',
    });
    setCompactionPct(settings.compactionThresholdPct);
    setMaxTokens(settings.maxContextTokens);
    setBudgetMode(settings.contextBudgetMode ?? 'agile');
    setCustomCeilingUnlocked(
      Boolean(
        settings.primaryModelContextLimit &&
          settings.maxContextTokens > settings.primaryModelContextLimit,
      ),
    );
    setPermissionGate(settings.permissionGateEnabled);
    setSaveNotice(null);
    setRemoteNotice(null);
    setFreshGeneratedToken(null);
    setTestResults({});
    setConfirmDeleteToolId(null);
  }, [settingsOpen, settings]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, setSettingsOpen]);

  // Auto-reset inline tool delete confirmation after 3 seconds
  useEffect(() => {
    if (!confirmDeleteToolId) return;
    const timer = window.setTimeout(() => setConfirmDeleteToolId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteToolId]);

  // Silently auto-detect model capabilities when opening Settings with an active key
  useEffect(() => {
    if (!settingsOpen || settingsTab !== 'api' || !settings) return;
    if (!settings.primary.hasApiKey && settings.primary.provider !== 'ollama') return;

    let cancelled = false;
    void api
      .fetchAvailableModels('primary')
      .then((res) => {
        if (cancelled || !res.ok) return;
        setAvailableModels((prev) => ({
          ...prev,
          primary: {
            models: res.models,
            modelDetails: res.modelDetails ?? [],
            activeCapability: res.activeCapability,
          },
        }));
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [settingsOpen, settingsTab, settings?.primary.hasApiKey, settings?.primary.provider]);

  const loadNetwork = async () => {
    setLoadingNetwork(true);
    setNetworkError(null);
    try {
      const info = await api.fetchNetworkInfo();
      setNetworkInfo(info);
    } catch (err) {
      setNetworkError(err instanceof Error ? err.message : '获取网络地址失败');
    } finally {
      setLoadingNetwork(false);
    }
  };

  useEffect(() => {
    if (settingsOpen && settingsTab === 'mobile') {
      void loadNetwork();
    } else if (settingsOpen && settingsTab === 'tools') {
      void refreshCustomTools();
    }
  }, [settingsOpen, settingsTab, refreshCustomTools]);

  // Resolve real capability info for the currently entered primary model
  const activePrimaryCapability = useMemo<ModelCapabilityInfo | null>(() => {
    const discovered = availableModels.primary;
    const modelId = primary.model.trim().toLowerCase();
    if (discovered?.modelDetails && modelId) {
      const exact = discovered.modelDetails.find((m) => m.id.toLowerCase() === modelId);
      if (exact) return exact;
    }
    if (
      discovered?.activeCapability &&
      discovered.activeCapability.id.toLowerCase() === modelId
    ) {
      return discovered.activeCapability;
    }
    if (
      settings?.primary.model.toLowerCase() === modelId &&
      (settings.primaryModelContextLimit || settings.primarySupportsVision !== undefined)
    ) {
      return {
        id: primary.model.trim(),
        contextWindow: settings.primaryModelContextLimit,
        supportsVision: settings.primarySupportsVision,
        source: 'catalog',
      };
    }
    return null;
  }, [availableModels.primary, primary.model, settings]);

  const detectedContextLimit = activePrimaryCapability?.contextWindow;
  const detectedSupportsVision = Boolean(activePrimaryCapability?.supportsVision);
  const effectiveCeiling = customCeilingUnlocked
    ? 2_000_000
    : Math.max(8_000, detectedContextLimit ?? 1_000_000);

  const clampedMaxTokens = Math.min(Math.max(8_000, maxTokens), effectiveCeiling);
  const sliderStep = effectiveCeiling >= 500_000 ? 16_000 : 4_000;

  const applyBudgetTier = (tier: 'agile' | 'deep' | 'max', ceilingOverride?: number) => {
    const ceiling = ceilingOverride ?? effectiveCeiling;
    setBudgetMode(tier);
    if (tier === 'agile') {
      setMaxTokens(Math.min(128_000, ceiling));
    } else if (tier === 'deep') {
      setMaxTokens(Math.max(8_000, Math.round(ceiling * 0.5)));
    } else {
      setMaxTokens(ceiling);
    }
  };

  const buildPayload = () => {
    const cleanSlot = (draft: EndpointDraft, includeEnabled = false) => {
      const out: Record<string, unknown> = {
        provider: draft.provider,
        baseUrl: draft.baseUrl.trim(),
        model: draft.model.trim(),
      };
      if (draft.apiKey.trim()) {
        out.apiKey = draft.apiKey.trim();
      }
      if (includeEnabled) {
        out.enabled = Boolean(draft.enabled);
      }
      return out;
    };

    const transcriptionPayload: Record<string, unknown> = {
      enabled: Boolean(transcription.enabled),
      provider: transcription.provider,
      baseUrl: transcription.baseUrl.trim(),
      model: transcription.model.trim(),
    };
    if (transcription.apiKey.trim()) {
      transcriptionPayload.apiKey = transcription.apiKey.trim();
    }

    const safeCompaction = Math.min(95, Math.max(40, Math.round(compactionPct || 75)));
    return {
      primary: cleanSlot(primary),
      reasoner: cleanSlot(reasoner),
      vision: cleanSlot(vision, true),
      transcription: transcriptionPayload,
      compactionThresholdPct: safeCompaction,
      maxContextTokens: clampedMaxTokens,
      primaryModelContextLimit: detectedContextLimit,
      primarySupportsVision: detectedSupportsVision,
      contextBudgetMode: budgetMode,
      permissionGateEnabled: permissionGate,
    };
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    setSaveNotice(null);
    try {
      await saveSettings(buildPayload());
      setPrimary((p) => ({ ...p, apiKey: '' }));
      setReasoner((r) => ({ ...r, apiKey: '' }));
      setVision((v) => ({ ...v, apiKey: '' }));
      setTranscription((t) => ({ ...t, apiKey: '' }));
      setSaveNotice('配置已保存到本地 Vault！');
    } catch (err) {
      setSaveNotice(err instanceof Error ? `保存失败：${err.message}` : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRemoteAccess = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    setRemoteNotice(null);
    try {
      const payload: Record<string, unknown> = {
        enabled: Boolean(remoteAccess.enabled),
        publicUrl: remoteAccess.publicUrl.trim(),
      };
      if (remoteAccess.accessToken.trim()) {
        payload.accessToken = remoteAccess.accessToken.trim();
      }
      await saveSettings({ remoteAccess: payload });
      setRemoteAccess((r) => ({ ...r, accessToken: '' }));
      setRemoteNotice('远程访问配置已保存！');
      await loadNetwork();
    } catch (err) {
      setRemoteNotice(err instanceof Error ? `保存失败：${err.message}` : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateRemoteToken = async () => {
    setGeneratingToken(true);
    setRemoteNotice(null);
    try {
      const res = await api.generateRemoteToken();
      if (res.token) {
        setFreshGeneratedToken(res.token);
        setRemoteAccess((prev) => ({ ...prev, enabled: true, accessToken: '' }));
      }
      // Refresh settings & network QR cleanly
      const updated = await api.fetchSettings();
      useOSStore.setState({ settings: updated });
      await loadNetwork();
      setRemoteNotice('已生成新口令并启用保护，请及时复制保存给手机端使用。');
    } catch (err) {
      setRemoteNotice(err instanceof Error ? `生成口令失败：${err.message}` : '生成口令失败');
    } finally {
      setGeneratingToken(false);
    }
  };

  const handleTest = async (role: RoleKey) => {
    setTestingRole(role);
    try {
      await saveSettings(buildPayload());
      setPrimary((p) => ({ ...p, apiKey: '' }));
      setReasoner((r) => ({ ...r, apiKey: '' }));
      setVision((v) => ({ ...v, apiKey: '' }));
      setTranscription((t) => ({ ...t, apiKey: '' }));
      const result = await api.testSettings(role);
      setTestResults((prev) => ({ ...prev, [role]: result }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [role]: {
          ok: false,
          message: err instanceof Error ? err.message : '连通性测试失败',
        },
      }));
    } finally {
      setTestingRole(null);
    }
  };

  const handleFetchModels = async (role: RoleKey) => {
    setFetchingModelsRole(role);
    try {
      await saveSettings(buildPayload());
      setPrimary((p) => ({ ...p, apiKey: '' }));
      setReasoner((r) => ({ ...r, apiKey: '' }));
      setVision((v) => ({ ...v, apiKey: '' }));
      setTranscription((t) => ({ ...t, apiKey: '' }));
      const res = await api.fetchAvailableModels(role);
      setAvailableModels((prev) => ({
        ...prev,
        [role]: {
          models: res.models,
          modelDetails: res.modelDetails ?? [],
          activeCapability: res.activeCapability,
          error: res.ok ? undefined : (res.error ?? '未能拉取到模型列表'),
        },
      }));
    } catch (err) {
      setAvailableModels((prev) => ({
        ...prev,
        [role]: {
          models: [],
          modelDetails: [],
          error: err instanceof Error ? err.message : '拉取可用模型失败',
        },
      }));
    } finally {
      setFetchingModelsRole(null);
    }
  };

  const handleSelectModelChip = (modelId: string, shiftKey: boolean) => {
    if (shiftKey) {
      setReasoner((prev) => ({ ...prev, model: modelId }));
      return;
    }
    setPrimary((prev) => ({ ...prev, model: modelId }));
    const detail = availableModels.primary?.modelDetails.find(
      (m) => m.id.toLowerCase() === modelId.toLowerCase(),
    );
    if (detail?.contextWindow && !customCeilingUnlocked) {
      const nextCeiling = detail.contextWindow;
      if (budgetMode === 'max') {
        setMaxTokens(nextCeiling);
      } else if (budgetMode === 'deep') {
        setMaxTokens(Math.max(8_000, Math.round(nextCeiling * 0.5)));
      } else if (budgetMode === 'agile') {
        setMaxTokens(Math.min(128_000, nextCeiling));
      } else if (maxTokens > nextCeiling) {
        setMaxTokens(nextCeiling);
      }
    }
  };

  const applyQuickPreset = (preset: 'deepseek' | 'opencode-go') => {
    if (preset === 'deepseek') {
      setPrimary((p) => ({
        ...p,
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      }));
      setReasoner((r) => ({
        ...r,
        provider: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-reasoner',
      }));
      setSaveNotice('已填充 DeepSeek 默认预设，点击「保存 API 配置」或「拉取可用模型」即可生效');
    } else {
      setPrimary((p) => ({
        ...p,
        provider: 'openai-compatible',
        baseUrl: 'https://opencode.ai/zen/go/v1',
        model: 'deepseek-v4.1-flash',
      }));
      setReasoner((r) => ({
        ...r,
        provider: 'openai-compatible',
        baseUrl: 'https://opencode.ai/zen/go/v1',
        model: 'deepseek-v4-pro',
      }));
      setSaveNotice(
        '已填充 OpenCode Go (oc_api) 预设（deepseek-v4.1-flash 1M 原生看图 / deepseek-v4-pro）！',
      );
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      setTimeout(() => setCopiedText(null), 1800);
    } catch {
      // Clipboard may be unavailable on non-HTTPS LAN origins
    }
  };

  const updateProvider = (
    setter: React.Dispatch<React.SetStateAction<EndpointDraft>>,
    role: RoleKey,
    provider: ProviderKind,
  ) => {
    const preset = PROVIDER_DEFAULTS[provider];
    const model =
      role === 'primary'
        ? preset.primaryModel
        : role === 'reasoner'
          ? preset.reasonerModel
          : preset.visionModel;
    setter((prev) => ({
      ...prev,
      provider,
      baseUrl: preset.baseUrl,
      model,
    }));
  };

  const renderTestBadge = (role: RoleKey) => {
    const res = testResults[role];
    if (!res) return null;
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black ${
          res.ok ? 'fill-mint' : 'fill-coral'
        }`}
      >
        {res.ok ? '✓ 连通' : '✕ 失败'}
        {typeof res.latencyMs === 'number' && res.ok ? ` ${res.latencyMs}ms` : ''}
        {res.message || res.error ? ` · ${res.message ?? res.error}` : ''}
      </span>
    );
  };

  const detailById = useMemo(() => {
    const map = new Map<string, ModelCapabilityInfo>();
    for (const item of availableModels.primary?.modelDetails ?? []) {
      map.set(item.id.toLowerCase(), item);
    }
    return map;
  }, [availableModels.primary]);

  const tunnelCmd = `cloudflared tunnel --url http://127.0.0.1:${networkInfo?.port ?? 3456}`;

  return (
    <AnimatePresence>
      {settingsOpen && (
        <motion.div
          key="settings-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setSettingsOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3"
          style={{ backgroundColor: 'var(--backdrop)' }}
        >
          <motion.div
            key="settings-dialog"
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="ink-box w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden"
          >
            {/* Header + 3-Tab Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSettingsTab('api')}
                  className={`ink-btn px-3 py-1.5 text-xs ${
                    settingsTab === 'api' ? 'fill-cream' : 'bg-[var(--bg-surface)]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>模型与语音 API</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab('mobile')}
                  className={`ink-btn px-3 py-1.5 text-xs ${
                    settingsTab === 'mobile' ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>远程访问与手机连接</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsTab('tools')}
                  className={`ink-btn px-3 py-1.5 text-xs ${
                    settingsTab === 'tools' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                  }`}
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>本地工具库 ({customTools.length})</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="关闭设置"
                className="ink-btn p-1.5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto ink-scroll p-4">
              {settingsTab === 'api' && (
                <form onSubmit={handleSave} className="space-y-3.5">
                  {/* 1-Click Engine Presets */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-muted)] p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black">一键通道预设：</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => applyQuickPreset('deepseek')}
                        className="ink-btn fill-cream px-2.5 py-1 text-xs"
                      >
                        <span>DeepSeek 默认基地</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyQuickPreset('opencode-go')}
                        className="ink-btn fill-sky px-2.5 py-1 text-xs"
                      >
                        <span>OpenCode Go (oc_api)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleFetchModels('primary')}
                        disabled={fetchingModelsRole !== null}
                        className="ink-btn fill-mint px-2.5 py-1 text-xs"
                      >
                        {fetchingModelsRole === 'primary' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>拉取可用模型</span>
                      </button>
                    </div>
                  </div>

                  {/* Discovered Live Models Picker */}
                  {availableModels.primary && (
                    <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black">
                          已发现可用模型（点击设为 Primary / Shift+点击设为 Reasoner）：
                        </span>
                        <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                          {availableModels.primary.models.length} 个
                        </span>
                      </div>
                      {availableModels.primary.error ? (
                        <p className="text-xs font-bold text-[var(--em-red)]">
                          {availableModels.primary.error}
                        </p>
                      ) : availableModels.primary.models.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto ink-scroll">
                          {availableModels.primary.models.map((m) => {
                            const cap = detailById.get(m.toLowerCase());
                            return (
                              <button
                                key={m}
                                type="button"
                                onClick={(e) => handleSelectModelChip(m, e.shiftKey)}
                                className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-extrabold transition-colors ${
                                  primary.model === m
                                    ? 'fill-cream'
                                    : reasoner.model === m
                                      ? 'fill-lilac'
                                      : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-sky)]'
                                }`}
                              >
                                <span>{m}</span>
                                {cap?.contextWindow && (
                                  <span className="text-[9.5px] font-black opacity-75">
                                    {formatTokenCompact(cap.contextWindow)}
                                  </span>
                                )}
                                {cap?.supportsVision && (
                                  <Eye className="w-2.5 h-2.5 shrink-0" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-xs font-bold text-[var(--ink-soft)]">
                          接口未返回模型列表，请手动填写 Model 名称。
                        </p>
                      )}
                    </div>
                  )}

                  {/* Primary Slot */}
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-cream p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-black">
                          1. 主对话引擎（默认 DeepSeek / OpenCode Go）
                        </h3>
                        <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                          负责日常精讲、工具调用、全库检索与前缀缓存命中，填一次 Key 全局生效
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleTest('primary')}
                        disabled={testingRole !== null}
                        className="ink-btn fill-sky px-2.5 py-1 text-xs"
                      >
                        {testingRole === 'primary' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Zap className="w-3.5 h-3.5" />
                        )}
                        <span>一键连通测试</span>
                      </button>
                    </div>

                    {(detectedContextLimit || detectedSupportsVision) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {detectedContextLimit && (
                          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                            <Gauge className="w-3 h-3" />
                            <span>
                              物理窗口 {detectedContextLimit.toLocaleString()} tok (
                              {formatTokenCompact(detectedContextLimit)})
                            </span>
                          </span>
                        )}
                        {activePrimaryCapability?.maxOutputTokens && (
                          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-black">
                            <Sparkles className="w-3 h-3" />
                            <span>
                              输出上限 {formatTokenCompact(activePrimaryCapability.maxOutputTokens)}
                            </span>
                          </span>
                        )}
                        {detectedSupportsVision && (
                          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-mint px-2 py-0.5 text-[11px] font-black">
                            <Eye className="w-3 h-3" />
                            <span>原生支持看图（无需另配视觉槽）</span>
                          </span>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-black mb-1">Provider</label>
                        <select
                          value={primary.provider}
                          onChange={(e) =>
                            updateProvider(setPrimary, 'primary', e.target.value as ProviderKind)
                          }
                          className="ink-input w-full px-2 py-1.5 text-xs font-extrabold"
                        >
                          <option value="deepseek">DeepSeek（默认推荐）</option>
                          <option value="openai">OpenAI</option>
                          <option value="anthropic">Anthropic Claude</option>
                          <option value="google">Google Gemini</option>
                          <option value="openai-compatible">OpenAI 兼容网关</option>
                          <option value="ollama">Ollama 本地模型</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Base URL</label>
                        <input
                          type="text"
                          value={primary.baseUrl}
                          onChange={(e) => setPrimary({ ...primary, baseUrl: e.target.value })}
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Model</label>
                        <input
                          type="text"
                          value={primary.model}
                          onChange={(e) => setPrimary({ ...primary, model: e.target.value })}
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={primary.apiKey}
                        onChange={(e) => setPrimary({ ...primary, apiKey: e.target.value })}
                        placeholder={
                          settings?.primary.hasApiKey
                            ? `已配置 (${settings.primary.apiKeyMasked})，留空保持不变`
                            : '粘贴 DeepSeek / API Key（如 sk-...）'
                        }
                        className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                      />
                      {renderTestBadge('primary')}
                    </div>
                  </div>

                  {/* Dynamic Context Budget & Harness Runtime Controls */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-muted)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Gauge className="w-4 h-4 stroke-[2.5]" />
                        <h3 className="text-sm font-black">上下文窗口预算（动态随模型上限）</h3>
                      </div>
                      <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-2 py-0.5 text-xs font-black">
                        {clampedMaxTokens.toLocaleString()} tok (
                        {formatTokenCompact(clampedMaxTokens)}) /{' '}
                        {formatTokenCompact(effectiveCeiling)}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => applyBudgetTier('agile')}
                        className={`ink-btn py-1.5 px-2 text-xs flex-col gap-0.5 ${
                          budgetMode === 'agile' ? 'fill-cream' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span>敏捷 (128K)</span>
                        <span className="text-[10px] font-bold text-[var(--ink-soft)]">
                          响应最快 · 省 Token
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyBudgetTier('deep')}
                        className={`ink-btn py-1.5 px-2 text-xs flex-col gap-0.5 ${
                          budgetMode === 'deep' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span>长文 (50%)</span>
                        <span className="text-[10px] font-bold text-[var(--ink-soft)]">
                          {formatTokenCompact(Math.round(effectiveCeiling * 0.5))} · 整书精读
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyBudgetTier('max')}
                        className={`ink-btn py-1.5 px-2 text-xs flex-col gap-0.5 ${
                          budgetMode === 'max' ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span>模型上限 (100%)</span>
                        <span className="text-[10px] font-bold text-[var(--ink-soft)]">
                          {formatTokenCompact(effectiveCeiling)} · 最大上下文
                        </span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        type="range"
                        min={8_000}
                        max={effectiveCeiling}
                        step={sliderStep}
                        value={clampedMaxTokens}
                        onChange={(e) => {
                          setMaxTokens(Number(e.target.value));
                          setBudgetMode('custom');
                        }}
                        aria-label="上下文 Token 上限滑块"
                        className="flex-1 min-w-[160px] accent-[#1E1D1B]"
                      />
                      <input
                        type="number"
                        min={8_000}
                        max={effectiveCeiling}
                        step={4_000}
                        value={clampedMaxTokens}
                        onChange={(e) => {
                          setMaxTokens(Number(e.target.value));
                          setBudgetMode('custom');
                        }}
                        aria-label="上下文 Token 上限数值"
                        className="ink-input w-28 px-2 py-1 text-xs text-center font-black"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs font-black">
                          <span>压缩阈值</span>
                          <input
                            type="number"
                            min={40}
                            max={95}
                            value={compactionPct}
                            onChange={(e) => setCompactionPct(Number(e.target.value))}
                            className="ink-input w-16 px-2 py-1 text-xs text-center"
                          />
                          <span>%</span>
                        </label>
                        <label className="flex items-center gap-1.5 text-xs font-black cursor-pointer">
                          <input
                            type="checkbox"
                            checked={customCeilingUnlocked}
                            onChange={(e) => setCustomCeilingUnlocked(e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#1E1D1B]"
                          />
                          <Unlock className="w-3 h-3" />
                          <span>解锁自定义上限 (最高 2M)</span>
                        </label>
                      </div>
                      <label className="flex items-center gap-1.5 text-xs font-black cursor-pointer">
                        <input
                          type="checkbox"
                          checked={permissionGate}
                          onChange={(e) => setPermissionGate(e.target.checked)}
                          className="h-4 w-4 accent-[#1E1D1B]"
                        />
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>写工具权限审计门控</span>
                      </label>
                    </div>
                  </div>

                  {/* Reasoner Slot */}
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-lilac p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-black">
                          2. 深度推理槽位（Reasoner / R1 模式）
                        </h3>
                        <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                          工作台切换 <span className="hl-sky">R1 深度</span> 时自动路由至此模型；同通道可留空复用主 Key
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleTest('reasoner')}
                        disabled={testingRole !== null}
                        className="ink-btn fill-sky px-2.5 py-1 text-xs"
                      >
                        {testingRole === 'reasoner' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Zap className="w-3.5 h-3.5" />
                        )}
                        <span>测试 Reasoner</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-black mb-1">Provider</label>
                        <select
                          value={reasoner.provider}
                          onChange={(e) =>
                            updateProvider(setReasoner, 'reasoner', e.target.value as ProviderKind)
                          }
                          className="ink-input w-full px-2 py-1.5 text-xs font-extrabold"
                        >
                          <option value="deepseek">DeepSeek Reasoner</option>
                          <option value="openai">OpenAI</option>
                          <option value="anthropic">Anthropic</option>
                          <option value="google">Google Gemini</option>
                          <option value="openai-compatible">OpenAI 兼容网关</option>
                          <option value="ollama">Ollama 本地</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Base URL</label>
                        <input
                          type="text"
                          value={reasoner.baseUrl}
                          onChange={(e) => setReasoner({ ...reasoner, baseUrl: e.target.value })}
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Model</label>
                        <input
                          type="text"
                          value={reasoner.model}
                          onChange={(e) => setReasoner({ ...reasoner, model: e.target.value })}
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={reasoner.apiKey}
                        onChange={(e) => setReasoner({ ...reasoner, apiKey: e.target.value })}
                        placeholder={
                          settings?.reasoner.hasApiKey
                            ? `已配置 (${settings.reasoner.apiKeyMasked})，留空保持不变`
                            : '可选独立 API Key（默认同源可留空）'
                        }
                        className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                      />
                      {renderTestBadge('reasoner')}
                    </div>
                  </div>

                  {/* Vision Slot */}
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-mint p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(vision.enabled)}
                          onChange={(e) => setVision({ ...vision, enabled: e.target.checked })}
                          className="h-4 w-4 accent-[#1E1D1B]"
                        />
                        <span className="text-sm font-black flex items-center gap-1">
                          <Eye className="w-4 h-4" />
                          3. 可选独立视觉槽位（Vision Slot）
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleTest('vision')}
                        disabled={testingRole !== null || !vision.enabled}
                        className="ink-btn fill-sky px-2.5 py-1 text-xs"
                      >
                        {testingRole === 'vision' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Zap className="w-3.5 h-3.5" />
                        )}
                        <span>测试视觉槽位</span>
                      </button>
                    </div>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      {detectedSupportsVision
                        ? '当前主模型已原生支持看图，网课截帧会自动直连主模型；只有想改用其他专用视觉模型时才需要勾选此处。'
                        : '当主模型为纯文本模型时，勾选此处可让网课截帧先经多模态模型解析板书/PPT 再交给主模型精讲。'}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-black mb-1">Provider</label>
                        <select
                          value={vision.provider}
                          onChange={(e) =>
                            updateProvider(setVision, 'vision', e.target.value as ProviderKind)
                          }
                          className="ink-input w-full px-2 py-1.5 text-xs font-extrabold"
                        >
                          <option value="openai-compatible">Qwen-VL / OpenAI 兼容</option>
                          <option value="openai">OpenAI (gpt-4o-mini)</option>
                          <option value="google">Google Gemini Vision</option>
                          <option value="anthropic">Anthropic Claude Vision</option>
                          <option value="ollama">Ollama 本地视觉模型</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Base URL</label>
                        <input
                          type="text"
                          value={vision.baseUrl}
                          onChange={(e) => setVision({ ...vision, baseUrl: e.target.value })}
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Model</label>
                        <input
                          type="text"
                          value={vision.model}
                          onChange={(e) => setVision({ ...vision, model: e.target.value })}
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={vision.apiKey}
                        onChange={(e) => setVision({ ...vision, apiKey: e.target.value })}
                        placeholder={
                          settings?.vision.hasApiKey
                            ? `已配置 (${settings.vision.apiKeyMasked})，留空保持不变`
                            : '视觉模型 API Key（Qwen-VL / OpenAI / Gemini）'
                        }
                        className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                      />
                      {renderTestBadge('vision')}
                    </div>
                  </div>

                  {/* Transcription (Whisper) Slot */}
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-sky p-3 space-y-2.5">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(transcription.enabled)}
                        onChange={(e) =>
                          setTranscription({ ...transcription, enabled: e.target.checked })
                        }
                        className="h-4 w-4 accent-[#1E1D1B]"
                      />
                      <span className="text-sm font-black flex items-center gap-1">
                        <Mic className="w-4 h-4" />
                        4. 语音转写（Whisper · 无字幕网课与音频资料）
                      </span>
                    </label>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      启用后，网课窗口捕获可同步录音转字幕，也可以直接把本地音频/视频转成带时间戳的文本。
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[11px] font-black mb-1">转写方式</label>
                        <select
                          value={transcription.provider}
                          onChange={(e) => {
                            const nextProvider = e.target.value as
                              | 'openai-compatible'
                              | 'local-whisper';
                            setTranscription((prev) => ({
                              ...prev,
                              provider: nextProvider,
                              model:
                                nextProvider === 'local-whisper' ? 'base' : 'whisper-1',
                            }));
                          }}
                          className="ink-input w-full px-2 py-1.5 text-xs font-extrabold"
                        >
                          <option value="openai-compatible">OpenAI 兼容接口 (Whisper API)</option>
                          <option value="local-whisper">本机 Whisper CLI（离线）</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Base URL</label>
                        <input
                          type="text"
                          disabled={transcription.provider === 'local-whisper'}
                          value={transcription.baseUrl}
                          onChange={(e) =>
                            setTranscription({ ...transcription, baseUrl: e.target.value })
                          }
                          placeholder="https://api.openai.com/v1"
                          className="ink-input w-full px-2.5 py-1.5 text-xs disabled:opacity-50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">Model</label>
                        <input
                          type="text"
                          value={transcription.model}
                          onChange={(e) =>
                            setTranscription({ ...transcription, model: e.target.value })
                          }
                          placeholder="whisper-1"
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    {transcription.provider === 'openai-compatible' && (
                      <input
                        type="password"
                        value={transcription.apiKey}
                        onChange={(e) =>
                          setTranscription({ ...transcription, apiKey: e.target.value })
                        }
                        placeholder={
                          settings?.transcription?.hasApiKey
                            ? `已配置 (${settings.transcription.apiKeyMasked})，留空保持不变`
                            : '语音转写 API Key（OpenAI / Groq / 兼容服务）'
                        }
                        className="ink-input w-full px-2.5 py-1.5 text-xs"
                      />
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-xs font-black text-[var(--em-green)]">
                      {saveNotice ?? ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(false)}
                        className="ink-btn px-3.5 py-2 text-xs"
                      >
                        关闭
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="ink-btn fill-cream px-4 py-2 text-sm"
                      >
                        {saving ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>保存中...</span>
                          </>
                        ) : (
                          <span>保存 API 配置</span>
                        )}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {settingsTab === 'mobile' && (
                /* TAB 2: Remote Access (Cloudflare Tunnel) & Mobile LAN PWA Sync */
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                          <Smartphone className="w-4 h-4" />
                          远程访问与手机连接（局域网 / Cloudflare Tunnel）
                        </h3>
                        {isDesktopApp() && (
                          <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                            桌面程序模式
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                        同 Wi-Fi 可直接扫码连接；外出时可通过 Cloudflare Tunnel 绑定自己的公网 HTTPS 域名安全访问。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void loadNetwork()}
                      disabled={loadingNetwork}
                      className="ink-btn fill-sky px-2.5 py-1 text-xs"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${loadingNetwork ? 'animate-spin' : ''}`}
                      />
                      <span>刷新地址</span>
                    </button>
                  </div>

                  {networkError && (
                    <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                      {networkError}
                    </div>
                  )}

                  {/* QR Code & Access URLs */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <div className="sm:col-span-5 flex flex-col items-center justify-center rounded-2xl border-2 border-[var(--ink)] bg-white p-3.5 shadow-[3px_3px_0_var(--shadow-ink)]">
                      {loadingNetwork ? (
                        <div className="w-40 h-40 flex items-center justify-center text-[#1E1D1B]">
                          <Loader2 className="w-7 h-7 animate-spin" />
                        </div>
                      ) : networkInfo?.qrSvg ? (
                        <div
                          className="w-40 h-40 [&>svg]:w-full [&>svg]:h-full"
                          dangerouslySetInnerHTML={{ __html: networkInfo.qrSvg }}
                        />
                      ) : (
                        <div className="w-40 h-40 flex flex-col items-center justify-center text-center text-xs font-extrabold text-[#1E1D1B] p-3">
                          <Wifi className="w-7 h-7 mb-2" />
                          未检测到局域网地址
                        </div>
                      )}
                      <span className="mt-2 rounded-md border-[1.5px] border-[#1E1D1B] bg-[#FDF0C4] px-2 py-0.5 text-[11px] font-black text-[#1E1D1B]">
                        {networkInfo?.publicUrl ? '公网域名二维码' : '局域网扫码连接'}
                      </span>
                    </div>

                    <div className="sm:col-span-7 space-y-2.5">
                      <div className="rounded-xl border-2 border-[var(--ink)] fill-cream p-3 space-y-2">
                        {networkInfo?.publicUrl && (
                          <div>
                            <p className="text-xs font-black mb-1 flex items-center gap-1">
                              <Globe className="w-3.5 h-3.5" />
                              <span>公网 HTTPS 访问地址（Cloudflare Tunnel）：</span>
                            </p>
                            <div className="flex items-center justify-between gap-2 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                              <code className="text-xs font-black truncate">
                                {networkInfo.publicUrl}
                              </code>
                              <button
                                type="button"
                                onClick={() => void handleCopy(networkInfo.publicUrl!)}
                                className="ink-btn fill-mint px-2 py-0.5 text-[11px] shrink-0"
                              >
                                {copiedText === networkInfo.publicUrl ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    <span>已复制</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>复制</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        )}

                        <div>
                          <p className="text-xs font-black mb-1">本机局域网访问地址：</p>
                          {networkInfo && networkInfo.lanUrls.length > 0 ? (
                            <div className="space-y-1.5">
                              {networkInfo.lanUrls.map((url) => (
                                <div
                                  key={url}
                                  className="flex items-center justify-between gap-2 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                                >
                                  <code className="text-xs font-black truncate">{url}</code>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopy(url)}
                                    className="ink-btn fill-mint px-2 py-0.5 text-[11px] shrink-0"
                                  >
                                    {copiedText === url ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        <span>已复制</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>复制</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs font-bold text-[var(--ink-soft)]">
                              当前仅本机回环可用（http://127.0.0.1:{networkInfo?.webPort ?? 5173}）
                            </p>
                          )}
                        </div>

                        {networkInfo && (
                          <p className="text-[11px] font-bold text-[var(--ink-muted)]">
                            {networkInfo.webPort === networkInfo.port
                              ? `内置一体服务端口 :${networkInfo.port}（Web + API 同源）`
                              : `前端端口 :${networkInfo.webPort} · 本地 API :${networkInfo.port}`}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Cloudflare Tunnel & Remote Auth Protection Panel */}
                  <form
                    onSubmit={handleSaveRemoteAccess}
                    className="rounded-xl border-2 border-[var(--ink)] fill-sky p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={remoteAccess.enabled}
                          onChange={(e) =>
                            setRemoteAccess({ ...remoteAccess, enabled: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#1E1D1B]"
                        />
                        <span className="text-sm font-black flex items-center gap-1.5">
                          <Lock className="w-4 h-4" />
                          启用远程访问口令保护（Cloudflare Tunnel 公网穿透）
                        </span>
                      </label>

                      <button
                        type="button"
                        onClick={() => void handleGenerateRemoteToken()}
                        disabled={generatingToken}
                        className="ink-btn fill-cream px-2.5 py-1 text-xs"
                      >
                        {generatingToken ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <KeyRound className="w-3.5 h-3.5" />
                        )}
                        <span>生成口令</span>
                      </button>
                    </div>

                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      开启后，本机直接访问仍无需口令；任何经过 Cloudflare Tunnel 或外部 IP 的 /api/* 请求都必须输入口令。
                    </p>

                    {freshGeneratedToken && (
                      <div className="rounded-lg border-2 border-[var(--ink)] fill-cream p-2.5 space-y-1">
                        <p className="text-[11px] font-black">
                          新生成的访问口令（仅展示这一次，请复制给手机端）：
                        </p>
                        <div className="flex items-center justify-between gap-2">
                          <code className="text-xs font-black break-all select-all">
                            {freshGeneratedToken}
                          </code>
                          <button
                            type="button"
                            onClick={() => void handleCopy(freshGeneratedToken)}
                            className="ink-btn fill-mint px-2 py-0.5 text-[11px] shrink-0"
                          >
                            {copiedText === freshGeneratedToken ? '已复制' : '复制口令'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-black mb-1">
                          公网访问域名（可选）
                        </label>
                        <input
                          type="text"
                          value={remoteAccess.publicUrl}
                          onChange={(e) =>
                            setRemoteAccess({ ...remoteAccess, publicUrl: e.target.value })
                          }
                          placeholder="https://study.example.com"
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-black mb-1">
                          自定义访问口令（留空保持当前口令）
                        </label>
                        <input
                          type="password"
                          value={remoteAccess.accessToken}
                          onChange={(e) =>
                            setRemoteAccess({ ...remoteAccess, accessToken: e.target.value })
                          }
                          placeholder={
                            settings?.remoteAccess?.hasAccessToken
                              ? `已设置 (${settings.remoteAccess.accessTokenMasked})`
                              : '点击上方「生成口令」或自行输入'
                          }
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    {/* Concise cloudflared snippet */}
                    <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black">
                          Cloudflare Tunnel 快速启动命令：
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(tunnelCmd)}
                          className="ink-btn fill-mint px-2 py-0.5 text-[10.5px]"
                        >
                          {copiedText === tunnelCmd ? '已复制' : '复制命令'}
                        </button>
                      </div>
                      <code className="block text-[11px] font-mono font-bold break-all text-[var(--ink-soft)]">
                        {tunnelCmd}
                      </code>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs font-black text-[var(--em-green)]">
                        {remoteNotice ?? ''}
                      </span>
                      <button
                        type="submit"
                        disabled={saving}
                        className="ink-btn fill-cream px-3.5 py-1.5 text-xs"
                      >
                        {saving ? '保存中...' : '保存远程访问配置'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {settingsTab === 'tools' && (
                /* TAB 3: Local Custom Tool Library (vault/tools/) */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                        <Wrench className="w-4 h-4" />
                        本地自定义工具库
                      </h3>
                      <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                        经你批准保存的 Python 工具存放在 vault/tools/，运行时自动隔离环境变量，不传递任何 API 密钥。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshCustomTools()}
                      className="ink-btn fill-sky px-2.5 py-1 text-xs"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>刷新列表</span>
                    </button>
                  </div>

                  {customTools.length === 0 ? (
                    <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-6 text-center space-y-1.5">
                      <p className="text-sm font-black">当前还没有已保存的自定义工具</p>
                      <p className="text-xs font-semibold text-[var(--ink-soft)]">
                        当 AI 遇到特殊文件格式或需要定制本地脚本时，会在对话区提交工具提议卡片，经你审查并批准后才会出现在这里。
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {customTools.map((tool) => {
                        const isConfirming = confirmDeleteToolId === tool.id;
                        return (
                          <div
                            key={tool.id}
                            className={`rounded-xl border-2 border-[var(--ink)] p-3 space-y-2 ${
                              tool.enabled ? 'bg-[var(--bg-surface)]' : 'bg-[var(--bg-muted)] opacity-80'
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <code className="rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-1.5 py-0.5 text-xs font-black">
                                    {tool.name}
                                  </code>
                                  <span
                                    className={`rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10.5px] font-black ${
                                      tool.enabled ? 'fill-mint' : 'bg-[var(--bg-muted)]'
                                    }`}
                                  >
                                    {tool.enabled ? '已启用' : '已停用'}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs font-bold text-[var(--ink-soft)]">
                                  {tool.description}
                                </p>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => void toggleCustomTool(tool.id, !tool.enabled)}
                                  className={`ink-btn px-2.5 py-1 text-[11px] ${
                                    tool.enabled ? 'bg-[var(--bg-surface)]' : 'fill-mint'
                                  }`}
                                >
                                  {tool.enabled ? '停用' : '启用'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isConfirming) {
                                      setConfirmDeleteToolId(null);
                                      void removeCustomTool(tool.id);
                                    } else {
                                      setConfirmDeleteToolId(tool.id);
                                    }
                                  }}
                                  className={`ink-btn px-2 py-1 text-[11px] ${
                                    isConfirming ? 'fill-coral' : 'bg-[var(--bg-surface)]'
                                  }`}
                                  title="删除此自定义工具"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  {isConfirming && <span>确认删?</span>}
                                </button>
                              </div>
                            </div>

                            {tool.allowedPaths && tool.allowedPaths.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1 text-[10.5px] font-bold">
                                <span className="text-[var(--ink-muted)]">声明访问路径：</span>
                                {tool.allowedPaths.map((p) => (
                                  <code
                                    key={p}
                                    className="rounded border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5"
                                  >
                                    {p}
                                  </code>
                                ))}
                              </div>
                            )}

                            <details className="pt-0.5">
                              <summary className="cursor-pointer inline-flex items-center gap-1 text-[11px] font-black text-[var(--ink-soft)] hover:text-[var(--ink)]">
                                <Code2 className="w-3.5 h-3.5" />
                                <span>查看 Python 源码</span>
                              </summary>
                              <pre className="mt-1.5 max-h-56 overflow-auto rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] p-2.5 text-[11px] font-mono leading-relaxed ink-scroll">
                                {tool.scriptCode}
                              </pre>
                            </details>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default SettingsModal;
