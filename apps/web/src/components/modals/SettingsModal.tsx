import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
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
  Palette,
  Plug,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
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
  DiagnosticsBundle,
  McpServerStatus,
  ModelCapabilityInfo,
  NetworkInfoResponse,
  ProviderKind,
  PublicMcpServerConfig,
  UIPreferences,
} from '@learning-os/shared';
import * as api from '../../lib/api';
import { isDesktopApp } from '../../lib/desktop';
import { useOSStore } from '../../store/useOSStore';

type RoleKey = 'primary' | 'vision';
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
  { baseUrl: string; primaryModel: string; visionModel: string }
> = {
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    primaryModel: 'deepseek-chat',
    visionModel: 'deepseek-chat',
  },
  'openai-compatible': {
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    primaryModel: 'qwen-plus',
    visionModel: 'qwen-vl-plus',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    primaryModel: 'gpt-4o-mini',
    visionModel: 'gpt-4o-mini',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com/v1',
    primaryModel: 'claude-3-7-sonnet-latest',
    visionModel: 'claude-3-7-sonnet-latest',
  },
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    primaryModel: 'gemini-2.0-flash',
    visionModel: 'gemini-2.0-flash',
  },
  ollama: {
    baseUrl: 'http://127.0.0.1:11434/v1',
    primaryModel: 'qwen2.5:7b',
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

const PAPER_TINT_OPTIONS: Array<{
  value: UIPreferences['paperTint'];
  label: string;
  swatch: string;
}> = [
  { value: 'warm', label: '暖米纸', swatch: '#FAF6EC' },
  { value: 'ivory', label: '象牙白', swatch: '#FDFCF8' },
  { value: 'sage', label: '护眼绿', swatch: '#EEF5EC' },
  { value: 'cool', label: '冷雾蓝', swatch: '#EEF3FA' },
];

const HIGHLIGHT_PRESETS: Array<{ hex: string; label: string }> = [
  { hex: '#FFE77A', label: '经典暖黄' },
  { hex: '#FFF199', label: '浅柠檬黄' },
  { hex: '#FFD966', label: '柔和琥珀' },
];

const DEFAULT_EFFORT_OPTIONS: Array<{
  value: UIPreferences['defaultReasoningEffort'];
  label: string;
}> = [
  { value: 'low', label: '轻' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '深' },
];

function parseCliArgs(input: string): string[] {
  const args: string[] = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match = regex.exec(input);
  while (match) {
    args.push(match[1] ?? match[2] ?? match[3]);
    match = regex.exec(input);
  }
  return args;
}

function parseHeadersText(input: string): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim();
    const val = line.slice(colonIdx + 1).trim();
    if (key && val) {
      out[key] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function SettingsModal() {
  const settingsOpen = useOSStore((s) => s.settingsOpen);
  const settingsTab = useOSStore((s) => s.settingsTab);
  const settings = useOSStore((s) => s.settings);
  const preferences = useOSStore((s) => s.preferences);
  const customTools = useOSStore((s) => s.customTools);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setSettingsTab = useOSStore((s) => s.setSettingsTab);
  const saveSettings = useOSStore((s) => s.saveSettings);
  const updatePreferences = useOSStore((s) => s.updatePreferences);
  const resetPreferences = useOSStore((s) => s.resetPreferences);
  const goHome = useOSStore((s) => s.goHome);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const refreshCustomTools = useOSStore((s) => s.refreshCustomTools);
  const toggleCustomTool = useOSStore((s) => s.toggleCustomTool);
  const removeCustomTool = useOSStore((s) => s.removeCustomTool);

  const [primary, setPrimary] = useState<EndpointDraft>({
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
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

  // Reading appearance live draft (debounced server persistence on slider drag)
  const [fontScaleDraft, setFontScaleDraft] = useState(preferences.fontScale);
  const [lineHeightDraft, setLineHeightDraft] = useState(preferences.lineHeight);
  const [prefNotice, setPrefNotice] = useState<string | null>(null);
  const prefSaveTimerRef = useRef<number | null>(null);

  // MCP external servers state
  const [mcpServers, setMcpServers] = useState<PublicMcpServerConfig[]>([]);
  const [mcpStatuses, setMcpStatuses] = useState<Record<string, McpServerStatus>>({});
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpRefreshingId, setMcpRefreshingId] = useState<string | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [mcpFormOpen, setMcpFormOpen] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'http' | 'stdio'>('http');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpHeadersText, setMcpHeadersText] = useState('');
  const [mcpCommand, setMcpCommand] = useState('');
  const [mcpArgsText, setMcpArgsText] = useState('');
  const [mcpSubmitting, setMcpSubmitting] = useState(false);
  const [confirmDeleteMcpId, setConfirmDeleteMcpId] = useState<string | null>(null);

  // App diagnostics state
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagBundle, setDiagBundle] = useState<DiagnosticsBundle | null>(null);
  const [diagNotice, setDiagNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsOpen || !settings) return;
    setPrimary({
      provider: settings.primary.provider,
      baseUrl: settings.primary.baseUrl,
      model: settings.primary.model,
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

  useEffect(() => {
    if (!confirmDeleteMcpId) return;
    const timer = window.setTimeout(() => setConfirmDeleteMcpId(null), 3000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteMcpId]);

  useEffect(() => {
    setFontScaleDraft(preferences.fontScale);
    setLineHeightDraft(preferences.lineHeight);
  }, [preferences.fontScale, preferences.lineHeight]);

  useEffect(() => {
    return () => {
      if (prefSaveTimerRef.current !== null) {
        window.clearTimeout(prefSaveTimerRef.current);
      }
    };
  }, []);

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

  const loadMcpServers = async () => {
    setMcpLoading(true);
    setMcpError(null);
    try {
      const res = await api.listMcpServers();
      setMcpServers(res.servers);
      const map: Record<string, McpServerStatus> = {};
      for (const st of res.statuses) {
        map[st.id] = st;
      }
      setMcpStatuses(map);
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : '加载 MCP 服务列表失败');
    } finally {
      setMcpLoading(false);
    }
  };

  useEffect(() => {
    if (settingsOpen && settingsTab === 'mobile') {
      void loadNetwork();
    } else if (settingsOpen && settingsTab === 'tools') {
      void refreshCustomTools();
      void loadMcpServers();
    }
  }, [settingsOpen, settingsTab, refreshCustomTools]);

  const schedulePreferencePatch = (patch: Partial<UIPreferences>) => {
    if (typeof document !== 'undefined') {
      if (typeof patch.fontScale === 'number') {
        document.documentElement.style.setProperty('--user-font-scale', String(patch.fontScale));
      }
      if (typeof patch.lineHeight === 'number') {
        document.documentElement.style.setProperty('--user-line-height', String(patch.lineHeight));
      }
    }
    if (prefSaveTimerRef.current !== null) {
      window.clearTimeout(prefSaveTimerRef.current);
    }
    prefSaveTimerRef.current = window.setTimeout(() => {
      prefSaveTimerRef.current = null;
      void updatePreferences(patch);
    }, 180);
  };

  const handleResetPreferences = async () => {
    await resetPreferences();
    setPrefNotice('已恢复默认阅读外观');
    window.setTimeout(() => setPrefNotice(null), 1800);
  };

  const handleAddMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = mcpName.trim();
    if (!name || mcpSubmitting) return;
    if (mcpTransport === 'http' && !mcpUrl.trim()) {
      setMcpError('请填写 HTTP MCP 服务地址');
      return;
    }
    if (mcpTransport === 'stdio' && !mcpCommand.trim()) {
      setMcpError('请填写本地 Stdio 启动命令');
      return;
    }
    setMcpSubmitting(true);
    setMcpError(null);
    try {
      await api.createMcpServer({
        name,
        transport: mcpTransport,
        url: mcpTransport === 'http' ? mcpUrl.trim() : undefined,
        headers: mcpTransport === 'http' ? parseHeadersText(mcpHeadersText) : undefined,
        command: mcpTransport === 'stdio' ? mcpCommand.trim() : undefined,
        args: mcpTransport === 'stdio' ? parseCliArgs(mcpArgsText) : undefined,
        enabled: true,
      });
      setMcpName('');
      setMcpUrl('');
      setMcpHeadersText('');
      setMcpCommand('');
      setMcpArgsText('');
      setMcpFormOpen(false);
      await loadMcpServers();
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : '添加 MCP 服务失败');
    } finally {
      setMcpSubmitting(false);
    }
  };

  const handleToggleMcpServer = async (server: PublicMcpServerConfig) => {
    setMcpError(null);
    try {
      await api.updateMcpServer(server.id, { enabled: !server.enabled });
      await loadMcpServers();
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : '更新 MCP 服务状态失败');
    }
  };

  const handleRefreshMcpServer = async (id: string) => {
    setMcpRefreshingId(id);
    setMcpError(null);
    try {
      const status = await api.refreshMcpServer(id);
      setMcpStatuses((prev) => ({ ...prev, [id]: status }));
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : '刷新 MCP 工具失败');
    } finally {
      setMcpRefreshingId(null);
    }
  };

  const handleDeleteMcpServer = async (id: string) => {
    setMcpError(null);
    try {
      await api.deleteMcpServer(id);
      setMcpServers((prev) => prev.filter((s) => s.id !== id));
      setMcpStatuses((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : '删除 MCP 服务失败');
    }
  };

  const handleCopyDiagnostics = async () => {
    setDiagLoading(true);
    setDiagNotice(null);
    try {
      const bundle = await api.fetchDiagnosticsBundle();
      setDiagBundle(bundle);
      const serialized = JSON.stringify(bundle, null, 2);
      try {
        await navigator.clipboard.writeText(serialized);
        setDiagNotice('已复制脱敏诊断信息到剪贴板');
      } catch {
        setDiagNotice('已获取诊断信息（当前页面受限，无法自动写入剪贴板）');
      }
    } catch (err) {
      setDiagNotice(err instanceof Error ? `获取诊断信息失败：${err.message}` : '获取诊断信息失败');
    } finally {
      setDiagLoading(false);
    }
  };

  const handleAskAIDiagnose = () => {
    setSettingsOpen(false);
    goHome();
    void runOSCommand({
      message:
        '请调用 inspect_app_diagnostics 读取应用诊断信息，排查最近报错与启动日志，用简明中文总结运行状态和处理建议。',
      mode: 'auto',
    });
  };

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
      reasoner: { enabled: false },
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
      setVision((v) => ({ ...v, apiKey: '' }));
      setTranscription((t) => ({ ...t, apiKey: '' }));
      setSaveNotice('配置已保存到本地！');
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
      setRemoteNotice('已生成新密码并开启保护，请及时复制保存。');
    } catch (err) {
      setRemoteNotice(err instanceof Error ? `生成密码失败：${err.message}` : '生成密码失败');
    } finally {
      setGeneratingToken(false);
    }
  };

  const handleTest = async (role: RoleKey) => {
    setTestingRole(role);
    try {
      await saveSettings(buildPayload());
      setPrimary((p) => ({ ...p, apiKey: '' }));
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

  const handleSelectModelChip = (modelId: string) => {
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
      setSaveNotice('已填充 DeepSeek 默认预设，点击「保存 API 配置」或「拉取可用模型」即可生效');
    } else {
      setPrimary((p) => ({
        ...p,
        provider: 'openai-compatible',
        baseUrl: 'https://opencode.ai/zen/go/v1',
        model: 'deepseek-v4.1-flash',
      }));
      setSaveNotice(
        '已填充 OpenCode Go (oc_api) 预设（deepseek-v4.1-flash 1M 原生看图）！',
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
    const model = role === 'primary' ? preset.primaryModel : preset.visionModel;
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

  const activePort = networkInfo?.port ?? 3456;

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
                  <span>手机与外出连接</span>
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
                          已发现可用模型（点击切换对话主模型）：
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
                                onClick={() => handleSelectModelChip(m)}
                                className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-extrabold transition-colors ${
                                  primary.model === m
                                    ? 'fill-cream'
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
                          1. 对话主模型
                        </h3>
                        <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                          负责日常精讲、工具调用、全库检索与深度推理，配置一次全局生效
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

                  {/* Compact Reading Appearance Preferences Panel */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Palette className="w-4 h-4 stroke-[2.5]" />
                        <h3 className="text-sm font-black">阅读外观</h3>
                        <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                          即时生效，也可在对话中让 AI 帮你调整
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleResetPreferences()}
                        className="ink-btn px-2 py-0.5 text-[11px]"
                        title="恢复默认字号、行距、纸色与高亮颜色"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>恢复默认</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-black">
                          <span>正文字号缩放</span>
                          <span className="rounded border border-[var(--ink)] fill-cream px-1.5 py-0 text-[10.5px] font-mono">
                            {Math.round(fontScaleDraft * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.85}
                          max={1.35}
                          step={0.05}
                          value={fontScaleDraft}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setFontScaleDraft(val);
                            schedulePreferencePatch({ fontScale: val });
                          }}
                          aria-label="正文字号缩放"
                          className="w-full accent-[#1E1D1B]"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-black">
                          <span>正文行距</span>
                          <span className="rounded border border-[var(--ink)] fill-sky px-1.5 py-0 text-[10.5px] font-mono">
                            {lineHeightDraft.toFixed(2)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1.45}
                          max={2.0}
                          step={0.05}
                          value={lineHeightDraft}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setLineHeightDraft(val);
                            schedulePreferencePatch({ lineHeight: val });
                          }}
                          aria-label="正文行距"
                          className="w-full accent-[#1E1D1B]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-black mr-0.5">护眼纸色：</span>
                        {PAPER_TINT_OPTIONS.map((opt) => {
                          const active = preferences.paperTint === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => void updatePreferences({ paperTint: opt.value })}
                              className={`inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1 text-[11px] font-black transition-all ${
                                active
                                  ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                                  : 'bg-[var(--bg-muted)] hover:bg-[var(--bg-surface)]'
                              }`}
                            >
                              <span
                                className="h-3 w-3 rounded-full border border-[#1E1D1B]"
                                style={{ backgroundColor: opt.swatch }}
                              />
                              <span>{opt.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-black">荧光黄：</span>
                          {HIGHLIGHT_PRESETS.map((preset) => (
                            <button
                              key={preset.hex}
                              type="button"
                              title={preset.label}
                              onClick={() =>
                                void updatePreferences({ highlightYellow: preset.hex })
                              }
                              className={`h-5 w-5 rounded-md border-[1.5px] border-[var(--ink)] transition-transform ${
                                (preferences.highlightYellow ?? '#FFE77A').toUpperCase() ===
                                preset.hex
                                  ? 'scale-110 shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                                  : 'opacity-80 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: preset.hex }}
                            />
                          ))}
                          <input
                            type="color"
                            value={preferences.highlightYellow || '#FFE77A'}
                            onChange={(e) =>
                              void updatePreferences({
                                highlightYellow: e.target.value.toUpperCase(),
                              })
                            }
                            aria-label="自定义荧光黄色"
                            className="h-5 w-6 cursor-pointer rounded border-[1.5px] border-[var(--ink)] bg-transparent p-0"
                          />
                        </div>

                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-black">默认思考：</span>
                          {DEFAULT_EFFORT_OPTIONS.map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                void updatePreferences({ defaultReasoningEffort: opt.value })
                              }
                              className={`rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[11px] font-black ${
                                preferences.defaultReasoningEffort === opt.value
                                  ? 'fill-sky'
                                  : 'bg-[var(--bg-muted)]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {prefNotice && (
                      <p className="text-[11px] font-black text-[var(--em-green)]">{prefNotice}</p>
                    )}
                  </div>

                  {/* Dynamic Context Budget & Harness Runtime Controls */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-muted)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Gauge className="w-4 h-4 stroke-[2.5]" />
                        <h3 className="text-sm font-black">单次对话记忆容量（全局生效）</h3>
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
                          <span>长对话自动精简</span>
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
                        <span>AI 改动留痕检查</span>
                      </label>
                    </div>
                  </div>

                  {/* Optional Separate Vision Model */}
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
                          2. 可选独立看图模型
                        </span>
                      </label>
                      {vision.enabled && (
                        <button
                          type="button"
                          onClick={() => void handleTest('vision')}
                          disabled={testingRole !== null}
                          className="ink-btn fill-sky px-2.5 py-1 text-xs"
                        >
                          {testingRole === 'vision' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Zap className="w-3.5 h-3.5" />
                          )}
                          <span>测试看图模型</span>
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      {detectedSupportsVision
                        ? '当前主模型已原生支持看图，网课截帧会自动直连主模型；只有想改用其他专用看图模型时才需勾选。'
                        : '当主模型为纯文本模型时，勾选此处可让网课截帧先经看图模型解析板书/PPT 再交给主模型精讲。'}
                    </p>

                    {vision.enabled && (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[11px] font-black mb-1">Provider</label>
                            <select
                              value={vision.provider}
                              onChange={(e) =>
                                updateProvider(
                                  setVision,
                                  'vision',
                                  e.target.value as ProviderKind,
                                )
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
                                : '看图模型 API Key（Qwen-VL / OpenAI / Gemini）'
                            }
                            className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                          />
                          {renderTestBadge('vision')}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Optional Transcription (Whisper) Slot */}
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
                        3. 可选语音转写（无字幕网课与音频资料）
                      </span>
                    </label>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      启用后，网课窗口捕获可同步录音转字幕，也可以直接把本地音频/视频转成带时间戳的文本。
                    </p>

                    {transcription.enabled && (
                      <>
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
                              <option value="openai-compatible">
                                OpenAI 兼容接口 (Whisper API)
                              </option>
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
                      </>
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
                /* TAB 2: Mobile & Away Access */
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                          <Smartphone className="w-4 h-4" />
                          手机与外出连接
                        </h3>
                        {isDesktopApp() && (
                          <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                            桌面程序模式
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                        同 Wi-Fi 直接扫码使用；外出时可填写自己的远程访问地址并开启访问密码。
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
                        {networkInfo?.publicUrl ? '外网地址二维码' : '局域网扫码连接'}
                      </span>
                    </div>

                    <div className="sm:col-span-7 space-y-2.5">
                      <div className="rounded-xl border-2 border-[var(--ink)] fill-cream p-3 space-y-2">
                        {networkInfo?.publicUrl && (
                          <div>
                            <p className="text-xs font-black mb-1 flex items-center gap-1">
                              <Globe className="w-3.5 h-3.5" />
                              <span>外网访问地址：</span>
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
                          <p className="text-xs font-black mb-1">同 Wi-Fi 访问地址：</p>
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
                              当前仅本机可用（http://127.0.0.1:{networkInfo?.webPort ?? 5173}）
                            </p>
                          )}
                        </div>

                        {networkInfo && (
                          <p className="text-[11px] font-bold text-[var(--ink-muted)]">
                            {networkInfo.webPort === networkInfo.port
                              ? `当前服务端口 :${networkInfo.port}`
                              : `页面端口 :${networkInfo.webPort} · 当前服务端口 :${networkInfo.port}`}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Remote Access Password & Address Panel */}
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
                          开启外出访问密码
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
                        <span>生成密码</span>
                      </button>
                    </div>

                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      开启后，在当前电脑直接用无需密码；从手机或外网访问时需输入此密码。
                    </p>

                    {freshGeneratedToken && (
                      <div className="rounded-lg border-2 border-[var(--ink)] fill-cream p-2.5 space-y-1">
                        <p className="text-[11px] font-black">
                          新生成的访问密码（仅展示这一次，请复制保存）：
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
                            {copiedText === freshGeneratedToken ? '已复制' : '复制密码'}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-black mb-1">
                          外网访问地址（可选）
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
                          访问密码（留空保持不变）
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
                              : '点击上方「生成密码」或自行输入'
                          }
                          className="ink-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>

                    <details className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-2">
                      <summary className="cursor-pointer text-[11.5px] font-black text-[var(--ink)]">
                        外出不在同一 Wi-Fi 怎么连？
                      </summary>
                      <p className="mt-1.5 text-[11px] font-bold leading-relaxed text-[var(--ink-soft)]">
                        可以使用常见远程工具（如 Tailscale 私人组网、Cloudflare Tunnel、cpolar 或个人反向代理），把本机{' '}
                        <code className="rounded border border-[var(--ink)] bg-[var(--bg-muted)] px-1 py-0.5">
                          http://127.0.0.1:{activePort}
                        </code>{' '}
                        映射为外部访问地址后填到上方，并开启访问密码即可安全连接。
                      </p>
                    </details>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs font-black text-[var(--em-green)]">
                        {remoteNotice ?? ''}
                      </span>
                      <button
                        type="submit"
                        disabled={saving}
                        className="ink-btn fill-cream px-3.5 py-1.5 text-xs"
                      >
                        {saving ? '保存中...' : '保存连接设置'}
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

                  {/* Section 2: MCP External Tool Servers */}
                  <div className="border-t-2 border-dashed border-[var(--ink-muted)] pt-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                          <Plug className="w-4 h-4" />
                          MCP 外部工具 ({mcpServers.length})
                        </h3>
                        <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                          连接外部 HTTP 或本地 Stdio MCP 服务，已发现的工具会自动挂载给 AI 使用。
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void loadMcpServers()}
                          disabled={mcpLoading}
                          className="ink-btn fill-sky px-2.5 py-1 text-xs"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${mcpLoading ? 'animate-spin' : ''}`} />
                          <span>刷新</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMcpError(null);
                            setMcpFormOpen((v) => !v);
                          }}
                          className="ink-btn fill-cream px-2.5 py-1 text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{mcpFormOpen ? '收起表单' : '添加服务'}</span>
                        </button>
                      </div>
                    </div>

                    {mcpError && (
                      <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                        {mcpError}
                      </div>
                    )}

                    {mcpFormOpen && (
                      <form
                        onSubmit={handleAddMcpServer}
                        className="rounded-xl border-2 border-[var(--ink)] fill-cream p-3 space-y-2.5"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-black mb-1">服务名称</label>
                            <input
                              type="text"
                              value={mcpName}
                              onChange={(e) => setMcpName(e.target.value)}
                              placeholder="例如：本地文档检索 / GitHub MCP"
                              className="ink-input w-full px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-black mb-1">连接方式</label>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setMcpTransport('http')}
                                className={`ink-btn flex-1 py-1.5 text-xs ${
                                  mcpTransport === 'http'
                                    ? 'fill-sky'
                                    : 'bg-[var(--bg-surface)]'
                                }`}
                              >
                                HTTP
                              </button>
                              <button
                                type="button"
                                onClick={() => setMcpTransport('stdio')}
                                className={`ink-btn flex-1 py-1.5 text-xs ${
                                  mcpTransport === 'stdio'
                                    ? 'fill-mint'
                                    : 'bg-[var(--bg-surface)]'
                                }`}
                              >
                                Stdio 本地命令
                              </button>
                            </div>
                          </div>
                        </div>

                        {mcpTransport === 'http' ? (
                          <div className="space-y-2">
                            <div>
                              <label className="block text-[11px] font-black mb-1">
                                HTTP 服务地址 (JSON-RPC 2.0)
                              </label>
                              <input
                                type="url"
                                value={mcpUrl}
                                onChange={(e) => setMcpUrl(e.target.value)}
                                placeholder="http://127.0.0.1:8787/mcp"
                                className="ink-input w-full px-2.5 py-1.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-black mb-1">
                                请求头（可选，每行一条 Key: Value，保存后不回显明文）
                              </label>
                              <textarea
                                rows={2}
                                value={mcpHeadersText}
                                onChange={(e) => setMcpHeadersText(e.target.value)}
                                placeholder="Authorization: Bearer your-token"
                                className="ink-input w-full px-2.5 py-1.5 text-xs font-mono"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[11px] font-black mb-1">启动命令</label>
                                <input
                                  type="text"
                                  value={mcpCommand}
                                  onChange={(e) => setMcpCommand(e.target.value)}
                                  placeholder="npx / node / python"
                                  className="ink-input w-full px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-black mb-1">
                                  参数（空格分隔，含空格路径请加引号）
                                </label>
                                <input
                                  type="text"
                                  value={mcpArgsText}
                                  onChange={(e) => setMcpArgsText(e.target.value)}
                                  placeholder="-y @modelcontextprotocol/server-everything"
                                  className="ink-input w-full px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                            </div>
                            <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                              本地子进程会自动移除所有 API 密钥与口令环境变量。
                            </p>
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setMcpFormOpen(false)}
                            className="ink-btn px-3 py-1 text-xs"
                          >
                            取消
                          </button>
                          <button
                            type="submit"
                            disabled={mcpSubmitting || !mcpName.trim()}
                            className="ink-btn fill-mint px-3.5 py-1 text-xs"
                          >
                            {mcpSubmitting ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>添加中...</span>
                              </>
                            ) : (
                              <span>保存并连接</span>
                            )}
                          </button>
                        </div>
                      </form>
                    )}

                    {mcpServers.length === 0 ? (
                      <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-4 text-center space-y-1">
                        <p className="text-xs font-black">尚未添加外部 MCP 服务</p>
                        <p className="text-[11px] font-semibold text-[var(--ink-soft)]">
                          点击右上角「添加服务」，可接入兼容标准 MCP 协议的外部工具服务。
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {mcpServers.map((server) => {
                          const status = mcpStatuses[server.id];
                          const isRefreshing = mcpRefreshingId === server.id;
                          const isConfirming = confirmDeleteMcpId === server.id;
                          const toolCount = status?.toolCount ?? status?.tools?.length ?? 0;

                          return (
                            <div
                              key={server.id}
                              className={`rounded-xl border-2 border-[var(--ink)] p-3 space-y-2 ${
                                server.enabled
                                  ? 'bg-[var(--bg-surface)]'
                                  : 'bg-[var(--bg-muted)] opacity-80'
                              }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-xs font-black">{server.name}</span>
                                    <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-1.5 py-0 text-[10px] font-black uppercase">
                                      {server.transport}
                                    </span>
                                    <span
                                      className={`rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0 text-[10px] font-black ${
                                        !server.enabled
                                          ? 'bg-[var(--bg-muted)]'
                                          : status?.connected
                                            ? 'fill-mint'
                                            : 'fill-coral'
                                      }`}
                                    >
                                      {!server.enabled
                                        ? '已停用'
                                        : status?.connected
                                          ? `已连接 · ${toolCount} 个工具`
                                          : '未连接'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] font-mono text-[var(--ink-soft)] truncate">
                                    {server.transport === 'http'
                                      ? server.url
                                      : `${server.command ?? ''} ${(server.args ?? []).join(' ')}`.trim()}
                                  </p>
                                  {server.hasHeaders && (
                                    <p className="text-[10.5px] font-bold text-[var(--ink-muted)]">
                                      已配置请求头：
                                      {server.headerKeys && server.headerKeys.length > 0
                                        ? server.headerKeys.join(', ')
                                        : '已加密保存'}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => void handleRefreshMcpServer(server.id)}
                                    disabled={!server.enabled || isRefreshing}
                                    title="重新连接并拉取工具列表"
                                    className="ink-btn fill-sky px-2 py-1 text-[11px]"
                                  >
                                    <RefreshCw
                                      className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`}
                                    />
                                    <span>刷新工具</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleMcpServer(server)}
                                    className={`ink-btn px-2 py-1 text-[11px] ${
                                      server.enabled ? 'bg-[var(--bg-surface)]' : 'fill-mint'
                                    }`}
                                  >
                                    {server.enabled ? '停用' : '启用'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isConfirming) {
                                        setConfirmDeleteMcpId(null);
                                        void handleDeleteMcpServer(server.id);
                                      } else {
                                        setConfirmDeleteMcpId(server.id);
                                      }
                                    }}
                                    className={`ink-btn px-2 py-1 text-[11px] ${
                                      isConfirming ? 'fill-coral' : 'bg-[var(--bg-surface)]'
                                    }`}
                                    title="删除此 MCP 服务"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    {isConfirming && <span>确认删?</span>}
                                  </button>
                                </div>
                              </div>

                              {status?.lastError && (
                                <div className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 text-[11px] font-bold">
                                  连接提示：{status.lastError}
                                </div>
                              )}

                              {status?.tools && status.tools.length > 0 && (
                                <details className="pt-0.5">
                                  <summary className="cursor-pointer text-[11px] font-black text-[var(--ink-soft)] hover:text-[var(--ink)]">
                                    查看已挂载工具 ({status.tools.length})
                                  </summary>
                                  <div className="mt-1.5 space-y-1 max-h-40 overflow-y-auto ink-scroll">
                                    {status.tools.map((t) => (
                                      <div
                                        key={t.name}
                                        className="rounded-lg border border-[var(--ink)]/40 bg-[var(--bg-muted)] px-2 py-1 text-[11px]"
                                      >
                                        <code className="font-mono font-black">{t.name}</code>
                                        {t.description && (
                                          <p className="text-[10.5px] font-semibold text-[var(--ink-soft)] mt-0.5">
                                            {t.description}
                                          </p>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                </details>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Section 3: Safe Runtime Diagnostics Card */}
                  <div className="border-t-2 border-dashed border-[var(--ink-muted)] pt-3.5">
                    <div className="rounded-xl border-2 border-[var(--ink)] fill-paper p-3 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-black tracking-tight flex items-center gap-1.5">
                            <Activity className="w-4 h-4" />
                            应用诊断
                          </h3>
                          <p className="text-[11px] font-bold text-[var(--ink-soft)] mt-0.5">
                            汇集脱敏后的启动日志、最近报错与运行记录，不会包含 API 密钥或访问密码。
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyDiagnostics()}
                            disabled={diagLoading}
                            className="ink-btn fill-sky px-2.5 py-1 text-xs"
                          >
                            {diagLoading ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>复制诊断信息</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleAskAIDiagnose}
                            className="ink-btn fill-cream px-2.5 py-1 text-xs"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>让 AI 诊断最近异常</span>
                          </button>
                        </div>
                      </div>

                      {diagBundle && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--ink-soft)]">
                          <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5">
                            版本 v{diagBundle.appVersion}
                          </span>
                          <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5">
                            最近报错 {diagBundle.recentErrors.length} 条
                          </span>
                          <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5">
                            启动日志 {diagBundle.bootLogTail.length} 行
                          </span>
                        </div>
                      )}

                      {diagNotice && (
                        <p className="text-[11px] font-black text-[var(--em-green)]">
                          {diagNotice}
                        </p>
                      )}
                    </div>
                  </div>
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
