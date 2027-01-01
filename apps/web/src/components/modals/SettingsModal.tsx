import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  Award,
  Brain,
  Check,
  Code2,
  Copy,
  Database,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Gauge,
  Globe,
  HardDrive,
  KeyRound,
  Languages,
  Loader2,
  Lock,
  Mic,
  Monitor,
  Network,
  Palette,
  Play,
  Plug,
  Plus,
  QrCode,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Terminal,
  Trash2,
  Unlink,
  Unlock,
  Upload,
  Wifi,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {
  CloudflareTunnelMode,
  DesktopCloseBehavior,
  DesktopTunnelStatus,
  DiagnosticsBundle,
  McpServerStatus,
  ModelCapabilityInfo,
  NetworkInfoResponse,
  ProviderKind,
  PublicMcpServerConfig,
  RuntimeMode,
  UIPreferences,
} from '@learning-os/shared';
import webPkg from '../../../package.json';
import * as api from '../../lib/api';
import {
  getDesktopTunnelStatus,
  isDesktopApp,
  pickDesktopTunnelBinary,
  startDesktopTunnel,
  stopDesktopTunnel,
  subscribeDesktopTunnelStatus,
} from '../../lib/desktop';
import { processCustomMascotFile, resolveActiveMascot } from '../../lib/mascots';
import { STUDY_STAMP_DEFS } from '../../lib/studyStamps';
import { useOsI18n, type OsMessageKey } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';

const APP_PACKAGE_VERSION =
  typeof webPkg?.version === 'string' && webPkg.version.trim()
    ? webPkg.version.trim()
    : '0.1.0';

function formatBytesHuman(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${safe} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(safe < 10 * 1024 ? 1 : 0)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// -------------------- Pure-TS ISO/IEC 18004 QR Code SVG Generator (V1-V10, EC Level M, Byte Mode) --------------------
// Used when switching QR codes across Wi-Fi LAN / Tailscale / Public URLs on the client without extra server requests.

interface QrVersionSpec {
  version: number;
  size: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1Data: number;
  g2Blocks: number;
  g2Data: number;
  align: number[];
}

const QR_LEVEL_M_SPECS: QrVersionSpec[] = [
  { version: 1, size: 21, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, align: [] },
  { version: 2, size: 25, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  { version: 3, size: 29, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  { version: 4, size: 33, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  { version: 5, size: 37, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  { version: 6, size: 41, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  { version: 7, size: 45, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  { version: 8, size: 49, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
  { version: 9, size: 53, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 26, 46] },
  { version: 10, size: 57, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, align: [6, 28, 50] },
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsComputeRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(gen.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], factor);
    }
    gen = next;
  }
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecLen - 1] = gfMul(gen[ecLen], factor);
  }
  return rem;
}

function computeQrFormatBits(mask: number): number {
  // Error Correction Level M = 0b00
  const data = (0 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeQrVersionBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function generateLocalQrSvg(text: string): string | null {
  if (!text) return null;
  const bytes = new TextEncoder().encode(text);
  const spec = QR_LEVEL_M_SPECS.find((s) => {
    const totalData = s.g1Blocks * s.g1Data + s.g2Blocks * s.g2Data;
    const countBits = s.version <= 9 ? 8 : 16;
    return 4 + countBits + bytes.length * 8 <= totalData * 8;
  });
  if (!spec) return null;

  const totalDataCw = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const terminatorLen = Math.min(4, totalDataCw * 8 - bits.length);
  for (let i = 0; i < terminatorLen; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCw = new Uint8Array(totalDataCw);
  let cwIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | bits[i + b];
    dataCw[cwIdx++] = val;
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (cwIdx < totalDataCw) {
    dataCw[cwIdx++] = padBytes[padIdx % 2];
    padIdx += 1;
  }

  // Split into RS blocks and interleave
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const block = dataCw.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const block = dataCw.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeRemainder(block, spec.ecPerBlock));
  }

  const stream: number[] = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of dataBlocks) {
      if (i < b.length) stream.push(b[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const e of ecBlocks) {
      stream.push(e[i]);
    }
  }

  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const placeFinder = (row: number, col: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const r = row + dy;
        const c = col + dx;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const dark =
          inOuter &&
          (dy === 0 ||
            dy === 6 ||
            dx === 0 ||
            dx === 6 ||
            (dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns (skip only the 3 finder corners, NOT timing-line centers)
  for (const r of spec.align) {
    for (const c of spec.align) {
      const inFinder =
        (r <= 8 && c <= 8) ||
        (r <= 8 && c >= size - 8) ||
        (r >= size - 8 && c <= 8);
      if (inFinder) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const dark = Math.max(Math.abs(dy), Math.abs(dx)) !== 1;
          setFunc(r + dy, c + dx, dark);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info for V7..V10
  if (spec.version >= 7) {
    const vBits = computeQrVersionBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  // Place data bits in zig-zag order
  let bitIdx = 0;
  const totalBits = stream.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (!isFunc[r][c]) {
          let dark = 0;
          if (bitIdx < totalBits) {
            dark = (stream[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx += 1;
          }
          grid[r][c] = dark;
        }
      }
    }
  }

  const maskBit = (mask: number, r: number, c: number): boolean => {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  };

  const applyFormat = (mat: Uint8Array[], mask: number) => {
    const fBits = computeQrFormatBits(mask);
    for (let i = 0; i <= 5; i++) mat[8][i] = (fBits >> (14 - i)) & 1;
    mat[8][7] = (fBits >> 8) & 1;
    mat[8][8] = (fBits >> 7) & 1;
    mat[7][8] = (fBits >> 6) & 1;
    for (let i = 0; i <= 5; i++) mat[5 - i][8] = (fBits >> (5 - i)) & 1;
    for (let i = 0; i < 7; i++) mat[size - 1 - i][8] = (fBits >> (14 - i)) & 1;
    for (let i = 0; i < 8; i++) mat[8][size - 8 + i] = (fBits >> (7 - i)) & 1;
  };

  const scoreMatrix = (mat: Uint8Array[]): number => {
    let penalty = 0;
    for (let r = 0; r < size; r++) {
      let runColor = mat[r][0];
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (mat[r][c] === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = mat[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runColor = mat[0][c];
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (mat[r][c] === runColor) {
          runLen += 1;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = mat[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = mat[r][c];
        if (v === mat[r][c + 1] && v === mat[r + 1][c] && v === mat[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) darkCount += mat[r][c];
    }
    const pctDiff = Math.abs(darkCount * 100 - size * size * 50);
    penalty += Math.floor(pctDiff / (size * size * 5)) * 10;
    return penalty;
  };

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestMat: Uint8Array[] = grid;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = grid.map((row, r) => {
      const next = new Uint8Array(row);
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskBit(mask, r, c)) next[c] ^= 1;
      }
      return next;
    });
    applyFormat(candidate, mask);
    const sc = scoreMatrix(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = mask;
      bestMat = candidate;
    }
  }
  void bestMask;

  const quiet = 1;
  const viewSize = size + quiet * 2;
  const rects: string[] = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (bestMat[r][c]) {
        rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#FAF6EC"/><path fill="#1E1D1B" d="${rects.join('')}"/></svg>`;
}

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

interface PetAiDraft {
  enabled: boolean;
  usePrimaryApi: boolean;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  apiKey: string;
  personaPrompt: string;
  autoReact: boolean;
}

interface TunnelDraft {
  mode: CloudflareTunnelMode;
  autoStart: boolean;
  binaryPath: string;
  tunnelToken: string;
  customDomain: string;
}

function extractCleanCloudflareToken(raw: string): { token: string; extracted: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { token: '', extracted: false };
  const tokenFlagMatch = trimmed.match(/--token(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  if (tokenFlagMatch) {
    const tok = (tokenFlagMatch[1] ?? tokenFlagMatch[2] ?? tokenFlagMatch[3] ?? '').trim();
    if (tok) return { token: tok, extracted: true };
  }
  const installMatch = trimmed.match(/service\s+install\s+(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  if (installMatch) {
    const tok = (installMatch[1] ?? installMatch[2] ?? installMatch[3] ?? '').trim();
    if (tok) return { token: tok, extracted: true };
  }
  return { token: trimmed, extracted: false };
}

function normalizeTunnelDomainUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function createTunnelDraft(settings: SettingsSnapshot): TunnelDraft {
  const tunnel = settings?.tunnel;
  return {
    mode: tunnel?.mode === 'quick' ? 'quick' : 'named',
    autoStart: Boolean(tunnel?.autoStart),
    binaryPath: tunnel?.binaryPath ?? '',
    tunnelToken: '',
    customDomain: tunnel?.customDomain ?? '',
  };
}

interface DiscoveredModelsState {
  models: string[];
  modelDetails: ModelCapabilityInfo[];
  activeCapability?: ModelCapabilityInfo;
  error?: string;
}

const DISCOVERED_MODELS_CACHE = new Map<string, DiscoveredModelsState>();

function getDiscoveredModelsCacheKey(provider: ProviderKind, baseUrl: string): string {
  return `${provider}|${baseUrl.trim()}`;
}

const PET_AI_PRESETS: Array<{
  id: 'hajimi' | 'senior' | 'coach' | 'roast';
  labelKey: OsMessageKey;
  promptKey: OsMessageKey;
  fill: string;
}> = [
  {
    id: 'hajimi',
    labelKey: 'fun.petAi.preset.hajimi.label',
    promptKey: 'fun.petAi.preset.hajimi.prompt',
    fill: 'fill-cream',
  },
  {
    id: 'senior',
    labelKey: 'fun.petAi.preset.senior.label',
    promptKey: 'fun.petAi.preset.senior.prompt',
    fill: 'fill-mint',
  },
  {
    id: 'coach',
    labelKey: 'fun.petAi.preset.coach.label',
    promptKey: 'fun.petAi.preset.coach.prompt',
    fill: 'fill-sky',
  },
  {
    id: 'roast',
    labelKey: 'fun.petAi.preset.roast.label',
    promptKey: 'fun.petAi.preset.roast.prompt',
    fill: 'fill-coral',
  },
];

type SettingsSnapshot = ReturnType<typeof useOSStore.getState>['settings'];

function createPrimaryDraft(settings: SettingsSnapshot): EndpointDraft {
  return {
    provider: settings?.primary?.provider ?? 'deepseek',
    baseUrl: settings?.primary?.baseUrl ?? 'https://api.deepseek.com/v1',
    model: settings?.primary?.model ?? 'deepseek-chat',
    apiKey: '',
  };
}

function createVisionDraft(settings: SettingsSnapshot): EndpointDraft {
  return {
    provider: settings?.vision?.provider ?? 'openai-compatible',
    baseUrl: settings?.vision?.baseUrl ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: settings?.vision?.model ?? 'qwen-vl-plus',
    apiKey: '',
    enabled: Boolean(settings?.vision?.enabled),
  };
}

function createTranscriptionDraft(settings: SettingsSnapshot): TranscriptionDraft {
  return {
    enabled: Boolean(settings?.transcription?.enabled),
    provider: settings?.transcription?.provider ?? 'openai-compatible',
    baseUrl: settings?.transcription?.baseUrl || 'https://api.openai.com/v1',
    model: settings?.transcription?.model || 'whisper-1',
    apiKey: '',
  };
}

function createRemoteAccessDraft(settings: SettingsSnapshot): RemoteAccessDraft {
  return {
    enabled: Boolean(settings?.remoteAccess?.enabled),
    publicUrl: settings?.remoteAccess?.publicUrl ?? '',
    accessToken: '',
  };
}

function createPetAiDraft(settings: SettingsSnapshot): PetAiDraft {
  const pet = settings?.petAi;
  return {
    enabled: Boolean(pet?.enabled),
    usePrimaryApi: pet?.usePrimaryApi ?? true,
    provider: pet?.provider ?? 'deepseek',
    baseUrl: pet?.baseUrl || 'https://api.deepseek.com/v1',
    model: pet?.model || 'deepseek-chat',
    apiKey: '',
    personaPrompt: pet?.personaPrompt ?? '',
    autoReact: Boolean(pet?.autoReact),
  };
}

function createInitialAvailableModels(
  settings: SettingsSnapshot,
): Partial<Record<RoleKey, DiscoveredModelsState>> {
  const initial: Partial<Record<RoleKey, DiscoveredModelsState>> = {};
  if (settings?.primary) {
    const cached = DISCOVERED_MODELS_CACHE.get(
      getDiscoveredModelsCacheKey(settings.primary.provider, settings.primary.baseUrl),
    );
    if (cached) {
      initial.primary = cached;
    }
  }
  if (settings?.vision) {
    const cached = DISCOVERED_MODELS_CACHE.get(
      getDiscoveredModelsCacheKey(settings.vision.provider, settings.vision.baseUrl),
    );
    if (cached) {
      initial.vision = cached;
    }
  }
  return initial;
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
  labelKey: OsMessageKey;
  swatch: string;
}> = [
  { value: 'warm', labelKey: 'settings.appearance.tint.warm', swatch: '#FAF6EC' },
  { value: 'ivory', labelKey: 'settings.appearance.tint.ivory', swatch: '#FDFCF8' },
  { value: 'sage', labelKey: 'settings.appearance.tint.sage', swatch: '#EEF5EC' },
  { value: 'cool', labelKey: 'settings.appearance.tint.cool', swatch: '#EEF3FA' },
];

const HIGHLIGHT_PRESETS: Array<{ hex: string; labelKey: OsMessageKey }> = [
  { hex: '#FFE77A', labelKey: 'settings.appearance.hlWarm' },
  { hex: '#FFF199', labelKey: 'settings.appearance.hlLemon' },
  { hex: '#FFD966', labelKey: 'settings.appearance.hlAmber' },
];

const DEFAULT_EFFORT_OPTIONS: Array<{
  value: UIPreferences['defaultReasoningEffort'];
  labelKey: OsMessageKey;
}> = [
  { value: 'low', labelKey: 'settings.appearance.effortLow' },
  { value: 'medium', labelKey: 'settings.appearance.effortMed' },
  { value: 'high', labelKey: 'settings.appearance.effortHigh' },
];

const DESKTOP_CLOSE_OPTIONS: Array<{
  value: DesktopCloseBehavior;
  labelKey: OsMessageKey;
  activeFill: string;
}> = [
  { value: 'ask', labelKey: 'settings.desktopClose.ask', activeFill: 'fill-cream' },
  { value: 'tray', labelKey: 'settings.desktopClose.tray', activeFill: 'fill-mint' },
  { value: 'quit', labelKey: 'settings.desktopClose.quit', activeFill: 'fill-coral' },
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

const MAX_LEARNER_MEMORY_CHARS = 16_384;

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
  return (
    <AnimatePresence>
      {settingsOpen && <SettingsModalInner key="settings-modal-inner" />}
    </AnimatePresence>
  );
}

function SettingsModalInner() {
  const { locale, setLocale, t } = useOsI18n();
  const settingsTab = useOSStore((s) => s.settingsTab);
  const settings = useOSStore((s) => s.settings);
  const preferences = useOSStore((s) => s.preferences);
  const runtimeMode = useOSStore((s) => s.runtimeMode);
  const runtimeCapabilities = useOSStore((s) => s.runtimeCapabilities);
  const plugins = useOSStore((s) => s.plugins);
  const peerSyncConfig = useOSStore((s) => s.peerSyncConfig);
  const peerCatalog = useOSStore((s) => s.peerCatalog);
  const peerCatalogLoading = useOSStore((s) => s.peerCatalogLoading);
  const peerCatalogError = useOSStore((s) => s.peerCatalogError);
  const storageBreakdown = useOSStore((s) => s.storageBreakdown);
  const storageBreakdownLoading = useOSStore((s) => s.storageBreakdownLoading);
  const syncState = useOSStore((s) => s.syncState);
  const customTools = useOSStore((s) => s.customTools);
  const learnerMemoryRevision = useOSStore((s) => s.learnerMemoryRevision);
  const mascotEnabled = useOSStore((s) => s.mascotEnabled);
  const mascotId = useOSStore((s) => s.mascotId);
  const customMascot = useOSStore((s) => s.customMascot);
  const desktopPetOpen = useOSStore((s) => s.desktopPetOpen);
  const studyStampStats = useOSStore((s) => s.studyStampStats);
  const setSettingsOpen = useOSStore((s) => s.setSettingsOpen);
  const setSettingsTab = useOSStore((s) => s.setSettingsTab);
  const setMascotEnabled = useOSStore((s) => s.setMascotEnabled);
  const setCustomMascot = useOSStore((s) => s.setCustomMascot);
  const launchDesktopPet = useOSStore((s) => s.launchDesktopPet);
  const dismissDesktopPet = useOSStore((s) => s.dismissDesktopPet);
  const setStampsOpen = useOSStore((s) => s.setStampsOpen);
  const saveSettings = useOSStore((s) => s.saveSettings);
  const updatePreferences = useOSStore((s) => s.updatePreferences);
  const resetPreferences = useOSStore((s) => s.resetPreferences);
  const bootstrap = useOSStore((s) => s.bootstrap);
  const syncNow = useOSStore((s) => s.syncNow);
  const switchRuntimeMode = useOSStore((s) => s.switchRuntimeMode);
  const loadPeerCatalog = useOSStore((s) => s.loadPeerCatalog);
  const updatePeerSyncConfig = useOSStore((s) => s.updatePeerSyncConfig);
  const pruneLocalPlugin = useOSStore((s) => s.pruneLocalPlugin);
  const refreshStorageBreakdown = useOSStore((s) => s.refreshStorageBreakdown);
  const clearLocalBlobs = useOSStore((s) => s.clearLocalBlobs);
  const clearLocalChats = useOSStore((s) => s.clearLocalChats);
  const goHome = useOSStore((s) => s.goHome);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const refreshCustomTools = useOSStore((s) => s.refreshCustomTools);
  const toggleCustomTool = useOSStore((s) => s.toggleCustomTool);
  const removeCustomTool = useOSStore((s) => s.removeCustomTool);

  const isStandalone = runtimeMode === 'standalone';
  const desktopApp = isDesktopApp();

  const [primary, setPrimary] = useState<EndpointDraft>(() => createPrimaryDraft(settings));
  const [vision, setVision] = useState<EndpointDraft>(() => createVisionDraft(settings));
  const [transcription, setTranscription] = useState<TranscriptionDraft>(() =>
    createTranscriptionDraft(settings),
  );
  const [remoteAccess, setRemoteAccess] = useState<RemoteAccessDraft>(() =>
    createRemoteAccessDraft(settings),
  );
  const [petAi, setPetAi] = useState<PetAiDraft>(() => createPetAiDraft(settings));
  const [tunnelDraft, setTunnelDraft] = useState<TunnelDraft>(() => createTunnelDraft(settings));
  const [tunnelStatus, setTunnelStatus] = useState<DesktopTunnelStatus | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState<'starting' | 'stopping' | 'saving' | null>(null);
  const [tunnelNotice, setTunnelNotice] = useState<string | null>(null);
  const [tunnelError, setTunnelError] = useState<string | null>(null);
  const tunnelImportInputRef = useRef<HTMLInputElement | null>(null);
  const [compactionPct, setCompactionPct] = useState(() => settings?.compactionThresholdPct ?? 75);
  const [maxTokens, setMaxTokens] = useState(() => settings?.maxContextTokens ?? 128_000);
  const [budgetMode, setBudgetMode] = useState<ContextBudgetMode>(
    () => settings?.contextBudgetMode ?? 'agile',
  );
  const [customCeilingUnlocked, setCustomCeilingUnlocked] = useState(() =>
    Boolean(
      settings?.primaryModelContextLimit &&
        settings.maxContextTokens > settings.primaryModelContextLimit,
    ),
  );
  const [permissionGate, setPermissionGate] = useState(
    () => settings?.permissionGateEnabled ?? false,
  );

  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [testingRole, setTestingRole] = useState<RoleKey | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<RoleKey, api.TestSettingsResult>>
  >({});
  const [fetchingModelsRole, setFetchingModelsRole] = useState<RoleKey | null>(null);
  const [availableModels, setAvailableModels] = useState<
    Partial<Record<RoleKey, DiscoveredModelsState>>
  >(() => createInitialAvailableModels(settings));

  const [networkInfo, setNetworkInfo] = useState<NetworkInfoResponse | null>(null);
  const [loadingNetwork, setLoadingNetwork] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [selectedQrUrl, setSelectedQrUrl] = useState<string | null>(null);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [freshGeneratedToken, setFreshGeneratedToken] = useState<string | null>(null);

  // Runtime mode switch & standalone optional PC peer sync + storage management state
  const [switchingMode, setSwitchingMode] = useState(false);
  const [peerUrlDraft, setPeerUrlDraft] = useState(
    () => peerSyncConfig.serverUrl || api.getStoredServerBaseUrl(),
  );
  const [peerTokenDraft, setPeerTokenDraft] = useState('');
  const [peerSyncNotice, setPeerSyncNotice] = useState<string | null>(null);
  const [peerSyncLocalError, setPeerSyncLocalError] = useState<string | null>(null);
  const [confirmPruneId, setConfirmPruneId] = useState<string | null>(null);
  const [pruningPluginId, setPruningPluginId] = useState<string | null>(null);
  const [cleaningAction, setCleaningAction] = useState<'blobs' | 'chats' | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  const [memoryContent, setMemoryContent] = useState('');
  const [memoryUpdatedAt, setMemoryUpdatedAt] = useState<string | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memorySaving, setMemorySaving] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null);
  const [mascotUploadError, setMascotUploadError] = useState<string | null>(null);
  const settingsMascotInputRef = useRef<HTMLInputElement | null>(null);
  const hideFreshTokenTimerRef = useRef<number | null>(null);
  const [remoteNotice, setRemoteNotice] = useState<string | null>(null);
  const [serverUrlDraft, setServerUrlDraft] = useState(() => api.getStoredServerBaseUrl());
  const [serverUrlNotice, setServerUrlNotice] = useState<string | null>(null);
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

  // Sync drafts ONLY if settings/peerSyncConfig change externally after mount (0 post-mount setStates on open)
  const syncedSettingsRef = useRef<SettingsSnapshot>(settings);
  const syncedPeerUrlRef = useRef<string>(peerSyncConfig.serverUrl);
  useEffect(() => {
    const settingsChanged = syncedSettingsRef.current !== settings;
    const peerUrlChanged = syncedPeerUrlRef.current !== peerSyncConfig.serverUrl;
    if (!settingsChanged && !peerUrlChanged) return;
    syncedSettingsRef.current = settings;
    syncedPeerUrlRef.current = peerSyncConfig.serverUrl;

    if (peerUrlChanged) {
      setPeerUrlDraft(peerSyncConfig.serverUrl || api.getStoredServerBaseUrl());
    }
    if (settingsChanged && settings) {
      setPrimary(createPrimaryDraft(settings));
      setVision(createVisionDraft(settings));
      setTranscription(createTranscriptionDraft(settings));
      setRemoteAccess(createRemoteAccessDraft(settings));
      setPetAi(createPetAiDraft(settings));
      setTunnelDraft(createTunnelDraft(settings));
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
    }
  }, [settings, peerSyncConfig.serverUrl]);

  useEffect(() => {
    return () => {
      if (hideFreshTokenTimerRef.current !== null) {
        window.clearTimeout(hideFreshTokenTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setSettingsOpen]);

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

  // Silently auto-detect model capabilities only when not already cached for this provider+baseUrl
  useEffect(() => {
    if (settingsTab !== 'api' || !settings?.primary) return;
    if (!settings.primary.hasApiKey && settings.primary.provider !== 'ollama') return;

    const cacheKey = getDiscoveredModelsCacheKey(
      settings.primary.provider,
      settings.primary.baseUrl,
    );
    const cached = DISCOVERED_MODELS_CACHE.get(cacheKey);
    if (cached) {
      setAvailableModels((prev) =>
        prev.primary === cached ? prev : { ...prev, primary: cached },
      );
      return;
    }

    let cancelled = false;
    void api
      .fetchAvailableModels('primary')
      .then((res) => {
        if (cancelled || !res.ok) return;
        const nextEntry: DiscoveredModelsState = {
          models: res.models,
          modelDetails: res.modelDetails ?? [],
          activeCapability: res.activeCapability,
        };
        DISCOVERED_MODELS_CACHE.set(cacheKey, nextEntry);
        setAvailableModels((prev) => ({
          ...prev,
          primary: nextEntry,
        }));
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [
    settingsTab,
    settings?.primary?.hasApiKey,
    settings?.primary?.provider,
    settings?.primary?.baseUrl,
  ]);

  const loadNetwork = async () => {
    setLoadingNetwork(true);
    setNetworkError(null);
    try {
      const info = await api.fetchNetworkInfo();
      setNetworkInfo(info);
    } catch (err) {
      setNetworkError(err instanceof Error ? err.message : t('settings.mobile.errLoad'));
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
      setMcpError(err instanceof Error ? err.message : t('settings.mcp.errLoad'));
    } finally {
      setMcpLoading(false);
    }
  };

  const loadLearnerMemory = useCallback(async () => {
    setMemoryLoading(true);
    setMemoryError(null);
    try {
      const doc = await api.fetchLearnerMemory();
      setMemoryContent(doc.content);
      setMemoryUpdatedAt(doc.updatedAt);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : t('settings.memory.errLoad'));
    } finally {
      setMemoryLoading(false);
    }
  }, [t]);

  const handleSaveMemory = async () => {
    if (memorySaving) return;
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryNotice(null);
    try {
      const saved = await api.saveLearnerMemory(
        memoryContent.slice(0, MAX_LEARNER_MEMORY_CHARS),
      );
      setMemoryContent(saved.content);
      setMemoryUpdatedAt(saved.updatedAt);
      setMemoryNotice(t('settings.memory.saved'));
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : t('settings.memory.errSave'));
    } finally {
      setMemorySaving(false);
    }
  };

  const handleClearMemory = async () => {
    if (memorySaving) return;
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryNotice(null);
    try {
      const saved = await api.saveLearnerMemory('');
      setMemoryContent(saved.content);
      setMemoryUpdatedAt(saved.updatedAt);
      setMemoryNotice(t('settings.memory.cleared'));
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : t('settings.memory.errSave'));
    } finally {
      setMemorySaving(false);
    }
  };

  useEffect(() => {
    if (settingsTab !== 'tools') return;
    void loadLearnerMemory();
  }, [settingsTab, learnerMemoryRevision, loadLearnerMemory]);

  useEffect(() => {
    if (!desktopApp || settingsTab !== 'mobile') return;
    let cancelled = false;
    void getDesktopTunnelStatus().then((st) => {
      if (!cancelled && st) {
        setTunnelStatus(st);
      }
    });
    const unsubscribe = subscribeDesktopTunnelStatus((st) => {
      if (!cancelled) {
        setTunnelStatus(st);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [desktopApp, settingsTab]);

  useEffect(() => {
    if (settingsTab === 'mobile') {
      if (!desktopApp) {
        void refreshStorageBreakdown();
      }
      if (!isStandalone) {
        void loadNetwork();
      }
    } else if (settingsTab === 'tools') {
      if (runtimeCapabilities.canRunPythonTools) {
        void refreshCustomTools();
      }
      if (runtimeCapabilities.canUseMcp) {
        void loadMcpServers();
      }
    }
  }, [
    settingsTab,
    desktopApp,
    isStandalone,
    runtimeCapabilities.canRunPythonTools,
    runtimeCapabilities.canUseMcp,
    refreshCustomTools,
    refreshStorageBreakdown,
  ]);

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
    setPrefNotice(t('settings.appearance.resetNotice'));
    window.setTimeout(() => setPrefNotice(null), 1800);
  };

  const handleAddMcpServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = mcpName.trim();
    if (!name || mcpSubmitting) return;
    if (mcpTransport === 'http' && !mcpUrl.trim()) {
      setMcpError(t('settings.mcp.errUrlRequired'));
      return;
    }
    if (mcpTransport === 'stdio' && !mcpCommand.trim()) {
      setMcpError(t('settings.mcp.errCmdRequired'));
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
      setMcpError(err instanceof Error ? err.message : t('settings.mcp.errAdd'));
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
      setMcpError(err instanceof Error ? err.message : t('settings.mcp.errUpdate'));
    }
  };

  const handleRefreshMcpServer = async (id: string) => {
    setMcpRefreshingId(id);
    setMcpError(null);
    try {
      const status = await api.refreshMcpServer(id);
      setMcpStatuses((prev) => ({ ...prev, [id]: status }));
    } catch (err) {
      setMcpError(err instanceof Error ? err.message : t('settings.mcp.errRefresh'));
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
      setMcpError(err instanceof Error ? err.message : t('settings.mcp.errDelete'));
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
        setDiagNotice(t('settings.diag.copied'));
      } catch {
        setDiagNotice(t('settings.diag.clipboardBlocked'));
      }
    } catch (err) {
      setDiagNotice(
        err instanceof Error
          ? t('settings.diag.errFetch', { msg: err.message })
          : t('settings.diag.errFetchFallback'),
      );
    } finally {
      setDiagLoading(false);
    }
  };

  const handleAskAIDiagnose = () => {
    setSettingsOpen(false);
    goHome();
    void runOSCommand({
      message: t('settings.diag.aiPrompt'),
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
      settings?.primary?.model?.toLowerCase() === modelId &&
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
    const payload: Record<string, unknown> = {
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

    // Sync safety: only send petAi when editing in the Electron desktop app so web/mobile saves
    // preserve existing desktop petAi settings (including API key & persona) untouched.
    if (desktopApp) {
      const petAiPayload: Record<string, unknown> = {
        enabled: Boolean(petAi.enabled),
        usePrimaryApi: Boolean(petAi.usePrimaryApi),
        provider: petAi.provider,
        baseUrl: petAi.baseUrl.trim(),
        model: petAi.model.trim(),
        personaPrompt: petAi.personaPrompt.slice(0, 1200),
        autoReact: Boolean(petAi.autoReact),
      };
      if (petAi.apiKey.trim()) {
        petAiPayload.apiKey = petAi.apiKey.trim();
      }
      payload.petAi = petAiPayload;
    }

    return payload;
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    setSaveNotice(null);
    try {
      await saveSettings(buildPayload());
      setPrimary((p) => ({ ...p, apiKey: '' }));
      setVision((v) => ({ ...v, apiKey: '' }));
      setTranscription((tDraft) => ({ ...tDraft, apiKey: '' }));
      if (desktopApp) {
        setPetAi((p) => ({ ...p, apiKey: '' }));
      }
      setSaveNotice(t('settings.saveSuccess'));
    } catch (err) {
      setSaveNotice(
        err instanceof Error
          ? t('settings.saveFailed', { msg: err.message })
          : t('settings.saveFailedFallback'),
      );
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
      setRemoteNotice(t('settings.mobile.savedNotice'));
      await loadNetwork();
    } catch (err) {
      setRemoteNotice(
        err instanceof Error
          ? t('settings.saveFailed', { msg: err.message })
          : t('settings.saveFailedFallback'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateRemoteToken = async () => {
    setGeneratingToken(true);
    setRemoteNotice(null);
    try {
      const res = await api.generateRemoteToken();
      const updated = res.settings ?? (await api.fetchSettings());
      useOSStore.setState({ settings: updated });
      if (res.token) {
        setFreshGeneratedToken(res.token);
        setRemoteAccess((prev) => ({ ...prev, enabled: true, accessToken: '' }));
      }
      await loadNetwork();
      setRemoteNotice(t('settings.mobile.genPwdSuccess'));
    } catch (err) {
      setRemoteNotice(
        err instanceof Error
          ? t('settings.mobile.genPwdFail', { msg: err.message })
          : t('settings.mobile.genPwdFailFallback'),
      );
    } finally {
      setGeneratingToken(false);
    }
  };

  const handleSaveServerUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = serverUrlDraft.trim();
    if (!raw) {
      api.setStoredServerBaseUrl(null);
      setServerUrlDraft('');
      setServerUrlNotice(t('settings.mobile.serverUrlResetNotice'));
      await bootstrap();
      return;
    }
    const normalized = api.normalizeServerBaseUrl(raw);
    if (!normalized) {
      setServerUrlNotice(t('settings.mobile.serverUrlInvalid'));
      return;
    }
    api.setStoredServerBaseUrl(normalized);
    setServerUrlDraft(normalized);
    setServerUrlNotice(t('settings.mobile.serverUrlSaved'));
    await bootstrap();
    await syncNow();
  };

  const handleResetServerUrl = async () => {
    api.setStoredServerBaseUrl(null);
    setServerUrlDraft('');
    setServerUrlNotice(t('settings.mobile.serverUrlResetNotice'));
    await bootstrap();
  };

  const handleSwitchRuntimeMode = async (nextMode: RuntimeMode) => {
    if (switchingMode || nextMode === runtimeMode) return;
    setSwitchingMode(true);
    try {
      await switchRuntimeMode(nextMode);
    } finally {
      setSwitchingMode(false);
    }
  };

  const handleFetchPeerCatalog = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const normalized = api.normalizeServerBaseUrl(peerUrlDraft);
    if (!normalized) {
      setPeerSyncLocalError(t('settings.peerSync.invalidUrl'));
      return;
    }
    setPeerSyncLocalError(null);
    setPeerSyncNotice(null);
    setPeerUrlDraft(normalized);
    if (peerTokenDraft.trim()) {
      api.setStoredRemoteToken(peerTokenDraft.trim());
    }
    await updatePeerSyncConfig({ serverUrl: normalized });
    const effectiveToken = peerTokenDraft.trim() || api.getStoredRemoteToken() || undefined;
    await loadPeerCatalog(normalized, effectiveToken);
  };

  const handleTogglePeerLibrary = async (pluginId: string) => {
    const catalogIds = (peerCatalog?.plugins ?? []).map((p) => p.id);
    const currentSet = new Set(
      peerSyncConfig.selectedPluginIds === null
        ? catalogIds
        : peerSyncConfig.selectedPluginIds,
    );
    if (currentSet.has(pluginId)) {
      currentSet.delete(pluginId);
    } else {
      currentSet.add(pluginId);
    }
    await updatePeerSyncConfig({ selectedPluginIds: Array.from(currentSet) });
  };

  const handleSelectAllPeerLibraries = async () => {
    const catalogIds = (peerCatalog?.plugins ?? []).map((p) => p.id);
    await updatePeerSyncConfig({
      selectedPluginIds: catalogIds.length > 0 ? catalogIds : null,
    });
  };

  const handleClearPeerLibraries = async () => {
    await updatePeerSyncConfig({ selectedPluginIds: [] });
  };

  const handlePeerSyncNow = async () => {
    setPeerSyncLocalError(null);
    setPeerSyncNotice(null);
    const rawUrl = peerUrlDraft.trim() || peerSyncConfig.serverUrl.trim();
    const normalized = api.normalizeServerBaseUrl(rawUrl);
    if (!normalized) {
      setPeerSyncLocalError(t('settings.peerSync.invalidUrl'));
      return;
    }
    if (peerTokenDraft.trim()) {
      api.setStoredRemoteToken(peerTokenDraft.trim());
    }
    if (normalized !== peerSyncConfig.serverUrl) {
      await updatePeerSyncConfig({ serverUrl: normalized });
    }
    await syncNow();
    const latestSync = useOSStore.getState().syncState;
    if (latestSync.status === 'idle' && !latestSync.lastError) {
      setPeerSyncNotice(t('settings.peerSync.syncedNotice'));
    }
    void refreshStorageBreakdown();
  };

  const handleDisconnectPeer = async () => {
    setPeerSyncLocalError(null);
    await updatePeerSyncConfig({ serverUrl: '', serverRev: 0 });
    api.setStoredServerBaseUrl(null);
    api.setStoredRemoteToken(null);
    useOSStore.setState({ peerCatalog: null, peerCatalogError: null });
    setPeerUrlDraft('');
    setPeerTokenDraft('');
    setPeerSyncNotice(t('settings.peerSync.disconnectedNotice'));
  };

  const handlePruneLocalPlugin = async (pluginId: string, pluginName: string) => {
    if (pruningPluginId) return;
    setPruningPluginId(pluginId);
    setStorageNotice(null);
    try {
      await pruneLocalPlugin(pluginId);
      setConfirmPruneId(null);
      setStorageNotice(t('settings.storage.prunedNotice', { name: pluginName }));
    } finally {
      setPruningPluginId(null);
    }
  };

  const handleClearLocalBlobs = async () => {
    if (cleaningAction) return;
    setCleaningAction('blobs');
    setStorageNotice(null);
    try {
      await clearLocalBlobs();
      setStorageNotice(t('settings.storage.blobsClearedNotice'));
    } finally {
      setCleaningAction(null);
    }
  };

  const handleClearLocalChats = async () => {
    if (cleaningAction) return;
    setCleaningAction('chats');
    setStorageNotice(null);
    try {
      await clearLocalChats();
      setStorageNotice(t('settings.storage.chatsClearedNotice'));
    } finally {
      setCleaningAction(null);
    }
  };

  const handleTest = async (role: RoleKey) => {
    setTestingRole(role);
    try {
      await saveSettings(buildPayload());
      setPrimary((p) => ({ ...p, apiKey: '' }));
      setVision((v) => ({ ...v, apiKey: '' }));
      setTranscription((tDraft) => ({ ...tDraft, apiKey: '' }));
      if (desktopApp) {
        setPetAi((p) => ({ ...p, apiKey: '' }));
      }
      const result = await api.testSettings(role);
      setTestResults((prev) => ({ ...prev, [role]: result }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [role]: {
          ok: false,
          message: err instanceof Error ? err.message : t('settings.testFailedFallback'),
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
      setTranscription((tDraft) => ({ ...tDraft, apiKey: '' }));
      if (desktopApp) {
        setPetAi((p) => ({ ...p, apiKey: '' }));
      }
      const res = await api.fetchAvailableModels(role);
      const nextEntry: DiscoveredModelsState = {
        models: res.models,
        modelDetails: res.modelDetails ?? [],
        activeCapability: res.activeCapability,
        error: res.ok ? undefined : (res.error ?? t('settings.fetchModelsEmpty')),
      };
      if (res.ok) {
        const slot = role === 'primary' ? primary : vision;
        DISCOVERED_MODELS_CACHE.set(
          getDiscoveredModelsCacheKey(slot.provider, slot.baseUrl),
          nextEntry,
        );
      }
      setAvailableModels((prev) => ({
        ...prev,
        [role]: nextEntry,
      }));
    } catch (err) {
      setAvailableModels((prev) => ({
        ...prev,
        [role]: {
          models: [],
          modelDetails: [],
          error: err instanceof Error ? err.message : t('settings.fetchModelsFailed'),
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

  const handleCopy = async (text: string): Promise<boolean> => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedText(text);
      window.setTimeout(() => {
        setCopiedText((prev) => (prev === text ? null : prev));
      }, 1800);
    }
    return ok;
  };

  const handleCopyFreshToken = async (token: string) => {
    const ok = await handleCopy(token);
    if (!ok) return;
    setRemoteNotice(t('settings.mobile.pwdCopiedAutoHide'));
    if (hideFreshTokenTimerRef.current !== null) {
      window.clearTimeout(hideFreshTokenTimerRef.current);
    }
    hideFreshTokenTimerRef.current = window.setTimeout(() => {
      hideFreshTokenTimerRef.current = null;
      setFreshGeneratedToken((curr) => (curr === token ? null : curr));
    }, 1200);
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
        {res.ok ? t('settings.testOk') : t('settings.testFail')}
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

  const visionDetailById = useMemo(() => {
    const map = new Map<string, ModelCapabilityInfo>();
    for (const item of availableModels.vision?.modelDetails ?? []) {
      map.set(item.id.toLowerCase(), item);
    }
    return map;
  }, [availableModels.vision]);

  const activePort = networkInfo?.port ?? 3456;

  const liveTunnelUrl =
    desktopApp && tunnelStatus?.state === 'running' && tunnelStatus.publicUrl
      ? tunnelStatus.publicUrl
      : null;

  const handleSaveTunnelConfig = async (
    e?: React.FormEvent,
    overrides?: Partial<TunnelDraft> & { clearTunnelToken?: boolean; silentNotice?: boolean },
  ): Promise<boolean> => {
    e?.preventDefault();
    setTunnelBusy('saving');
    setTunnelError(null);
    if (!overrides?.silentNotice) {
      setTunnelNotice(null);
    }
    try {
      const merged: TunnelDraft = {
        ...tunnelDraft,
        ...(overrides ?? {}),
      };
      const normalizedDomain = normalizeTunnelDomainUrl(merged.customDomain);
      const { token: cleanToken } = extractCleanCloudflareToken(merged.tunnelToken);

      const tunnelPayload: Record<string, unknown> = {
        mode: merged.mode,
        autoStart: Boolean(merged.autoStart),
        binaryPath: merged.binaryPath.trim(),
        customDomain: normalizedDomain,
      };
      if (overrides?.clearTunnelToken) {
        tunnelPayload.clearTunnelToken = true;
      } else if (cleanToken) {
        tunnelPayload.tunnelToken = cleanToken;
      }

      const patch: Record<string, unknown> = { tunnel: tunnelPayload };
      let syncedRemoteDomain = false;
      if (merged.mode === 'named' && normalizedDomain) {
        const currentRemoteUrl = (
          remoteAccess.publicUrl ||
          settings?.remoteAccess?.publicUrl ||
          ''
        )
          .trim()
          .replace(/\/+$/, '');
        const prevTunnelDomain = (settings?.tunnel?.customDomain || '').trim().replace(/\/+$/, '');
        if (!currentRemoteUrl || currentRemoteUrl === prevTunnelDomain) {
          patch.remoteAccess = { publicUrl: normalizedDomain };
          syncedRemoteDomain = true;
        }
      }

      await saveSettings(patch);
      setTunnelDraft({
        ...merged,
        customDomain: normalizedDomain,
        tunnelToken: '',
      });
      if (syncedRemoteDomain) {
        setRemoteAccess((prev) => ({ ...prev, publicUrl: normalizedDomain }));
      }
      if (!overrides?.silentNotice) {
        setTunnelNotice(
          overrides?.clearTunnelToken
            ? t('settings.tunnel.tokenClearedNotice')
            : syncedRemoteDomain
              ? t('settings.tunnel.savedAndSyncedDomainNotice')
              : t('settings.tunnel.savedNotice'),
        );
      }
      void loadNetwork();
      const refreshedStatus = await getDesktopTunnelStatus();
      if (refreshedStatus) {
        setTunnelStatus(refreshedStatus);
      }
      return true;
    } catch (err) {
      setTunnelError(
        t('settings.tunnel.errActionFailed', {
          msg: err instanceof Error ? err.message : String(err),
        }),
      );
      return false;
    } finally {
      setTunnelBusy(null);
    }
  };

  const handleToggleTunnel = async () => {
    const isActive = tunnelStatus?.state === 'running' || tunnelStatus?.state === 'starting';
    setTunnelError(null);
    setTunnelNotice(null);

    if (isActive) {
      setTunnelBusy('stopping');
      try {
        const st = await stopDesktopTunnel();
        if (st) setTunnelStatus(st);
      } catch (err) {
        setTunnelError(
          t('settings.tunnel.errActionFailed', {
            msg: err instanceof Error ? err.message : String(err),
          }),
        );
      } finally {
        setTunnelBusy(null);
      }
      return;
    }

    const { token: cleanToken } = extractCleanCloudflareToken(tunnelDraft.tunnelToken);
    const normalizedDomain = normalizeTunnelDomainUrl(tunnelDraft.customDomain);
    if (tunnelDraft.mode === 'named' && !cleanToken && !settings?.tunnel?.hasTunnelToken) {
      setTunnelError(t('settings.tunnel.errTokenRequired'));
      return;
    }

    const saved = await handleSaveTunnelConfig(undefined, { silentNotice: true });
    if (!saved) return;

    setTunnelBusy('starting');
    try {
      const st = await startDesktopTunnel({
        mode: tunnelDraft.mode,
        binaryPath: tunnelDraft.binaryPath.trim() || undefined,
        customDomain: normalizedDomain || undefined,
        tunnelToken: cleanToken || undefined,
      });
      if (st) {
        setTunnelStatus(st);
        if (st.publicUrl) {
          setSelectedQrUrl(st.publicUrl);
        }
        if (st.state === 'error' && st.lastError) {
          setTunnelError(st.lastError);
        }
      }
    } catch (err) {
      setTunnelError(
        t('settings.tunnel.errActionFailed', {
          msg: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setTunnelBusy(null);
    }
  };

  const handlePickTunnelBinary = async () => {
    const picked = await pickDesktopTunnelBinary();
    if (!picked) return;
    setTunnelDraft((prev) => ({ ...prev, binaryPath: picked }));
    setTunnelError(null);
  };

  const handleTunnelTokenChange = (rawValue: string) => {
    const parsed = extractCleanCloudflareToken(rawValue);
    if (parsed.extracted) {
      setTunnelDraft((prev) => ({ ...prev, tunnelToken: parsed.token }));
      setTunnelNotice(t('settings.tunnel.tokenParsedNotice'));
      setTunnelError(null);
    } else {
      setTunnelDraft((prev) => ({ ...prev, tunnelToken: rawValue }));
    }
  };

  const handleExportTunnelConfig = () => {
    const payload: Record<string, unknown> = {
      mode: tunnelDraft.mode,
    };
    const domain = normalizeTunnelDomainUrl(tunnelDraft.customDomain);
    if (domain) payload.customDomain = domain;
    const binPath = tunnelDraft.binaryPath.trim();
    if (binPath) payload.binaryPath = binPath;
    if (tunnelDraft.autoStart) payload.autoStart = true;
    const { token: cleanToken } = extractCleanCloudflareToken(tunnelDraft.tunnelToken);
    if (cleanToken) payload.tunnelToken = cleanToken;

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'markloop-tunnel-config.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setTunnelError(null);
    setTunnelNotice(t('settings.tunnel.exportSuccess'));
  };

  const handleImportTunnelConfig = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setTunnelError(null);
    setTunnelNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setTunnelError(t('settings.tunnel.importInvalid'));
        return;
      }
      const obj = parsed as Record<string, unknown>;
      const nextOverrides: Partial<TunnelDraft> = {};
      if (obj.mode === 'named' || obj.mode === 'quick') {
        nextOverrides.mode = obj.mode;
      }
      if (typeof obj.customDomain === 'string') {
        nextOverrides.customDomain = obj.customDomain;
      }
      if (typeof obj.binaryPath === 'string') {
        nextOverrides.binaryPath = obj.binaryPath;
      }
      if (typeof obj.autoStart === 'boolean') {
        nextOverrides.autoStart = obj.autoStart;
      }
      if (typeof obj.tunnelToken === 'string' && obj.tunnelToken.trim()) {
        nextOverrides.tunnelToken = extractCleanCloudflareToken(obj.tunnelToken).token;
      }

      const ok = await handleSaveTunnelConfig(undefined, {
        ...nextOverrides,
        silentNotice: true,
      });
      if (ok) {
        setTunnelNotice(t('settings.tunnel.importSuccess'));
      }
    } catch {
      setTunnelError(t('settings.tunnel.importInvalid'));
    }
  };

  // Classify Server QR targets: Live Tunnel URL, Public URL, Wi-Fi LAN, and Tailscale Mesh
  const tailscaleUrls = useMemo(
    () => networkInfo?.tailscaleUrls ?? [],
    [networkInfo?.tailscaleUrls],
  );
  const lanUrls = useMemo(
    () => networkInfo?.lanUrls ?? [],
    [networkInfo?.lanUrls],
  );
  const serverDefaultQrUrl = useMemo(
    () => networkInfo?.publicUrl || lanUrls[0] || tailscaleUrls[0] || null,
    [networkInfo?.publicUrl, lanUrls, tailscaleUrls],
  );
  const defaultQrUrl = useMemo(
    () => liveTunnelUrl || serverDefaultQrUrl,
    [liveTunnelUrl, serverDefaultQrUrl],
  );
  const allQrCandidates = useMemo(() => {
    const set = new Set<string>();
    if (liveTunnelUrl) set.add(liveTunnelUrl);
    if (networkInfo?.publicUrl) set.add(networkInfo.publicUrl);
    for (const u of lanUrls) set.add(u);
    for (const u of tailscaleUrls) set.add(u);
    return set;
  }, [liveTunnelUrl, networkInfo?.publicUrl, lanUrls, tailscaleUrls]);

  const activeQrUrl =
    selectedQrUrl && allQrCandidates.has(selectedQrUrl)
      ? selectedQrUrl
      : defaultQrUrl;

  const activeQrKind: 'public' | 'tailscale' | 'lan' = useMemo(() => {
    if (activeQrUrl && liveTunnelUrl && activeQrUrl === liveTunnelUrl) {
      return 'public';
    }
    if (activeQrUrl && networkInfo?.publicUrl && activeQrUrl === networkInfo.publicUrl) {
      return 'public';
    }
    if (activeQrUrl && tailscaleUrls.includes(activeQrUrl)) {
      return 'tailscale';
    }
    return 'lan';
  }, [activeQrUrl, liveTunnelUrl, networkInfo?.publicUrl, tailscaleUrls]);

  const activeQrSvg = useMemo(() => {
    if (!activeQrUrl) return null;
    if (activeQrUrl === serverDefaultQrUrl && networkInfo?.qrSvg) {
      return networkInfo.qrSvg;
    }
    return generateLocalQrSvg(activeQrUrl);
  }, [activeQrUrl, serverDefaultQrUrl, networkInfo?.qrSvg]);

  const resolvedAppVersion =
    diagBundle?.appVersion && diagBundle.appVersion !== 'standalone'
      ? diagBundle.appVersion
      : APP_PACKAGE_VERSION;

  const hasSavedPeerToken = Boolean(api.getStoredRemoteToken());

  const selectedPeerCount = useMemo(() => {
    if (!peerCatalog) return 0;
    if (peerSyncConfig.selectedPluginIds === null) {
      return peerCatalog.plugins.length;
    }
    const idSet = new Set(peerSyncConfig.selectedPluginIds);
    return peerCatalog.plugins.filter((p) => idSet.has(p.id)).length;
  }, [peerCatalog, peerSyncConfig.selectedPluginIds]);

  const petAiDirty =
    desktopApp &&
    (petAi.enabled !== Boolean(settings?.petAi?.enabled) ||
      petAi.usePrimaryApi !== (settings?.petAi?.usePrimaryApi ?? true) ||
      petAi.provider !== (settings?.petAi?.provider ?? 'deepseek') ||
      petAi.baseUrl.trim() !== (settings?.petAi?.baseUrl || 'https://api.deepseek.com/v1') ||
      petAi.model.trim() !== (settings?.petAi?.model || 'deepseek-chat') ||
      petAi.apiKey.trim().length > 0 ||
      petAi.personaPrompt !== (settings?.petAi?.personaPrompt ?? '') ||
      petAi.autoReact !== Boolean(settings?.petAi?.autoReact));

  return (
    <motion.div
      key="settings-backdrop"
      data-no-ai-context="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      onClick={() => setSettingsOpen(false)}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-3"
      style={{ backgroundColor: 'var(--backdrop)' }}
    >
      <motion.div
        key="settings-dialog"
        data-no-ai-context="true"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 4 }}
        transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="ink-box w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden"
      >
        {/* Header + 3-Tab Switcher */}
        <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setSettingsTab('api')}
              className={`ink-btn min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 text-xs ${
                settingsTab === 'api' ? 'fill-cream' : 'bg-[var(--bg-surface)]'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5 shrink-0" />
              <span>{t('settings.tabApi')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab('mobile')}
              className={`ink-btn min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 text-xs ${
                settingsTab === 'mobile' ? 'fill-mint' : 'bg-[var(--bg-surface)]'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              <span>{t('settings.tabMobile')}</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab('tools')}
              className={`ink-btn min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 text-xs ${
                settingsTab === 'tools' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
              }`}
            >
              <Wrench className="w-3.5 h-3.5 shrink-0" />
              <span>{t('settings.tabTools', { count: customTools.length })}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label={t('settings.closeAria')}
            className="ink-btn h-11 w-11 min-h-[44px] min-w-[44px] p-0 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div
          className="flex-1 overflow-y-auto ink-scroll ink-scroll-stable p-3 sm:p-4"
          style={{ scrollbarGutter: 'stable' }}
        >
              {settingsTab === 'api' && (
                <form onSubmit={handleSave} className="space-y-3.5">
                  {isStandalone && (
                    <div
                      data-testid="standalone-key-banner"
                      className="rounded-xl border-2 border-[var(--ink)] fill-mint px-3 py-2 flex items-start gap-2"
                    >
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 stroke-[2.4]" />
                      <p className="text-xs font-black leading-snug">
                        {t('settings.standaloneKeyBanner')}
                      </p>
                    </div>
                  )}

                  {/* Primary Slot */}
                  <div className="rounded-xl border-2 border-[var(--ink)] fill-cream p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-black">{t('settings.primaryTitle')}</h3>
                        <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                          {t('settings.primaryDesc')}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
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
                          <span>{t('settings.fetchModels')}</span>
                        </button>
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
                          <span>{t('settings.testConnection')}</span>
                        </button>
                      </div>
                    </div>

                    {(detectedContextLimit || detectedSupportsVision) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {detectedContextLimit && (
                          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                            <Gauge className="w-3 h-3" />
                            <span>
                              {t('settings.contextWindowLabel')}{' '}
                              {detectedContextLimit.toLocaleString()} tok (
                              {formatTokenCompact(detectedContextLimit)})
                            </span>
                          </span>
                        )}
                        {activePrimaryCapability?.maxOutputTokens && (
                          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-black">
                            <Sparkles className="w-3 h-3" />
                            <span>
                              {t('settings.maxOutputLabel')}{' '}
                              {formatTokenCompact(activePrimaryCapability.maxOutputTokens)}
                            </span>
                          </span>
                        )}
                        {detectedSupportsVision && (
                          <span className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] fill-mint px-2 py-0.5 text-[11px] font-black">
                            <Eye className="w-3 h-3" />
                            <span>{t('settings.nativeVisionBadge')}</span>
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
                          <option value="deepseek">{t('settings.providerDeepSeek')}</option>
                          <option value="openai">OpenAI</option>
                          <option value="anthropic">Anthropic Claude</option>
                          <option value="google">Google Gemini</option>
                          <option value="openai-compatible">
                            {t('settings.providerOpenAICompat')}
                          </option>
                          <option value="ollama">{t('settings.providerOllama')}</option>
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
                          settings?.primary?.hasApiKey
                            ? t('settings.apiKeyConfigured')
                            : t('settings.apiKeyPlaceholder')
                        }
                        className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                      />
                      {renderTestBadge('primary')}
                    </div>

                    {availableModels.primary && (
                      <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-black">
                            {t('settings.discoveredTitle')}
                          </span>
                          <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                            {t('settings.discoveredCount', {
                              count: availableModels.primary.models.length,
                            })}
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
                            {t('settings.noModelsReturned')}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Compact Reading Appearance & Language Preferences Panel */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Palette className="w-4 h-4 stroke-[2.5]" />
                        <h3 className="text-sm font-black">{t('settings.appearance.title')}</h3>
                        <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                          {t('settings.appearance.hint')}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleResetPreferences()}
                        className="ink-btn px-2 py-0.5 text-[11px]"
                        title={t('settings.appearance.resetTitle')}
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('settings.appearance.resetBtn')}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-2.5 py-1.5">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-black">
                        <Languages className="w-3.5 h-3.5" />
                        <span>{t('settings.appearance.language')}</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void setLocale('zh-CN')}
                          className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-0.5 text-[11px] font-black ${
                            locale === 'zh-CN' ? 'fill-cream' : 'bg-[var(--bg-surface)]'
                          }`}
                        >
                          中文
                        </button>
                        <button
                          type="button"
                          onClick={() => void setLocale('en')}
                          className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-0.5 text-[11px] font-black ${
                            locale === 'en' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                          }`}
                        >
                          English
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-black">
                          <span>{t('settings.appearance.fontScale')}</span>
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
                          aria-label={t('settings.appearance.fontScale')}
                          className="w-full accent-[#1E1D1B]"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-black">
                          <span>{t('settings.appearance.lineHeight')}</span>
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
                          aria-label={t('settings.appearance.lineHeight')}
                          className="w-full accent-[#1E1D1B]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-black mr-0.5">
                          {t('settings.appearance.paperTint')}
                        </span>
                        {PAPER_TINT_OPTIONS.map((opt) => {
                          const active = preferences.paperTint === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => void updatePreferences({ paperTint: opt.value })}
                              className={`inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1 text-[11px] font-black transition-colors ${
                                active
                                  ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                                  : 'bg-[var(--bg-muted)] hover:bg-[var(--bg-surface)]'
                              }`}
                            >
                              <span
                                className="h-3 w-3 rounded-full border border-[#1E1D1B]"
                                style={{ backgroundColor: opt.swatch }}
                              />
                              <span>{t(opt.labelKey)}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-black">
                            {t('settings.appearance.highlight')}
                          </span>
                          {HIGHLIGHT_PRESETS.map((preset) => (
                            <button
                              key={preset.hex}
                              type="button"
                              title={t(preset.labelKey)}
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
                            aria-label={t('settings.appearance.hlCustomAria')}
                            className="h-5 w-6 cursor-pointer rounded border-[1.5px] border-[var(--ink)] bg-transparent p-0"
                          />
                        </div>

                        <div className="flex items-center gap-1">
                          <span className="text-[11px] font-black">
                            {t('settings.appearance.defaultEffort')}
                          </span>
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
                              {t(opt.labelKey)}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {prefNotice && (
                      <p className="text-[11px] font-black text-[var(--em-green)]">{prefNotice}</p>
                    )}

                    {/* Study Companion Mascot & Vintage Stamps (Mascot/Pet strictly Electron desktop-only) */}
                    {desktopApp ? (
                      (() => {
                      const activeMascotPreview = resolveActiveMascot(
                        mascotId,
                        customMascot,
                        locale,
                      );
                      const handleSettingsMascotFile = async (
                        e: React.ChangeEvent<HTMLInputElement>,
                      ) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setMascotUploadError(null);
                        try {
                          const dataUrl = await processCustomMascotFile(file);
                          const nextName =
                            file.name.replace(/\.[^.]+$/, '').slice(0, 18) ||
                            t('fun.mascot.customBadge');
                          setCustomMascot({ name: nextName, imageSrc: dataUrl });
                        } catch (err) {
                          const code = err instanceof Error ? err.message : '';
                          if (code === 'INVALID_IMAGE_TYPE') {
                            setMascotUploadError(t('fun.mascot.customInvalidType'));
                          } else if (code === 'IMAGE_TOO_LARGE') {
                            setMascotUploadError(t('fun.mascot.customTooLarge'));
                          } else {
                            setMascotUploadError(t('fun.mascot.customFailed'));
                          }
                        }
                      };
                      return (
                        <div
                          data-testid="settings-mascot-card"
                          data-no-ai-context="true"
                          className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2.5 flex flex-col gap-3 min-w-0"
                        >
                          <input
                            ref={settingsMascotInputRef}
                            type="file"
                            accept="image/png,image/webp,image/*"
                            onChange={(e) => void handleSettingsMascotFile(e)}
                            className="hidden"
                          />
                          {/* Row 1: Avatar + full-width Title & Description */}
                          <div className="flex items-center gap-3 min-w-0 w-full">
                            {activeMascotPreview.imageSrc ? (
                              <img
                                src={activeMascotPreview.imageSrc}
                                alt={activeMascotPreview.name}
                                className="h-10 w-10 rounded-xl border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] object-contain p-0.5 shrink-0"
                              />
                            ) : (
                              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink)]/55 bg-[var(--bg-surface)] shrink-0">
                                <Upload className="w-4 h-4 text-[var(--ink-muted)]" />
                              </span>
                            )}
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-black leading-tight truncate">
                                {t('fun.settings.title')}
                                {activeMascotPreview.isCustom
                                  ? ` · ${activeMascotPreview.name}`
                                  : ''}
                              </p>
                              <p
                                data-testid="settings-mascot-desc"
                                className="text-[11px] font-bold text-[var(--ink-soft)] leading-snug mt-0.5 break-words"
                              >
                                {activeMascotPreview.isCustom
                                  ? t('fun.settings.desc')
                                  : t('fun.mascot.emptySlotDesc')}
                              </p>
                            </div>
                          </div>

                          {/* Row 2: Action buttons cleanly wrapped underneath */}
                          <div className="flex flex-wrap items-center gap-2 min-w-0 w-full">
                            <button
                              type="button"
                              data-testid="settings-mascot-upload"
                              onClick={() => settingsMascotInputRef.current?.click()}
                              className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              <span>
                                {activeMascotPreview.isCustom
                                  ? t('fun.mascot.customReplaceBtn')
                                  : t('fun.settings.uploadMascotBtn')}
                              </span>
                            </button>
                            {customMascot && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCustomMascot(null);
                                  setMascotUploadError(null);
                                }}
                                className="ink-btn fill-coral px-2 py-1 text-[11px]"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{t('fun.mascot.customClearBtn')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid="settings-desktop-pet-toggle"
                              onClick={() => {
                                if (desktopPetOpen && mascotEnabled) {
                                  void dismissDesktopPet();
                                } else {
                                  void launchDesktopPet();
                                }
                              }}
                              className={`ink-btn px-2.5 py-1 text-[11px] ${
                                desktopPetOpen && mascotEnabled
                                  ? 'fill-sky'
                                  : 'bg-[var(--bg-surface)]'
                              }`}
                            >
                              <Monitor className="w-3.5 h-3.5" />
                              <span>
                                {desktopPetOpen && mascotEnabled
                                  ? t('fun.settings.desktopPetOn')
                                  : t('fun.settings.desktopPetOff')}
                              </span>
                            </button>
                            <button
                              type="button"
                              data-testid="settings-mascot-toggle"
                              onClick={() => setMascotEnabled(!mascotEnabled)}
                              className={`ink-btn px-2.5 py-1 text-[11px] ${
                                mascotEnabled ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                              }`}
                            >
                              {mascotEnabled ? (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>{t('fun.settings.showBtn')}</span>
                                </>
                              ) : (
                                <>
                                  <EyeOff className="w-3.5 h-3.5" />
                                  <span>{t('fun.settings.hiddenBtn')}</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              data-testid="settings-open-stamps-btn"
                              onClick={() => {
                                setSettingsOpen(false);
                                setStampsOpen(true);
                              }}
                              className="ink-btn fill-cream px-2.5 py-1 text-[11px]"
                            >
                              <Award className="w-3.5 h-3.5" />
                              <span>
                                {t('fun.settings.openStampsBtn')} (
                                {studyStampStats.unlockedStamps.length}/{STUDY_STAMP_DEFS.length})
                              </span>
                            </button>
                          </div>

                          {mascotUploadError && (
                            <p className="text-[11px] font-black text-[var(--em-red)] break-words">
                              {mascotUploadError}
                            </p>
                          )}

                          {/* Opt-in AI Interactive Pet Chat Sub-Section */}
                          <div
                            data-testid="pet-ai-settings"
                            className="border-t-[1.5px] border-dashed border-[var(--ink-muted)] pt-2.5 space-y-2.5 min-w-0"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-black leading-tight flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                  <span className="break-words">{t('fun.petAi.title')}</span>
                                </p>
                                <p className="text-[11px] font-bold text-[var(--ink-soft)] leading-snug mt-0.5 break-words">
                                  {t('fun.petAi.desc')}
                                </p>
                              </div>
                              <button
                                type="button"
                                data-testid="pet-ai-enabled-toggle"
                                onClick={() =>
                                  setPetAi((prev) => ({ ...prev, enabled: !prev.enabled }))
                                }
                                className={`ink-btn px-2.5 py-1 text-[11px] shrink-0 ${
                                  petAi.enabled ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                                }`}
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>
                                  {petAi.enabled
                                    ? t('fun.petAi.toggleOn')
                                    : t('fun.petAi.toggleOff')}
                                </span>
                              </button>
                            </div>

                            {petAi.enabled && (
                              <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] p-2.5 space-y-2.5 min-w-0">
                                {/* API Mode Pills */}
                                <div className="space-y-1.5 min-w-0">
                                  <p className="text-[11px] font-black">
                                    {t('fun.petAi.apiModeLabel')}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      data-testid="pet-ai-mode-primary"
                                      onClick={() =>
                                        setPetAi((prev) => ({ ...prev, usePrimaryApi: true }))
                                      }
                                      className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-1 text-[11px] font-black transition-colors ${
                                        petAi.usePrimaryApi
                                          ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                                          : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)]'
                                      }`}
                                    >
                                      {t('fun.petAi.modePrimary')}
                                    </button>
                                    <button
                                      type="button"
                                      data-testid="pet-ai-mode-independent"
                                      onClick={() =>
                                        setPetAi((prev) => ({ ...prev, usePrimaryApi: false }))
                                      }
                                      className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-1 text-[11px] font-black transition-colors ${
                                        !petAi.usePrimaryApi
                                          ? 'fill-sky shadow-[2px_2px_0_var(--shadow-ink)]'
                                          : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-sky)]'
                                      }`}
                                    >
                                      {t('fun.petAi.modeIndependent')}
                                    </button>
                                  </div>
                                </div>

                                {/* Independent Lightweight API Fields */}
                                {!petAi.usePrimaryApi && (
                                  <div
                                    data-testid="pet-ai-independent-fields"
                                    className="rounded-lg border-[1.5px] border-dashed border-[var(--ink-muted)] bg-[var(--bg-muted)]/60 p-2 space-y-2 min-w-0"
                                  >
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      <div className="min-w-0">
                                        <label className="block text-[10.5px] font-black mb-1">
                                          {t('fun.petAi.providerLabel')}
                                        </label>
                                        <select
                                          value={petAi.provider}
                                          onChange={(e) => {
                                            const nextProvider = e.target.value as ProviderKind;
                                            const preset = PROVIDER_DEFAULTS[nextProvider];
                                            setPetAi((prev) => ({
                                              ...prev,
                                              provider: nextProvider,
                                              baseUrl: preset.baseUrl,
                                              model: preset.primaryModel,
                                            }));
                                          }}
                                          className="ink-input w-full min-w-0 px-2 py-1 text-xs font-extrabold"
                                        >
                                          <option value="deepseek">
                                            {t('settings.providerDeepSeek')}
                                          </option>
                                          <option value="openai">OpenAI</option>
                                          <option value="anthropic">Anthropic Claude</option>
                                          <option value="google">Google Gemini</option>
                                          <option value="openai-compatible">
                                            {t('settings.providerOpenAICompat')}
                                          </option>
                                          <option value="ollama">
                                            {t('settings.providerOllama')}
                                          </option>
                                        </select>
                                      </div>
                                      <div className="min-w-0">
                                        <label className="block text-[10.5px] font-black mb-1">
                                          {t('fun.petAi.modelLabel')}
                                        </label>
                                        <input
                                          type="text"
                                          value={petAi.model}
                                          onChange={(e) =>
                                            setPetAi((prev) => ({
                                              ...prev,
                                              model: e.target.value,
                                            }))
                                          }
                                          className="ink-input w-full min-w-0 px-2 py-1 text-xs"
                                        />
                                      </div>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      <div className="min-w-0">
                                        <label className="block text-[10.5px] font-black mb-1">
                                          {t('fun.petAi.baseUrlLabel')}
                                        </label>
                                        <input
                                          type="text"
                                          value={petAi.baseUrl}
                                          onChange={(e) =>
                                            setPetAi((prev) => ({
                                              ...prev,
                                              baseUrl: e.target.value,
                                            }))
                                          }
                                          className="ink-input w-full min-w-0 px-2 py-1 text-xs"
                                        />
                                      </div>
                                      <div className="min-w-0">
                                        <label className="block text-[10.5px] font-black mb-1">
                                          {t('fun.petAi.apiKeyLabel')}
                                        </label>
                                        <input
                                          type="password"
                                          value={petAi.apiKey}
                                          onChange={(e) =>
                                            setPetAi((prev) => ({
                                              ...prev,
                                              apiKey: e.target.value,
                                            }))
                                          }
                                          placeholder={
                                            settings?.petAi?.hasApiKey
                                              ? t('fun.petAi.apiKeySavedPlaceholder', {
                                                  masked: settings.petAi.apiKeyMasked || '••••',
                                                })
                                              : t('fun.petAi.apiKeyPlaceholder')
                                          }
                                          className="ink-input w-full min-w-0 px-2 py-1 text-xs"
                                        />
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {/* Persona Presets + Editable Prompt */}
                                <div className="space-y-1.5 min-w-0">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="text-[11px] font-black">
                                      {t('fun.petAi.personaLabel')}
                                    </span>
                                    <span className="font-mono text-[10px] font-bold text-[var(--ink-muted)]">
                                      {petAi.personaPrompt.length}/1200
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {PET_AI_PRESETS.map((preset) => {
                                      const presetText = t(preset.promptKey);
                                      const isSelected =
                                        petAi.personaPrompt.trim() === presetText.trim();
                                      return (
                                        <button
                                          key={preset.id}
                                          type="button"
                                          data-testid={`pet-ai-preset-${preset.id}`}
                                          onClick={() =>
                                            setPetAi((prev) => ({
                                              ...prev,
                                              personaPrompt: presetText.slice(0, 1200),
                                            }))
                                          }
                                          className={`rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black transition-colors ${
                                            isSelected
                                              ? `${preset.fill} shadow-[1.5px_1.5px_0_var(--shadow-ink)]`
                                              : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)]'
                                          }`}
                                        >
                                          {t(preset.labelKey)}
                                        </button>
                                      );
                                    })}
                                  </div>
                                  <textarea
                                    rows={3}
                                    maxLength={1200}
                                    value={petAi.personaPrompt}
                                    onChange={(e) =>
                                      setPetAi((prev) => ({
                                        ...prev,
                                        personaPrompt: e.target.value.slice(0, 1200),
                                      }))
                                    }
                                    placeholder={t('fun.petAi.personaPlaceholder')}
                                    className="ink-input w-full min-w-0 px-2.5 py-1.5 text-xs leading-relaxed resize-y"
                                  />
                                </div>

                                {/* Optional Auto-React Toggle */}
                                <label
                                  data-testid="pet-ai-autoreact-toggle"
                                  className="flex items-start gap-2 cursor-pointer select-none min-w-0"
                                >
                                  <input
                                    type="checkbox"
                                    checked={petAi.autoReact}
                                    onChange={(e) =>
                                      setPetAi((prev) => ({
                                        ...prev,
                                        autoReact: e.target.checked,
                                      }))
                                    }
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#1E1D1B]"
                                  />
                                  <span className="text-[11px] font-bold text-[var(--ink-soft)] leading-snug break-words">
                                    {t('fun.petAi.autoReactLabel')}
                                  </span>
                                </label>
                              </div>
                            )}

                            {petAiDirty && (
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                <span className="text-[10.5px] font-black text-[var(--em-blue)]">
                                  {t('fun.petAi.saveHint')}
                                </span>
                                <button
                                  type="submit"
                                  disabled={saving}
                                  className="ink-btn fill-cream px-2.5 py-1 text-[11px]"
                                >
                                  {saving ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Check className="w-3 h-3" />
                                  )}
                                  <span>{t('fun.petAi.saveBtn')}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()
                    ) : (
                      <div
                        data-testid="settings-stamps-card"
                        data-no-ai-context="true"
                        className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5 min-w-0"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl border-[1.5px] border-[var(--ink)] fill-cream shrink-0">
                            <Award className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-black leading-tight truncate">
                              {t('fun.stamps.stripTitle')}
                            </p>
                            <p className="text-[11px] font-bold text-[var(--ink-soft)] leading-snug mt-0.5 break-words">
                              {t('fun.stamps.progress', {
                                unlocked: studyStampStats.unlockedStamps.length,
                                total: STUDY_STAMP_DEFS.length,
                              })}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          data-testid="settings-open-stamps-btn"
                          onClick={() => {
                            setSettingsOpen(false);
                            setStampsOpen(true);
                          }}
                          className="ink-btn fill-cream px-3 py-1.5 text-xs min-h-[38px] shrink-0"
                        >
                          <Award className="w-3.5 h-3.5" />
                          <span>
                            {t('fun.settings.openStampsBtn')} (
                            {studyStampStats.unlockedStamps.length}/{STUDY_STAMP_DEFS.length})
                          </span>
                        </button>
                      </div>
                    )}

                    {desktopApp && (
                      <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-2.5 py-2 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-black">
                            <Monitor className="w-3.5 h-3.5 shrink-0" />
                            <span>{t('settings.desktopClose.title')}</span>
                          </span>
                          <span className="text-[10.5px] font-bold text-[var(--ink-muted)]">
                            {t('settings.desktopClose.desc')}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {DESKTOP_CLOSE_OPTIONS.map((opt) => {
                            const active = preferences.closeBehavior === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() =>
                                  void updatePreferences({ closeBehavior: opt.value })
                                }
                                className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-1 text-[11px] font-black transition-colors ${
                                  active
                                    ? `${opt.activeFill} shadow-[2px_2px_0_var(--shadow-ink)]`
                                    : 'bg-[var(--bg-surface)] hover:bg-[var(--fill-cream)]'
                                }`}
                              >
                                {t(opt.labelKey)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Dynamic Context Budget & Harness Runtime Controls */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-muted)] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Gauge className="w-4 h-4 stroke-[2.5]" />
                        <h3 className="text-sm font-black">{t('settings.budget.title')}</h3>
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
                        <span>{t('settings.budget.agile')}</span>
                        <span className="text-[10px] font-bold text-[var(--ink-soft)]">
                          {t('settings.budget.agileSub')}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyBudgetTier('deep')}
                        className={`ink-btn py-1.5 px-2 text-xs flex-col gap-0.5 ${
                          budgetMode === 'deep' ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span>{t('settings.budget.deep')}</span>
                        <span className="text-[10px] font-bold text-[var(--ink-soft)]">
                          {t('settings.budget.deepSub', {
                            tokens: formatTokenCompact(Math.round(effectiveCeiling * 0.5)),
                          })}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => applyBudgetTier('max')}
                        className={`ink-btn py-1.5 px-2 text-xs flex-col gap-0.5 ${
                          budgetMode === 'max' ? 'fill-mint' : 'bg-[var(--bg-surface)]'
                        }`}
                      >
                        <span>{t('settings.budget.max')}</span>
                        <span className="text-[10px] font-bold text-[var(--ink-soft)]">
                          {t('settings.budget.maxSub', {
                            tokens: formatTokenCompact(effectiveCeiling),
                          })}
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
                        aria-label={t('settings.budget.sliderAria')}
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
                        aria-label={t('settings.budget.inputAria')}
                        className="ink-input w-28 px-2 py-1 text-xs text-center font-black"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 text-xs font-black">
                          <span>{t('settings.budget.compaction')}</span>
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
                          <span>{t('settings.budget.unlockCap')}</span>
                        </label>
                      </div>
                      <div className="w-full rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-2 space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <label className="flex items-center gap-1.5 text-xs font-black cursor-pointer min-w-0">
                            <input
                              type="checkbox"
                              data-testid="settings-permission-gate-checkbox"
                              checked={permissionGate}
                              onChange={(e) => setPermissionGate(e.target.checked)}
                              className="h-4 w-4 accent-[#1E1D1B] shrink-0"
                            />
                            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                            <span className="break-words">{t('settings.budget.auditGate')}</span>
                          </label>
                          <span
                            className={`rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[10.5px] font-black shrink-0 ${
                              permissionGate ? 'fill-cream' : 'fill-mint'
                            }`}
                          >
                            {permissionGate
                              ? t('settings.budget.auditGateBadgeOn')
                              : t('settings.budget.auditGateBadgeOff')}
                          </span>
                        </div>
                        <p
                          data-testid="settings-permission-gate-desc"
                          className="text-[11px] font-bold leading-snug text-[var(--ink-soft)] break-words"
                        >
                          {permissionGate
                            ? t('settings.budget.auditGateDescOn')
                            : t('settings.budget.auditGateDescOff')}
                        </p>
                      </div>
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
                          {t('settings.vision.title')}
                        </span>
                      </label>
                      {vision.enabled && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleFetchModels('vision')}
                            disabled={fetchingModelsRole !== null}
                            className="ink-btn fill-cream px-2.5 py-1 text-xs"
                          >
                            {fetchingModelsRole === 'vision' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" />
                            )}
                            <span>{t('settings.fetchModels')}</span>
                          </button>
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
                            <span>{t('settings.vision.testBtn')}</span>
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      {detectedSupportsVision
                        ? t('settings.vision.descNative')
                        : t('settings.vision.descTextOnly')}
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
                              <option value="openai-compatible">
                                {t('settings.vision.providerCompat')}
                              </option>
                              <option value="openai">OpenAI (gpt-4o-mini)</option>
                              <option value="google">Google Gemini Vision</option>
                              <option value="anthropic">Anthropic Claude Vision</option>
                              <option value="ollama">{t('settings.vision.providerOllama')}</option>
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
                              settings?.vision?.hasApiKey
                                ? t('settings.apiKeyConfigured')
                                : t('settings.vision.apiKeyPlaceholder')
                            }
                            className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                          />
                          {renderTestBadge('vision')}
                        </div>

                        {availableModels.vision && (
                          <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] p-2 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-black">
                                {t('settings.discoveredVisionTitle')}
                              </span>
                              <span className="text-[11px] font-bold text-[var(--ink-muted)]">
                                {t('settings.discoveredCount', {
                                  count: availableModels.vision.models.length,
                                })}
                              </span>
                            </div>
                            {availableModels.vision.error ? (
                              <p className="text-xs font-bold text-[var(--em-red)]">
                                {availableModels.vision.error}
                              </p>
                            ) : availableModels.vision.models.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto ink-scroll">
                                {availableModels.vision.models.map((m) => {
                                  const cap = visionDetailById.get(m.toLowerCase());
                                  return (
                                    <button
                                      key={m}
                                      type="button"
                                      onClick={() => setVision((prev) => ({ ...prev, model: m }))}
                                      className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-extrabold transition-colors ${
                                        vision.model === m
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
                                {t('settings.noModelsReturned')}
                              </p>
                            )}
                          </div>
                        )}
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
                        {t('settings.transcription.title')}
                      </span>
                    </label>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      {t('settings.transcription.desc')}
                    </p>

                    {transcription.enabled && (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[11px] font-black mb-1">
                              {t('settings.transcription.backendLabel')}
                            </label>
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
                                {t('settings.transcription.backendApi')}
                              </option>
                              {runtimeCapabilities.canRunPythonTools && (
                                <option value="local-whisper">
                                  {t('settings.transcription.backendLocal')}
                                </option>
                              )}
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
                                ? t('settings.apiKeyConfigured')
                                : t('settings.transcription.apiKeyPlaceholder')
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
                        className="ink-btn min-h-[40px] px-3.5 py-2 text-xs"
                      >
                        {t('common.close')}
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="ink-btn fill-cream min-h-[40px] px-4 py-2 text-sm"
                      >
                        {saving ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>{t('common.saving')}</span>
                          </>
                        ) : (
                          <span>{t('settings.saveApiBtn')}</span>
                        )}
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {settingsTab === 'mobile' && (
                /* TAB 2: Runtime Mode, Mobile / Optional PC Sync, QR Switcher & Local Storage Cleanup */
                <div className="space-y-3.5">
                  {/* Runtime Mode Banner / Switcher */}
                  <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <HardDrive className="w-4 h-4 shrink-0" />
                        <h3 className="text-sm font-black tracking-tight">
                          {t('settings.runtime.title')}
                        </h3>
                      </div>

                      {desktopApp ? (
                        <span className="inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                          <Monitor className="w-3.5 h-3.5" />
                          <span>{t('settings.runtime.electronBadge')}</span>
                        </span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={switchingMode}
                            onClick={() => void handleSwitchRuntimeMode('standalone')}
                            className={`ink-btn px-2.5 py-1 text-xs ${
                              isStandalone ? 'fill-mint' : 'bg-[var(--bg-muted)]'
                            }`}
                          >
                            {t('settings.runtime.standaloneBtn')}
                          </button>
                          <button
                            type="button"
                            disabled={switchingMode}
                            onClick={() => void handleSwitchRuntimeMode('server')}
                            className={`ink-btn px-2.5 py-1 text-xs ${
                              !isStandalone ? 'fill-sky' : 'bg-[var(--bg-muted)]'
                            }`}
                          >
                            {t('settings.runtime.serverBtn')}
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-[11px] font-bold leading-relaxed text-[var(--ink-soft)]">
                      {switchingMode
                        ? t('settings.runtime.switching')
                        : isStandalone
                          ? t('settings.runtime.standaloneDesc')
                          : t('settings.runtime.serverDesc')}
                    </p>
                  </div>

                  {isStandalone ? (
                    /* ==================== STANDALONE MODE: OPTIONAL PC SYNC & SELECTIVE LIBRARY SYNC ==================== */
                    <div
                      data-testid="standalone-peer-sync-card"
                      className="rounded-xl border-2 border-[var(--ink)] fill-sky p-3 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0 flex-1">
                          <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                            <Smartphone className="w-4 h-4 shrink-0" />
                            <span>{t('settings.peerSync.title')}</span>
                          </h3>
                          <p className="text-xs font-bold text-[var(--ink-soft)] leading-relaxed">
                            {t('settings.peerSync.desc')}
                          </p>
                        </div>
                      </div>

                      {/* Sync Status Summary */}
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--ink-soft)]">
                        <span className="font-black text-[var(--ink)]">
                          {syncState.status === 'syncing'
                            ? t('settings.mobile.syncingBtn')
                            : syncState.status === 'offline'
                              ? t('settings.mobile.syncStatusOffline')
                              : syncState.status === 'error'
                                ? t('settings.mobile.syncStatusError', {
                                    msg: syncState.lastError ?? '',
                                  })
                                : syncState.serverRev > 0
                                  ? t('settings.mobile.syncStatusSynced', {
                                      rev: syncState.serverRev,
                                    })
                                  : t('settings.mobile.syncStatusIdle')}
                        </span>
                        <span>·</span>
                        <span>
                          {t('settings.mobile.syncPending', { count: syncState.pendingCount })}
                        </span>
                        <span>·</span>
                        <span>
                          {syncState.lastSyncedAt
                            ? t('settings.mobile.syncLastAt', {
                                time: new Date(syncState.lastSyncedAt).toLocaleTimeString(),
                              })
                            : t('settings.mobile.syncNever')}
                        </span>
                      </div>

                      {/* PC Server URL + Optional Password + Fetch Catalog */}
                      <form onSubmit={handleFetchPeerCatalog} className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-black mb-1">
                              {t('settings.peerSync.urlLabel')}
                            </label>
                            <input
                              type="url"
                              value={peerUrlDraft}
                              onChange={(e) => {
                                setPeerUrlDraft(e.target.value);
                                if (peerSyncLocalError) setPeerSyncLocalError(null);
                              }}
                              placeholder={t('settings.peerSync.urlPlaceholder')}
                              className="ink-input w-full px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-black mb-1">
                              {t('settings.peerSync.tokenLabel')}
                            </label>
                            <input
                              type="password"
                              value={peerTokenDraft}
                              onChange={(e) => setPeerTokenDraft(e.target.value)}
                              placeholder={
                                hasSavedPeerToken
                                  ? t('settings.peerSync.tokenSaved')
                                  : t('settings.peerSync.tokenPlaceholder')
                              }
                              className="ink-input w-full px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="submit"
                            disabled={peerCatalogLoading || !peerUrlDraft.trim()}
                            className="ink-btn fill-cream px-3 py-1.5 text-xs"
                          >
                            {peerCatalogLoading ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>{t('settings.peerSync.fetchingCatalog')}</span>
                              </>
                            ) : (
                              <>
                                <RefreshCw className="w-3.5 h-3.5" />
                                <span>{t('settings.peerSync.fetchCatalogBtn')}</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={
                              syncState.status === 'syncing' ||
                              (!peerUrlDraft.trim() && !peerSyncConfig.serverUrl.trim())
                            }
                            onClick={() => void handlePeerSyncNow()}
                            className="ink-btn fill-mint px-3 py-1.5 text-xs"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                syncState.status === 'syncing' ? 'animate-spin' : ''
                              }`}
                            />
                            <span>
                              {syncState.status === 'syncing'
                                ? t('settings.mobile.syncingBtn')
                                : t('settings.peerSync.syncNowBtn')}
                            </span>
                          </button>

                          {(peerSyncConfig.serverUrl.trim() ||
                            peerUrlDraft.trim() ||
                            peerCatalog !== null) && (
                            <button
                              type="button"
                              disabled={syncState.status === 'syncing'}
                              onClick={() => void handleDisconnectPeer()}
                              className="ink-btn bg-[var(--bg-surface)] px-3 py-1.5 text-xs"
                            >
                              <Unlink className="w-3.5 h-3.5" />
                              <span>{t('settings.peerSync.disconnectBtn')}</span>
                            </button>
                          )}
                        </div>
                      </form>

                      {/* Strip Video Frames Toggle */}
                      <label className="flex items-center gap-2 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs font-black cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(peerSyncConfig.stripVideoFrames)}
                          onChange={(e) =>
                            void updatePeerSyncConfig({ stripVideoFrames: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#1E1D1B] shrink-0"
                        />
                        <span>{t('settings.peerSync.stripVideoFrames')}</span>
                      </label>

                      {/* Peer Catalog Per-Library Checkboxes */}
                      {peerCatalog && (
                        <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-black">
                              {t('settings.peerSync.catalogTitle', {
                                selected: selectedPeerCount,
                                total: peerCatalog.plugins.length,
                              })}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleSelectAllPeerLibraries()}
                                className="ink-btn fill-cream px-2 py-0.5 text-[11px]"
                              >
                                {t('settings.peerSync.selectAll')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleClearPeerLibraries()}
                                className="ink-btn bg-[var(--bg-muted)] px-2 py-0.5 text-[11px]"
                              >
                                {t('settings.peerSync.clearAll')}
                              </button>
                            </div>
                          </div>

                          {peerCatalog.plugins.length === 0 ? (
                            <p className="text-xs font-bold text-[var(--ink-soft)] py-2 text-center">
                              {t('settings.peerSync.catalogEmpty')}
                            </p>
                          ) : (
                            <div className="space-y-1.5 max-h-56 overflow-y-auto ink-scroll pr-1">
                              {peerCatalog.plugins.map((item) => {
                                const checked =
                                  peerSyncConfig.selectedPluginIds === null
                                    ? true
                                    : peerSyncConfig.selectedPluginIds.includes(item.id);
                                return (
                                  <label
                                    key={item.id}
                                    className={`flex items-center justify-between gap-2 rounded-lg border-[1.5px] border-[var(--ink)] px-2.5 py-1.5 cursor-pointer transition-colors ${
                                      checked ? 'fill-cream' : 'bg-[var(--bg-muted)]/60'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0 flex-1">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => void handleTogglePeerLibrary(item.id)}
                                        className="h-4 w-4 accent-[#1E1D1B] shrink-0"
                                      />
                                      <div className="min-w-0 flex-1">
                                        <p className="text-xs font-black truncate">{item.name}</p>
                                        {item.tagline && (
                                          <p className="text-[10.5px] font-bold text-[var(--ink-soft)] truncate">
                                            {item.tagline}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0 text-[10.5px] font-black">
                                      <span className="rounded border border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5">
                                        {t('home.cardCount', { count: item.cardCount })}
                                      </span>
                                      <span className="rounded border border-[var(--ink)] fill-mint px-1.5 py-0.5 font-mono">
                                        {formatBytesHuman(item.approxBytes)}
                                      </span>
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {(peerSyncLocalError || peerCatalogError) && (
                        <div className="rounded-lg border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black break-words">
                          {peerSyncLocalError || peerCatalogError}
                        </div>
                      )}

                      {peerSyncNotice && (
                        <p className="text-xs font-black text-[var(--em-green)]">
                          {peerSyncNotice}
                        </p>
                      )}
                    </div>
                  ) : (
                    /* ==================== SERVER (PC) MODE: QR CODE SWITCHER (WIFI LAN / TAILSCALE / PUBLIC) ==================== */
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                              <Smartphone className="w-4 h-4" />
                              {t('settings.mobile.title')}
                            </h3>
                            {desktopApp && (
                              <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-2 py-0.5 text-[11px] font-black">
                                {t('settings.mobile.desktopBadge')}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                            {t('settings.mobile.desc')}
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
                          <span>{t('settings.mobile.refreshBtn')}</span>
                        </button>
                      </div>

                      {networkError && (
                        <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                          {networkError}
                        </div>
                      )}

                      {/* Browser / Mobile Connected Server Mode: Server URL & Sync Card (hidden on Electron PC Host) */}
                      {!desktopApp && (
                        <form
                          onSubmit={handleSaveServerUrl}
                          className="rounded-xl border-2 border-[var(--ink)] fill-mint p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="space-y-0.5">
                              <h4 className="text-sm font-black flex items-center gap-1.5">
                                <RefreshCw
                                  className={`w-4 h-4 shrink-0 ${
                                    syncState.status === 'syncing' ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>{t('settings.mobile.syncTitle')}</span>
                              </h4>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--ink-soft)]">
                                <span>
                                  {syncState.status === 'offline'
                                    ? t('settings.mobile.syncStatusOffline')
                                    : syncState.status === 'error'
                                      ? t('settings.mobile.syncStatusError', {
                                          msg: syncState.lastError ?? '',
                                        })
                                      : syncState.serverRev > 0
                                        ? t('settings.mobile.syncStatusSynced', {
                                            rev: syncState.serverRev,
                                          })
                                        : t('settings.mobile.syncStatusIdle')}
                                </span>
                                <span>·</span>
                                <span>
                                  {t('settings.mobile.syncPending', {
                                    count: syncState.pendingCount,
                                  })}
                                </span>
                                <span>·</span>
                                <span>
                                  {syncState.lastSyncedAt
                                    ? t('settings.mobile.syncLastAt', {
                                        time: new Date(syncState.lastSyncedAt).toLocaleTimeString(),
                                      })
                                    : t('settings.mobile.syncNever')}
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={syncState.status === 'syncing'}
                              onClick={() => void syncNow()}
                              className="ink-btn fill-cream px-2.5 py-1 text-xs shrink-0"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${
                                  syncState.status === 'syncing' ? 'animate-spin' : ''
                                }`}
                              />
                              <span>
                                {syncState.status === 'syncing'
                                  ? t('settings.mobile.syncingBtn')
                                  : t('settings.mobile.syncNowBtn')}
                              </span>
                            </button>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] font-black">
                              {t('settings.mobile.serverUrlLabel')}
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                type="text"
                                value={serverUrlDraft}
                                onChange={(e) => setServerUrlDraft(e.target.value)}
                                placeholder={t('settings.mobile.serverUrlPlaceholder')}
                                className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="submit"
                                className="ink-btn fill-sky px-2.5 py-1.5 text-xs shrink-0"
                              >
                                {t('settings.mobile.serverUrlSave')}
                              </button>
                              {serverUrlDraft && (
                                <button
                                  type="button"
                                  onClick={() => void handleResetServerUrl()}
                                  className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs shrink-0"
                                >
                                  {t('settings.mobile.serverUrlReset')}
                                </button>
                              )}
                            </div>
                            {serverUrlNotice && (
                              <p className="text-[11px] font-black text-[var(--ink)]">
                                {serverUrlNotice}
                              </p>
                            )}
                          </div>
                        </form>
                      )}

                      {/* QR Code & Classified Access URLs (Public / Wi-Fi LAN / Tailscale) */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
                        <div className="sm:col-span-5 flex flex-col items-center justify-center rounded-2xl border-2 border-[var(--ink)] bg-white p-3.5 shadow-[3px_3px_0_var(--shadow-ink)]">
                          {loadingNetwork ? (
                            <div className="w-40 h-40 flex items-center justify-center text-[#1E1D1B]">
                              <Loader2 className="w-7 h-7 animate-spin" />
                            </div>
                          ) : activeQrSvg ? (
                            <div
                              data-testid="mobile-qr-svg"
                              className="w-40 h-40 [&>svg]:w-full [&>svg]:h-full"
                              dangerouslySetInnerHTML={{ __html: activeQrSvg }}
                            />
                          ) : (
                            <div className="w-40 h-40 flex flex-col items-center justify-center text-center text-xs font-extrabold text-[#1E1D1B] p-3">
                              <Wifi className="w-7 h-7 mb-2" />
                              {t('settings.mobile.noLan')}
                            </div>
                          )}
                          <span className="mt-2 rounded-md border-[1.5px] border-[#1E1D1B] bg-[#FDF0C4] px-2 py-0.5 text-[11px] font-black text-[#1E1D1B]">
                            {activeQrKind === 'public'
                              ? t('settings.mobile.qrPublic')
                              : activeQrKind === 'tailscale'
                                ? t('settings.mobile.qrTailscale')
                                : t('settings.mobile.qrLan')}
                          </span>
                          {activeQrUrl && (
                            <code className="mt-1 max-w-full truncate text-[10px] font-bold text-[#444]">
                              {activeQrUrl}
                            </code>
                          )}
                        </div>

                        <div className="sm:col-span-7 space-y-2.5">
                          <div className="rounded-xl border-2 border-[var(--ink)] fill-cream p-3 space-y-2.5">
                            {allQrCandidates.size > 1 && (
                              <p className="text-[10.5px] font-bold text-[var(--ink-soft)]">
                                {t('settings.mobile.qrSwitchHint')}
                              </p>
                            )}

                            {/* 0. Live Desktop Tunnel URL (when active & distinct from saved publicUrl) */}
                            {liveTunnelUrl && liveTunnelUrl !== networkInfo?.publicUrl && (
                              <div>
                                <p className="text-xs font-black mb-1 flex items-center gap-1">
                                  <Radio className="w-3.5 h-3.5 shrink-0" />
                                  <span>{t('settings.tunnel.qrLiveLabel')}</span>
                                </p>
                                <div
                                  className={`flex items-center justify-between gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1.5 ${
                                    activeQrUrl === liveTunnelUrl
                                      ? 'fill-sky'
                                      : 'bg-[var(--bg-surface)]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => setSelectedQrUrl(liveTunnelUrl)}
                                    className="text-left min-w-0 flex-1"
                                  >
                                    <code className="block text-xs font-black truncate">
                                      {liveTunnelUrl}
                                    </code>
                                  </button>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedQrUrl(liveTunnelUrl)}
                                      className={`ink-btn px-1.5 py-0.5 text-[10.5px] ${
                                        activeQrUrl === liveTunnelUrl
                                          ? 'fill-cream'
                                          : 'bg-[var(--bg-surface)]'
                                      }`}
                                    >
                                      <QrCode className="w-3 h-3" />
                                      <span>
                                        {activeQrUrl === liveTunnelUrl
                                          ? t('settings.mobile.qrActiveBtn')
                                          : t('settings.mobile.qrShowBtn')}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopy(liveTunnelUrl)}
                                      className="ink-btn fill-mint px-2 py-0.5 text-[10.5px]"
                                    >
                                      {copiedText === liveTunnelUrl ? (
                                        <>
                                          <Check className="w-3 h-3" />
                                          <span>{t('common.copied')}</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3" />
                                          <span>{t('common.copy')}</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* 1. Public URL */}
                            {networkInfo?.publicUrl && (
                              <div>
                                <p className="text-xs font-black mb-1 flex items-center gap-1">
                                  <Globe className="w-3.5 h-3.5 shrink-0" />
                                  <span>{t('settings.mobile.publicUrlLabel')}</span>
                                </p>
                                <div
                                  className={`flex items-center justify-between gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1.5 ${
                                    activeQrUrl === networkInfo.publicUrl
                                      ? 'fill-sky'
                                      : 'bg-[var(--bg-surface)]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => setSelectedQrUrl(networkInfo.publicUrl!)}
                                    className="text-left min-w-0 flex-1"
                                  >
                                    <code className="block text-xs font-black truncate">
                                      {networkInfo.publicUrl}
                                    </code>
                                  </button>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedQrUrl(networkInfo.publicUrl!)}
                                      className={`ink-btn px-1.5 py-0.5 text-[10.5px] ${
                                        activeQrUrl === networkInfo.publicUrl
                                          ? 'fill-cream'
                                          : 'bg-[var(--bg-surface)]'
                                      }`}
                                    >
                                      <QrCode className="w-3 h-3" />
                                      <span>
                                        {activeQrUrl === networkInfo.publicUrl
                                          ? t('settings.mobile.qrActiveBtn')
                                          : t('settings.mobile.qrShowBtn')}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopy(networkInfo.publicUrl!)}
                                      className="ink-btn fill-mint px-2 py-0.5 text-[10.5px]"
                                    >
                                      {copiedText === networkInfo.publicUrl ? (
                                        <>
                                          <Check className="w-3 h-3" />
                                          <span>{t('common.copied')}</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3" />
                                          <span>{t('common.copy')}</span>
                                        </>
                                      )}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            {/* 2. Wi-Fi LAN URLs */}
                            <div>
                              <p className="text-xs font-black mb-1 flex items-center gap-1">
                                <Wifi className="w-3.5 h-3.5 shrink-0" />
                                <span>{t('settings.mobile.lanUrlsLabel')}</span>
                              </p>
                              {lanUrls.length > 0 ? (
                                <div className="space-y-1.5">
                                  {lanUrls.map((url) => {
                                    const isActive = activeQrUrl === url;
                                    return (
                                      <div
                                        key={url}
                                        className={`flex items-center justify-between gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1.5 ${
                                          isActive ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => setSelectedQrUrl(url)}
                                          className="text-left min-w-0 flex-1"
                                        >
                                          <code className="block text-xs font-black truncate">
                                            {url}
                                          </code>
                                        </button>
                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => setSelectedQrUrl(url)}
                                            className={`ink-btn px-1.5 py-0.5 text-[10.5px] ${
                                              isActive
                                                ? 'fill-cream'
                                                : 'bg-[var(--bg-surface)]'
                                            }`}
                                          >
                                            <QrCode className="w-3 h-3" />
                                            <span>
                                              {isActive
                                                ? t('settings.mobile.qrActiveBtn')
                                                : t('settings.mobile.qrShowBtn')}
                                            </span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopy(url)}
                                            className="ink-btn fill-mint px-2 py-0.5 text-[10.5px]"
                                          >
                                            {copiedText === url ? (
                                              <>
                                                <Check className="w-3 h-3" />
                                                <span>{t('common.copied')}</span>
                                              </>
                                            ) : (
                                              <>
                                                <Copy className="w-3 h-3" />
                                                <span>{t('common.copy')}</span>
                                              </>
                                            )}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="text-xs font-bold text-[var(--ink-soft)]">
                                  {t('settings.mobile.localhostOnly', {
                                    port: networkInfo?.webPort ?? 5173,
                                  })}
                                </p>
                              )}
                            </div>

                            {/* 3. Tailscale Mesh URLs */}
                            {tailscaleUrls.length > 0 && (
                              <div>
                                <p className="text-xs font-black mb-1 flex items-center gap-1">
                                  <Network className="w-3.5 h-3.5 shrink-0" />
                                  <span>{t('settings.mobile.tailscaleUrlsLabel')}</span>
                                </p>
                                <div className="space-y-1.5">
                                  {tailscaleUrls.map((url) => {
                                    const isActive = activeQrUrl === url;
                                    return (
                                      <div
                                        key={url}
                                        className={`flex items-center justify-between gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1.5 ${
                                          isActive ? 'fill-sky' : 'bg-[var(--bg-surface)]'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => setSelectedQrUrl(url)}
                                          className="text-left min-w-0 flex-1"
                                        >
                                          <code className="block text-xs font-black truncate">
                                            {url}
                                          </code>
                                        </button>
                                        <div className="flex items-center gap-1 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => setSelectedQrUrl(url)}
                                            className={`ink-btn px-1.5 py-0.5 text-[10.5px] ${
                                              isActive
                                                ? 'fill-cream'
                                                : 'bg-[var(--bg-surface)]'
                                            }`}
                                          >
                                            <QrCode className="w-3 h-3" />
                                            <span>
                                              {isActive
                                                ? t('settings.mobile.qrActiveBtn')
                                                : t('settings.mobile.qrShowBtn')}
                                            </span>
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleCopy(url)}
                                            className="ink-btn fill-mint px-2 py-0.5 text-[10.5px]"
                                          >
                                            {copiedText === url ? (
                                              <>
                                                <Check className="w-3 h-3" />
                                                <span>{t('common.copied')}</span>
                                              </>
                                            ) : (
                                              <>
                                                <Copy className="w-3 h-3" />
                                                <span>{t('common.copy')}</span>
                                              </>
                                            )}
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* 1-Line Windows Firewall Tip */}
                            <p className="rounded-lg border border-dashed border-[var(--ink)]/50 bg-[var(--bg-surface)]/80 px-2 py-1 text-[10.5px] font-bold leading-snug text-[var(--ink-soft)]">
                              {t('settings.mobile.firewallTip', { port: activePort })}
                            </p>

                            {networkInfo && (
                              <p className="text-[11px] font-bold text-[var(--ink-muted)]">
                                {networkInfo.webPort === networkInfo.port
                                  ? t('settings.mobile.portSingle', { port: networkInfo.port })
                                  : t('settings.mobile.portSplit', {
                                      webPort: networkInfo.webPort,
                                      port: networkInfo.port,
                                    })}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* One-Click Cloudflare Tunnel Card (Desktop Electron only) */}
                      {desktopApp && (
                        <form
                          data-testid="desktop-tunnel-card"
                          onSubmit={(e) => void handleSaveTunnelConfig(e)}
                          className="rounded-xl border-2 border-[var(--ink)] fill-paper p-3 space-y-2.5 min-w-0"
                        >
                          <input
                            ref={tunnelImportInputRef}
                            type="file"
                            accept="application/json,.json"
                            onChange={(e) => void handleImportTunnelConfig(e)}
                            className="hidden"
                          />

                          {/* Header: Title + Status Pill + 1-Click Start/Stop */}
                          <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <h4 className="text-sm font-black tracking-tight flex items-center gap-1.5">
                                  <Radio className="w-4 h-4 shrink-0" />
                                  <span>{t('settings.tunnel.title')}</span>
                                </h4>
                                <span
                                  data-testid="tunnel-status-pill"
                                  className={`rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[10.5px] font-black ${
                                    tunnelStatus?.state === 'running'
                                      ? 'fill-mint'
                                      : tunnelStatus?.state === 'starting'
                                        ? 'fill-cream'
                                        : tunnelStatus?.state === 'error'
                                          ? 'fill-coral'
                                          : 'bg-[var(--bg-muted)]'
                                  }`}
                                >
                                  {tunnelStatus?.state === 'running'
                                    ? t('settings.tunnel.statusRunning')
                                    : tunnelStatus?.state === 'starting'
                                      ? t('settings.tunnel.statusStarting')
                                      : tunnelStatus?.state === 'error'
                                        ? t('settings.tunnel.statusError')
                                        : t('settings.tunnel.statusStopped')}
                                </span>
                              </div>
                              <p className="text-[11px] font-bold text-[var(--ink-soft)] leading-snug break-words">
                                {t('settings.tunnel.desc')}
                              </p>
                            </div>

                            <button
                              type="button"
                              data-testid="tunnel-toggle-btn"
                              disabled={tunnelBusy !== null}
                              onClick={() => void handleToggleTunnel()}
                              className={`ink-btn px-3 py-1.5 text-xs shrink-0 ${
                                tunnelStatus?.state === 'running' ||
                                tunnelStatus?.state === 'starting'
                                  ? 'fill-coral'
                                  : 'fill-mint'
                              }`}
                            >
                              {tunnelBusy === 'starting' || tunnelBusy === 'stopping' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : tunnelStatus?.state === 'running' ||
                                tunnelStatus?.state === 'starting' ? (
                                <Square className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {tunnelBusy === 'starting'
                                  ? t('settings.tunnel.startingBtn')
                                  : tunnelBusy === 'stopping'
                                    ? t('settings.tunnel.stoppingBtn')
                                    : tunnelStatus?.state === 'running' ||
                                        tunnelStatus?.state === 'starting'
                                      ? t('settings.tunnel.stopBtn')
                                      : t('settings.tunnel.startBtn')}
                              </span>
                            </button>
                          </div>

                          {/* Gentle Security Warning if Tunnel Active without Remote Access Password */}
                          {(tunnelStatus?.state === 'running' ||
                            tunnelStatus?.state === 'starting') &&
                            !remoteAccess.enabled && (
                              <div
                                data-testid="tunnel-no-password-warn"
                                className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 flex items-start gap-2 text-[11px] font-black leading-snug"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span className="break-words">
                                  {t('settings.tunnel.noPasswordWarn')}
                                </span>
                              </div>
                            )}

                          {/* Live Tunnel URL Banner */}
                          {liveTunnelUrl && (
                            <div
                              data-testid="tunnel-live-url"
                              className="rounded-lg border-[1.5px] border-[var(--ink)] fill-mint px-2.5 py-2 space-y-1 min-w-0"
                            >
                              <p className="text-[10.5px] font-black">
                                {t('settings.tunnel.liveUrlLabel')}
                              </p>
                              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                                <code className="text-xs font-black truncate min-w-0 flex-1 select-all">
                                  {liveTunnelUrl}
                                </code>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedQrUrl(liveTunnelUrl)}
                                    className="ink-btn fill-cream px-2 py-0.5 text-[10.5px]"
                                  >
                                    <QrCode className="w-3 h-3" />
                                    <span>
                                      {activeQrUrl === liveTunnelUrl
                                        ? t('settings.mobile.qrActiveBtn')
                                        : t('settings.mobile.qrShowBtn')}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopy(liveTunnelUrl)}
                                    className="ink-btn bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px]"
                                  >
                                    {copiedText === liveTunnelUrl ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        <span>{t('common.copied')}</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3 h-3" />
                                        <span>{t('common.copy')}</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Mode Toggle Pills */}
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                data-testid="tunnel-mode-named"
                                onClick={() =>
                                  setTunnelDraft((prev) => ({ ...prev, mode: 'named' }))
                                }
                                className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-1 text-[11px] font-black transition-colors ${
                                  tunnelDraft.mode === 'named'
                                    ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                                    : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)]'
                                }`}
                              >
                                {t('settings.tunnel.modeNamed')}
                              </button>
                              <button
                                type="button"
                                data-testid="tunnel-mode-quick"
                                onClick={() =>
                                  setTunnelDraft((prev) => ({ ...prev, mode: 'quick' }))
                                }
                                className={`rounded-md border-[1.5px] border-[var(--ink)] px-2.5 py-1 text-[11px] font-black transition-colors ${
                                  tunnelDraft.mode === 'quick'
                                    ? 'fill-sky shadow-[2px_2px_0_var(--shadow-ink)]'
                                    : 'bg-[var(--bg-muted)] hover:bg-[var(--fill-sky)]'
                                }`}
                              >
                                {t('settings.tunnel.modeQuick')}
                              </button>
                            </div>
                            <p className="text-[11px] font-bold text-[var(--ink-soft)] leading-snug break-words">
                              {tunnelDraft.mode === 'named'
                                ? t('settings.tunnel.modeNamedHint')
                                : t('settings.tunnel.modeQuickHint')}
                            </p>
                          </div>

                          {/* Named Tunnel Inputs */}
                          {tunnelDraft.mode === 'named' && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 min-w-0">
                              <div className="min-w-0">
                                <label className="block text-[11px] font-black mb-1">
                                  {t('settings.tunnel.domainLabel')}
                                </label>
                                <input
                                  type="text"
                                  data-testid="tunnel-domain-input"
                                  value={tunnelDraft.customDomain}
                                  onChange={(e) =>
                                    setTunnelDraft((prev) => ({
                                      ...prev,
                                      customDomain: e.target.value,
                                    }))
                                  }
                                  placeholder={t('settings.tunnel.domainPlaceholder')}
                                  className="ink-input w-full min-w-0 px-2.5 py-1.5 text-xs"
                                />
                              </div>

                              <div className="min-w-0">
                                <div className="flex items-center justify-between gap-1 mb-1">
                                  <label className="block text-[11px] font-black truncate">
                                    {t('settings.tunnel.tokenLabel')}
                                  </label>
                                  {settings?.tunnel?.hasTunnelToken && (
                                    <button
                                      type="button"
                                      data-testid="tunnel-clear-token-btn"
                                      disabled={tunnelBusy !== null}
                                      onClick={() =>
                                        void handleSaveTunnelConfig(undefined, {
                                          tunnelToken: '',
                                          clearTunnelToken: true,
                                        })
                                      }
                                      className="inline-flex items-center gap-0.5 rounded border border-[var(--ink)] bg-[var(--bg-muted)] hover:bg-[var(--fill-coral)] px-1.5 py-0 text-[10px] font-black shrink-0"
                                    >
                                      <Trash2 className="w-2.5 h-2.5" />
                                      <span>{t('settings.tunnel.clearTokenBtn')}</span>
                                    </button>
                                  )}
                                </div>
                                <input
                                  type="password"
                                  data-testid="tunnel-token-input"
                                  value={tunnelDraft.tunnelToken}
                                  onChange={(e) => handleTunnelTokenChange(e.target.value)}
                                  placeholder={
                                    settings?.tunnel?.hasTunnelToken
                                      ? t('settings.tunnel.tokenSavedPlaceholder', {
                                          masked: settings.tunnel.tunnelTokenMasked || '••••',
                                        })
                                      : t('settings.tunnel.tokenPlaceholder')
                                  }
                                  className="ink-input w-full min-w-0 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            </div>
                          )}

                          {/* Binary Detection + Custom Path + Auto-Start */}
                          <div className="rounded-lg border-[1.5px] border-dashed border-[var(--ink-muted)] bg-[var(--bg-muted)]/60 p-2.5 space-y-2 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span
                                data-testid="tunnel-binary-badge"
                                className={`inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[10.5px] font-black shrink-0 ${
                                  tunnelStatus?.binaryFound ? 'fill-mint' : 'fill-cream'
                                }`}
                              >
                                {tunnelStatus?.binaryFound ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <AlertTriangle className="w-3 h-3" />
                                )}
                                <span>
                                  {tunnelStatus?.binaryFound
                                    ? t('settings.tunnel.binaryDetected')
                                    : t('settings.tunnel.binaryMissing')}
                                </span>
                              </span>
                              {tunnelStatus?.binaryFound && tunnelStatus.binaryPath ? (
                                <code className="text-[10.5px] font-bold text-[var(--ink-soft)] truncate min-w-0 flex-1">
                                  {tunnelStatus.binaryPath}
                                </code>
                              ) : (
                                <span className="text-[10.5px] font-bold text-[var(--ink-soft)] leading-snug break-words flex-1 min-w-0">
                                  {t('settings.tunnel.binaryMissingHint')}
                                </span>
                              )}
                            </div>

                            <div className="space-y-1 min-w-0">
                              <label className="block text-[10.5px] font-black">
                                {t('settings.tunnel.binaryPathLabel')}
                              </label>
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <input
                                  type="text"
                                  value={tunnelDraft.binaryPath}
                                  onChange={(e) =>
                                    setTunnelDraft((prev) => ({
                                      ...prev,
                                      binaryPath: e.target.value,
                                    }))
                                  }
                                  placeholder={t('settings.tunnel.binaryPathPlaceholder')}
                                  className="ink-input flex-1 min-w-[160px] px-2.5 py-1 text-xs"
                                />
                                <button
                                  type="button"
                                  data-testid="tunnel-pick-binary-btn"
                                  onClick={() => void handlePickTunnelBinary()}
                                  className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-xs shrink-0"
                                >
                                  <FolderOpen className="w-3.5 h-3.5" />
                                  <span>{t('settings.tunnel.pickBinaryBtn')}</span>
                                </button>
                              </div>
                            </div>

                            <label className="flex items-center gap-2 cursor-pointer select-none pt-0.5">
                              <input
                                type="checkbox"
                                data-testid="tunnel-autostart-checkbox"
                                checked={tunnelDraft.autoStart}
                                onChange={(e) =>
                                  setTunnelDraft((prev) => ({
                                    ...prev,
                                    autoStart: e.target.checked,
                                  }))
                                }
                                className="h-3.5 w-3.5 accent-[#1E1D1B] shrink-0"
                              />
                              <span className="text-[11px] font-black text-[var(--ink)]">
                                {t('settings.tunnel.autoStartLabel')}
                              </span>
                            </label>
                          </div>

                          {/* Error Banner */}
                          {(tunnelError ||
                            (tunnelStatus?.state === 'error' && tunnelStatus.lastError)) && (
                            <div
                              data-testid="tunnel-error-banner"
                              className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 text-[11px] font-black break-words"
                            >
                              {tunnelError || tunnelStatus?.lastError}
                            </div>
                          )}

                          {/* Collapsible Live Logs */}
                          <details
                            data-testid="tunnel-logs-details"
                            className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                          >
                            <summary className="cursor-pointer text-[11px] font-black text-[var(--ink)] inline-flex items-center gap-1.5">
                              <Terminal className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {t('settings.tunnel.logsSummary', {
                                  count: tunnelStatus?.recentLogs?.length ?? 0,
                                })}
                              </span>
                            </summary>
                            {tunnelStatus?.recentLogs && tunnelStatus.recentLogs.length > 0 ? (
                              <pre className="mt-1.5 max-h-36 overflow-y-auto ink-scroll rounded-md border border-[var(--ink-muted)] bg-[var(--bg-muted)] p-2 font-mono text-[10px] leading-relaxed whitespace-pre-wrap break-all text-[var(--ink-soft)]">
                                {tunnelStatus.recentLogs.join('\n')}
                              </pre>
                            ) : (
                              <p className="mt-1.5 text-[10.5px] font-bold text-[var(--ink-muted)]">
                                {t('settings.tunnel.logsEmpty')}
                              </p>
                            )}
                          </details>

                          {/* Footer: Local JSON Import/Export + Save Button */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                data-testid="tunnel-import-btn"
                                disabled={tunnelBusy !== null}
                                onClick={() => tunnelImportInputRef.current?.click()}
                                className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                              >
                                <Upload className="w-3 h-3" />
                                <span>{t('settings.tunnel.importBtn')}</span>
                              </button>
                              <button
                                type="button"
                                data-testid="tunnel-export-btn"
                                title={t('settings.tunnel.exportTooltip')}
                                onClick={handleExportTunnelConfig}
                                className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                              >
                                <Download className="w-3 h-3" />
                                <span>{t('settings.tunnel.exportBtn')}</span>
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {tunnelNotice && (
                                <span className="text-[11px] font-black text-[var(--em-green)]">
                                  {tunnelNotice}
                                </span>
                              )}
                              <button
                                type="submit"
                                data-testid="tunnel-save-btn"
                                disabled={tunnelBusy !== null}
                                className="ink-btn fill-cream px-3 py-1.5 text-xs"
                              >
                                {tunnelBusy === 'saving' ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                                <span>{t('settings.tunnel.saveBtn')}</span>
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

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
                              {t('settings.mobile.requirePwd')}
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
                            <span>{t('settings.mobile.genPwdBtn')}</span>
                          </button>
                        </div>

                        <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                          {t('settings.mobile.pwdDesc')}
                        </p>

                        {freshGeneratedToken && (
                          <div className="rounded-lg border-2 border-[var(--ink)] fill-cream p-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-black">
                                {t('settings.mobile.freshPwdNotice')}
                              </p>
                              <button
                                type="button"
                                onClick={() => setFreshGeneratedToken(null)}
                                aria-label={t('common.close')}
                                className="p-0.5 rounded hover:bg-[var(--fill-coral)] transition-colors cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <code className="text-xs font-black break-all select-all">
                                {freshGeneratedToken}
                              </code>
                              <button
                                type="button"
                                onClick={() => void handleCopyFreshToken(freshGeneratedToken)}
                                className="ink-btn fill-mint px-2 py-0.5 text-[11px] shrink-0"
                              >
                                {copiedText === freshGeneratedToken ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    <span>{t('common.copied')}</span>
                                  </>
                                ) : (
                                  t('settings.mobile.copyPwd')
                                )}
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-black mb-1">
                              {t('settings.mobile.publicUrlInputLabel')}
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
                              {t('settings.mobile.pwdInputLabel')}
                            </label>
                            <input
                              type="password"
                              value={remoteAccess.accessToken}
                              onChange={(e) =>
                                setRemoteAccess({ ...remoteAccess, accessToken: e.target.value })
                              }
                              placeholder={
                                settings?.remoteAccess?.hasAccessToken
                                  ? t('settings.mobile.pwdConfigured', {
                                      masked: settings.remoteAccess.accessTokenMasked,
                                    })
                                  : t('settings.mobile.pwdPlaceholder')
                              }
                              className="ink-input w-full px-2.5 py-1.5 text-xs"
                            />
                          </div>
                        </div>

                        <details className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-2">
                          <summary className="cursor-pointer text-[11.5px] font-black text-[var(--ink)]">
                            {t('settings.mobile.awayHelpTitle')}
                          </summary>
                          <p className="mt-1.5 text-[11px] font-bold leading-relaxed text-[var(--ink-soft)]">
                            {t('settings.mobile.awayHelpPrefix')}
                            <code className="rounded border border-[var(--ink)] bg-[var(--bg-muted)] px-1 py-0.5">
                              http://127.0.0.1:{activePort}
                            </code>
                            {t('settings.mobile.awayHelpSuffix')}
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
                            {saving ? t('common.saving') : t('settings.mobile.saveBtn')}
                          </button>
                        </div>
                      </form>

                      {/* iPad Fullscreen PWA & Apple Pencil Guide */}
                      <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-3 space-y-1">
                        <h4 className="text-xs font-black flex items-center gap-1.5">
                          <Tablet className="w-4 h-4 shrink-0" />
                          <span>{t('settings.mobile.ipadTitle')}</span>
                        </h4>
                        <p className="text-[11px] font-bold leading-relaxed text-[var(--ink-soft)]">
                          {t('settings.mobile.ipadDesc')}
                        </p>
                      </div>
                    </>
                  )}

                  {/* ==================== DEVICE STORAGE USAGE & CLEANUP CARD (Browser / Mobile PWA only) ==================== */}
                  {!desktopApp && (
                    <div
                      data-testid="storage-cleanup-card"
                      className="rounded-xl border-2 border-[var(--ink)] fill-paper p-3 space-y-2.5"
                    >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-black tracking-tight flex items-center gap-1.5">
                          <Database className="w-4 h-4 shrink-0" />
                          <span>{t('settings.storage.title')}</span>
                        </h4>
                        <p className="text-[11px] font-bold text-[var(--ink-soft)] mt-0.5 leading-relaxed">
                          {t('settings.storage.desc')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {storageBreakdown && (
                          <span className="rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-2 py-0.5 text-[11px] font-black font-mono">
                            {t('settings.storage.total', {
                              size: formatBytesHuman(storageBreakdown.totalBytes),
                            })}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={storageBreakdownLoading}
                          onClick={() => void refreshStorageBreakdown()}
                          className="ink-btn fill-sky px-2 py-1 text-[11px]"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${storageBreakdownLoading ? 'animate-spin' : ''}`}
                          />
                          <span>{t('common.refresh')}</span>
                        </button>
                      </div>
                    </div>

                    {storageBreakdownLoading && !storageBreakdown ? (
                      <p className="text-xs font-bold text-[var(--ink-muted)] inline-flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{t('settings.storage.loading')}</span>
                      </p>
                    ) : storageBreakdown ? (
                      <>
                        {/* Category Breakdown Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                          {(
                            [
                              {
                                label: t('settings.storage.catCards'),
                                stat: storageBreakdown.cards,
                                fill: 'fill-cream',
                              },
                              {
                                label: t('settings.storage.catChats'),
                                stat: storageBreakdown.chats,
                                fill: 'fill-sky',
                              },
                              {
                                label: t('settings.storage.catInk'),
                                stat: storageBreakdown.annotations,
                                fill: 'fill-lilac',
                              },
                              {
                                label: t('settings.storage.catRefs'),
                                stat: storageBreakdown.references,
                                fill: 'fill-mint',
                              },
                              {
                                label: t('settings.storage.catBlobs'),
                                stat: storageBreakdown.blobs,
                                fill: 'bg-[var(--bg-surface)]',
                              },
                            ] as const
                          ).map((cat) => (
                            <div
                              key={cat.label}
                              className={`rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-1.5 ${cat.fill}`}
                            >
                              <p className="text-[10.5px] font-black truncate">{cat.label}</p>
                              <p className="text-xs font-black font-mono mt-0.5">
                                {formatBytesHuman(cat.stat.bytes)}
                              </p>
                              <p className="text-[10px] font-bold text-[var(--ink-soft)]">
                                {t('settings.storage.itemCount', { count: cat.stat.count })}
                              </p>
                            </div>
                          ))}
                        </div>

                        {/* Browser Storage Quota Bar (if available) */}
                        {typeof storageBreakdown.quotaBytes === 'number' &&
                          storageBreakdown.quotaBytes > 0 && (
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[10.5px] font-bold text-[var(--ink-soft)]">
                                <span>
                                  {t('settings.storage.quota', {
                                    used: formatBytesHuman(
                                      storageBreakdown.usageBytes ?? storageBreakdown.totalBytes,
                                    ),
                                    quota: formatBytesHuman(storageBreakdown.quotaBytes),
                                  })}
                                </span>
                                <span className="font-mono">
                                  {Math.min(
                                    100,
                                    Math.round(
                                      ((storageBreakdown.usageBytes ?? storageBreakdown.totalBytes) /
                                        storageBreakdown.quotaBytes) *
                                        100,
                                    ),
                                  )}
                                  %
                                </span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full border border-[var(--ink)] bg-[var(--bg-muted)]">
                                <div
                                  style={{
                                    width: `${Math.min(
                                      100,
                                      Math.max(
                                        2,
                                        Math.round(
                                          ((storageBreakdown.usageBytes ??
                                            storageBreakdown.totalBytes) /
                                            storageBreakdown.quotaBytes) *
                                            100,
                                        ),
                                      ),
                                    )}%`,
                                  }}
                                  className="h-full bg-[#6EE7B7]"
                                />
                              </div>
                            </div>
                          )}
                      </>
                    ) : null}

                    {/* Targeted Cache Cleanup Buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={cleaningAction !== null}
                        onClick={() => void handleClearLocalBlobs()}
                        className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                      >
                        {cleaningAction === 'blobs' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>{t('settings.storage.clearBlobsBtn')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={cleaningAction !== null}
                        onClick={() => void handleClearLocalChats()}
                        className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                      >
                        {cleaningAction === 'chats' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>{t('settings.storage.clearChatsBtn')}</span>
                      </button>
                    </div>

                    {/* Locally Stored Libraries with Non-Destructive Prune */}
                    <div className="space-y-1.5 pt-1 border-t border-dashed border-[var(--ink-muted)]">
                      <p className="text-xs font-black">
                        {t('settings.storage.localLibsTitle', { count: plugins.length })}
                      </p>
                      {plugins.length === 0 ? (
                        <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                          {t('settings.storage.localLibsEmpty')}
                        </p>
                      ) : (
                        <div className="space-y-1.5 max-h-48 overflow-y-auto ink-scroll pr-1">
                          {plugins.map((plugin) => {
                            const isConfirming = confirmPruneId === plugin.id;
                            const isPruning = pruningPluginId === plugin.id;
                            return (
                              <div
                                key={plugin.id}
                                className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2.5 py-1.5 space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <span className="text-xs font-black truncate block">
                                      {plugin.name}
                                    </span>
                                    <span className="text-[10.5px] font-bold text-[var(--ink-soft)]">
                                      {t('home.cardCount', { count: plugin.cards.length })}
                                    </span>
                                  </div>
                                  {!isConfirming && (
                                    <button
                                      type="button"
                                      disabled={isPruning}
                                      onClick={() => setConfirmPruneId(plugin.id)}
                                      className="ink-btn bg-[var(--bg-muted)] hover:bg-[var(--fill-coral)] px-2 py-1 text-[11px] shrink-0"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>{t('settings.storage.pruneBtn')}</span>
                                    </button>
                                  )}
                                </div>

                                {isConfirming && (
                                  <div className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-2 space-y-1.5">
                                    <p className="text-[11px] font-black leading-snug">
                                      {t('settings.storage.pruneConfirmPrompt', {
                                        name: plugin.name,
                                      })}
                                    </p>
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        type="button"
                                        disabled={isPruning}
                                        onClick={() => setConfirmPruneId(null)}
                                        className="ink-btn bg-[var(--bg-surface)] px-2 py-0.5 text-[11px]"
                                      >
                                        {t('common.cancel')}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isPruning}
                                        onClick={() =>
                                          void handlePruneLocalPlugin(plugin.id, plugin.name)
                                        }
                                        className="ink-btn fill-cream px-2.5 py-0.5 text-[11px]"
                                      >
                                        {isPruning ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Trash2 className="w-3 h-3" />
                                        )}
                                        <span>{t('settings.storage.pruneConfirmBtn')}</span>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {storageNotice && (
                      <p className="text-xs font-black text-[var(--em-green)]">{storageNotice}</p>
                    )}
                    </div>
                  )}
                </div>
              )}

              {settingsTab === 'tools' && (
                /* TAB 3: Local Custom Tool Library, MCP Servers, Learner Memory & Diagnostics */
                <div className="space-y-3">
                  {isStandalone && (
                    <div className="rounded-xl border-2 border-[var(--ink)] fill-cream px-3 py-2.5 text-xs font-bold leading-relaxed text-[var(--ink)]">
                      {t('settings.tools.standaloneNote')}
                    </div>
                  )}

                  {runtimeCapabilities.canRunPythonTools && (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                            <Wrench className="w-4 h-4" />
                            {t('settings.tools.title')}
                          </h3>
                          <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                            {t('settings.tools.desc')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void refreshCustomTools()}
                          className="ink-btn fill-sky px-2.5 py-1 text-xs"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t('settings.tools.refreshBtn')}</span>
                        </button>
                      </div>

                      {customTools.length === 0 ? (
                        <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-6 text-center space-y-1.5">
                          <p className="text-sm font-black">{t('settings.tools.emptyTitle')}</p>
                          <p className="text-xs font-semibold text-[var(--ink-soft)]">
                            {t('settings.tools.emptyDesc')}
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
                                  tool.enabled
                                    ? 'bg-[var(--bg-surface)]'
                                    : 'bg-[var(--bg-muted)] opacity-80'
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
                                        {tool.enabled ? t('common.enabled') : t('common.disabled')}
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
                                      {tool.enabled ? t('common.disable') : t('common.enable')}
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
                                      title={t('settings.tools.deleteTitle')}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      {isConfirming && <span>{t('common.confirmDelete')}</span>}
                                    </button>
                                  </div>
                                </div>

                                {tool.allowedPaths && tool.allowedPaths.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 text-[10.5px] font-bold">
                                    <span className="text-[var(--ink-muted)]">
                                      {t('settings.tools.declaredPaths')}
                                    </span>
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
                                    <span>{t('settings.tools.viewSource')}</span>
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
                    </>
                  )}

                  {/* Section 2: MCP External Tool Servers (only when runtime supports MCP) */}
                  {runtimeCapabilities.canUseMcp && (
                    <div className="border-t-2 border-dashed border-[var(--ink-muted)] pt-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-base font-black tracking-tight flex items-center gap-1.5">
                          <Plug className="w-4 h-4" />
                          {t('settings.mcp.title', { count: mcpServers.length })}
                        </h3>
                        <p className="text-xs font-bold text-[var(--ink-soft)] mt-0.5">
                          {t('settings.mcp.desc')}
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
                          <span>{t('common.refresh')}</span>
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
                          <span>
                            {mcpFormOpen
                              ? t('settings.mcp.hideForm')
                              : t('settings.mcp.addServer')}
                          </span>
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
                            <label className="block text-[11px] font-black mb-1">
                              {t('settings.mcp.serverName')}
                            </label>
                            <input
                              type="text"
                              value={mcpName}
                              onChange={(e) => setMcpName(e.target.value)}
                              placeholder={t('settings.mcp.serverNamePlaceholder')}
                              className="ink-input w-full px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-black mb-1">
                              {t('settings.mcp.transport')}
                            </label>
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
                                {t('settings.mcp.stdioLabel')}
                              </button>
                            </div>
                          </div>
                        </div>

                        {mcpTransport === 'http' ? (
                          <div className="space-y-2">
                            <div>
                              <label className="block text-[11px] font-black mb-1">
                                {t('settings.mcp.httpUrlLabel')}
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
                                {t('settings.mcp.headersLabel')}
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
                                <label className="block text-[11px] font-black mb-1">
                                  {t('settings.mcp.commandLabel')}
                                </label>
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
                                  {t('settings.mcp.argsLabel')}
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
                              {t('settings.mcp.stdioSecurityNote')}
                            </p>
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setMcpFormOpen(false)}
                            className="ink-btn px-3 py-1 text-xs"
                          >
                            {t('common.cancel')}
                          </button>
                          <button
                            type="submit"
                            disabled={mcpSubmitting || !mcpName.trim()}
                            className="ink-btn fill-mint px-3.5 py-1 text-xs"
                          >
                            {mcpSubmitting ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>{t('settings.mcp.adding')}</span>
                              </>
                            ) : (
                              <span>{t('settings.mcp.saveConnect')}</span>
                            )}
                          </button>
                        </div>
                      </form>
                    )}

                    {mcpServers.length === 0 ? (
                      <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-4 text-center space-y-1">
                        <p className="text-xs font-black">{t('settings.mcp.emptyTitle')}</p>
                        <p className="text-[11px] font-semibold text-[var(--ink-soft)]">
                          {t('settings.mcp.emptyDesc')}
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
                                        ? t('common.disabled')
                                        : status?.connected
                                          ? t('settings.mcp.connectedCount', { count: toolCount })
                                          : t('settings.mcp.disconnected')}
                                    </span>
                                  </div>
                                  <p className="text-[11px] font-mono text-[var(--ink-soft)] truncate">
                                    {server.transport === 'http'
                                      ? server.url
                                      : `${server.command ?? ''} ${(server.args ?? []).join(' ')}`.trim()}
                                  </p>
                                  {server.hasHeaders && (
                                    <p className="text-[10.5px] font-bold text-[var(--ink-muted)]">
                                      {t('settings.mcp.configuredHeaders', {
                                        keys:
                                          server.headerKeys && server.headerKeys.length > 0
                                            ? server.headerKeys.join(', ')
                                            : t('settings.mcp.savedSecurely'),
                                      })}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => void handleRefreshMcpServer(server.id)}
                                    disabled={!server.enabled || isRefreshing}
                                    title={t('settings.mcp.refreshToolsTitle')}
                                    className="ink-btn fill-sky px-2 py-1 text-[11px]"
                                  >
                                    <RefreshCw
                                      className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`}
                                    />
                                    <span>{t('settings.mcp.refreshToolsBtn')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleMcpServer(server)}
                                    className={`ink-btn px-2 py-1 text-[11px] ${
                                      server.enabled ? 'bg-[var(--bg-surface)]' : 'fill-mint'
                                    }`}
                                  >
                                    {server.enabled ? t('common.disable') : t('common.enable')}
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
                                    title={t('settings.mcp.deleteTitle')}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    {isConfirming && <span>{t('common.confirmDelete')}</span>}
                                  </button>
                                </div>
                              </div>

                              {status?.lastError && (
                                <div className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 text-[11px] font-bold">
                                  {t('settings.mcp.connectionNote', { msg: status.lastError })}
                                </div>
                              )}

                              {status?.tools && status.tools.length > 0 && (
                                <details className="pt-0.5">
                                  <summary className="cursor-pointer text-[11px] font-black text-[var(--ink-soft)] hover:text-[var(--ink)]">
                                    {t('settings.mcp.mountedTools', { count: status.tools.length })}
                                  </summary>
                                  <div className="mt-1.5 space-y-1 max-h-40 overflow-y-auto ink-scroll">
                                    {status.tools.map((toolItem) => (
                                      <div
                                        key={toolItem.name}
                                        className="rounded-lg border border-[var(--ink)]/40 bg-[var(--bg-muted)] px-2 py-1 text-[11px]"
                                      >
                                        <code className="font-mono font-black">{toolItem.name}</code>
                                        {toolItem.description && (
                                          <p className="text-[10.5px] font-semibold text-[var(--ink-soft)] mt-0.5">
                                            {toolItem.description}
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
                  )}

                  {/* Section 3: Long-Term Learner Memory (memory.md) */}
                  <div
                    data-testid="learner-memory-section"
                    data-no-ai-context="true"
                    className="border-t-2 border-dashed border-[var(--ink-muted)] pt-3.5"
                  >
                    <div className="rounded-xl border-2 border-[var(--ink)] fill-paper p-3 space-y-2.5 min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-sm font-black tracking-tight flex items-center gap-1.5">
                            <Brain className="w-4 h-4 shrink-0" />
                            <span>{t('settings.memory.title')}</span>
                          </h3>
                          <p className="text-[11px] font-bold text-[var(--ink-soft)] mt-0.5 leading-relaxed">
                            {t('settings.memory.desc')}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10.5px] font-black">
                            {t('settings.memory.charCount', {
                              count: memoryContent.length.toLocaleString(),
                              max: MAX_LEARNER_MEMORY_CHARS.toLocaleString(),
                            })}
                          </span>
                          {memoryUpdatedAt && (
                            <span className="rounded-md border border-[var(--ink)] fill-cream px-1.5 py-0.5 text-[10.5px] font-extrabold">
                              {t('settings.memory.updatedAt', {
                                time: new Date(memoryUpdatedAt).toLocaleString(
                                  locale === 'en' ? 'en-US' : 'zh-CN',
                                  {
                                    month: '2-digit',
                                    day: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: false,
                                  },
                                ),
                              })}
                            </span>
                          )}
                        </div>
                      </div>

                      <textarea
                        data-testid="learner-memory-textarea"
                        value={memoryContent}
                        onChange={(e) => {
                          setMemoryContent(e.target.value.slice(0, MAX_LEARNER_MEMORY_CHARS));
                          if (memoryNotice) setMemoryNotice(null);
                          if (memoryError) setMemoryError(null);
                        }}
                        disabled={memoryLoading || memorySaving}
                        maxLength={MAX_LEARNER_MEMORY_CHARS}
                        rows={5}
                        placeholder={t('settings.memory.placeholder')}
                        className="ink-input w-full min-w-0 p-2.5 text-xs font-mono leading-relaxed resize-y ink-scroll"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                          {memoryError ? (
                            <p className="text-[11px] font-black text-[var(--em-red)] break-words">
                              {memoryError}
                            </p>
                          ) : memoryNotice ? (
                            <p className="text-[11px] font-black text-[var(--em-green)] break-words">
                              {memoryNotice}
                            </p>
                          ) : memoryLoading ? (
                            <p className="text-[11px] font-bold text-[var(--ink-muted)] inline-flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>{t('settings.memory.loading')}</span>
                            </p>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            data-testid="learner-memory-clear"
                            disabled={memoryLoading || memorySaving || memoryContent.length === 0}
                            onClick={() => void handleClearMemory()}
                            className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('settings.memory.clearBtn')}</span>
                          </button>
                          <button
                            type="button"
                            data-testid="learner-memory-save"
                            disabled={memoryLoading || memorySaving}
                            onClick={() => void handleSaveMemory()}
                            className="ink-btn fill-mint px-3 py-1 text-xs"
                          >
                            {memorySaving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>{t('settings.memory.saveBtn')}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Section 4: Safe Runtime Diagnostics Card */}
                  <div className="border-t-2 border-dashed border-[var(--ink-muted)] pt-3.5">
                    <div className="rounded-xl border-2 border-[var(--ink)] fill-paper p-3 space-y-2">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-black tracking-tight flex items-center gap-1.5">
                            <Activity className="w-4 h-4" />
                            {t('settings.diag.title')}
                          </h3>
                          <p className="text-[11px] font-bold text-[var(--ink-soft)] mt-0.5">
                            {t('settings.diag.desc')}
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
                            <span>{t('settings.diag.copyBtn')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleAskAIDiagnose}
                            className="ink-btn fill-cream px-2.5 py-1 text-xs"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>{t('settings.diag.askAiBtn')}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-[var(--ink-soft)]">
                        <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5">
                          {t('settings.diag.version', { version: resolvedAppVersion })}
                        </span>
                        {diagBundle && (
                          <>
                            <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5">
                              {t('settings.diag.errorCount', {
                                count: diagBundle.recentErrors.length,
                              })}
                            </span>
                            <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5">
                              {t('settings.diag.bootLines', {
                                count: diagBundle.bootLogTail.length,
                              })}
                            </span>
                          </>
                        )}
                      </div>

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

            {/* Compact Version & Runtime Mode Footer */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t-2 border-[var(--ink)] bg-[var(--bg-muted)] px-3 sm:px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:py-2 text-[11px] font-extrabold text-[var(--ink-soft)]">
              <span>{t('settings.footerVersion', { version: resolvedAppVersion })}</span>
              <span className="rounded-md border border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-black text-[var(--ink)]">
                {desktopApp
                  ? t('settings.runtime.electronBadge')
                  : isStandalone
                    ? t('settings.modeLabelStandalone')
                    : t('settings.modeLabelServer')}
              </span>
            </div>
      </motion.div>
    </motion.div>
  );
}

export default SettingsModal;
