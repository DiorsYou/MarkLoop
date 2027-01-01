import type {
  AccentToken,
  AppLocale,
  CloudflareTunnelMode,
  DesktopBridge,
  DesktopCaptureSource,
  DesktopCloseBehavior,
  DesktopContextActionPayload,
  DesktopPetEvent,
  DesktopPetPayload,
  DesktopTunnelState,
  DesktopTunnelStatus,
} from '@learning-os/shared';
import { getStoredLocale, tOs } from './i18nCore';

interface DocumentPictureInPictureApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
}

declare global {
  interface Window {
    learningOSDesktop?: DesktopBridge;
    documentPictureInPicture?: DocumentPictureInPictureApi;
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  }
}

const ACCENT_BG_MAP: Record<AccentToken, string> = {
  paper: '#FAF6EC',
  cream: '#FDF0C4',
  mint: '#D4F3E4',
  sky: '#D4ECFD',
  lilac: '#E8DDFD',
  coral: '#FCDFD8',
};

const openPopupWindows = new Map<string, Window>();

function renderMangaStickyIntoWindow(
  targetWin: Window,
  sticky: { id: string; title: string; text: string; accent: AccentToken },
  badgeLabel: string,
  locale: AppLocale,
): void {
  const doc = targetWin.document;
  const bg = ACCENT_BG_MAP[sticky.accent] ?? ACCENT_BG_MAP.cream;
  const titleText = sticky.title?.trim() || tOs(locale, 'sticky.windowFallbackTitle');
  const bodyText = sticky.text?.trim() || tOs(locale, 'sticky.emptyBody');

  doc.title = tOs(locale, 'sticky.windowTitle', { title: titleText });

  // Clear existing body/head safely
  if (doc.head) {
    doc.head.textContent = '';
  }
  if (doc.body) {
    doc.body.textContent = '';
  }

  const metaCharset = doc.createElement('meta');
  metaCharset.setAttribute('charset', 'UTF-8');
  doc.head.appendChild(metaCharset);

  const style = doc.createElement('style');
  style.textContent = `
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background-color: ${bg};
      background-image: radial-gradient(rgba(30, 29, 27, 0.13) 1.2px, transparent 1.2px);
      background-size: 16px 16px;
      color: #1E1D1B;
      font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
    }
    .frame {
      height: 100%;
      width: 100%;
      border: 3px solid #1E1D1B;
      display: flex;
      flex-direction: column;
      padding: 10px 12px 12px;
      gap: 8px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 6px;
      border-bottom: 2px dashed rgba(30, 29, 27, 0.35);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: #FFFDF8;
      border: 2px solid #1E1D1B;
      border-radius: 7px;
      padding: 2px 7px;
      font-size: 11px;
      font-weight: 900;
      box-shadow: 2px 2px 0 #1E1D1B;
    }
    .close-btn {
      background: #FFFDF8;
      color: #1E1D1B;
      border: 2px solid #1E1D1B;
      border-radius: 7px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 900;
      cursor: pointer;
      box-shadow: 2px 2px 0 #1E1D1B;
    }
    .close-btn:hover {
      background: #FCDFD8;
    }
    .title {
      margin: 0;
      font-size: 15px;
      font-weight: 900;
      line-height: 1.3;
      letter-spacing: -0.02em;
      word-break: break-word;
    }
    .body {
      flex: 1;
      overflow-y: auto;
      margin: 0;
      font-size: 13px;
      font-weight: 700;
      line-height: 1.62;
      white-space: pre-wrap;
      word-break: break-word;
      padding-right: 4px;
    }
  `;
  doc.head.appendChild(style);

  const frame = doc.createElement('div');
  frame.className = 'frame';

  const topbar = doc.createElement('div');
  topbar.className = 'topbar';

  const badge = doc.createElement('span');
  badge.className = 'badge';
  badge.textContent = badgeLabel;

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'close-btn';
  closeBtn.textContent = tOs(locale, 'common.close');
  closeBtn.addEventListener('click', () => {
    targetWin.close();
  });

  topbar.appendChild(badge);
  topbar.appendChild(closeBtn);

  const heading = doc.createElement('h1');
  heading.className = 'title';
  heading.textContent = titleText;

  const body = doc.createElement('div');
  body.className = 'body';
  body.textContent = bodyText;

  frame.appendChild(topbar);
  frame.appendChild(heading);
  frame.appendChild(body);
  doc.body.appendChild(frame);
}

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.learningOSDesktop;
  if (!bridge || !bridge.isDesktop) return null;
  return bridge;
}

export function isDesktopApp(): boolean {
  return getDesktopBridge() !== null;
}

export function isCapacitorNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function') {
    try {
      if (window.Capacitor.isNativePlatform()) return true;
    } catch {
      // Ignore malformed Capacitor bridge
    }
  }
  return window.location?.protocol === 'capacitor:';
}

export function getDesktopPlatform(): string | null {
  return getDesktopBridge()?.platform ?? null;
}

export function getFloatStickyLabel(locale?: AppLocale): string {
  const activeLocale = locale ?? getStoredLocale();
  if (isDesktopApp()) return tOs(activeLocale, 'sticky.floatLabelDesktop');
  if (typeof window !== 'undefined' && 'documentPictureInPicture' in window) {
    return tOs(activeLocale, 'sticky.floatLabelDesktop');
  }
  return tOs(activeLocale, 'sticky.floatLabelPopup');
}

export async function pickDesktopFiles(): Promise<string[]> {
  const bridge = getDesktopBridge();
  if (!bridge) return [];
  try {
    const picked = await bridge.pickFiles();
    return Array.isArray(picked)
      ? picked.filter((p): p is string => typeof p === 'string' && p.length > 0)
      : [];
  } catch {
    return [];
  }
}

export async function pickDesktopFolder(): Promise<string | null> {
  const bridge = getDesktopBridge();
  if (!bridge) return null;
  try {
    const picked = await bridge.pickFolder();
    return typeof picked === 'string' && picked.length > 0 ? picked : null;
  } catch {
    return null;
  }
}

export async function revealDesktopPath(localPath: string): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge || !localPath) return;
  try {
    await bridge.revealInExplorer(localPath);
  } catch {
    // Ignore shell reveal errors cleanly
  }
}

export async function listDesktopCaptureSources(): Promise<DesktopCaptureSource[]> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.listCaptureSources !== 'function') return [];
  try {
    const sources = await bridge.listCaptureSources();
    return Array.isArray(sources) ? sources : [];
  } catch {
    return [];
  }
}

export async function selectDesktopCaptureSource(sourceId: string | null): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.selectCaptureSource !== 'function') return;
  try {
    await bridge.selectCaptureSource(sourceId);
  } catch {
    // Ignore selection errors cleanly
  }
}

export async function floatDesktopSticky(sticky: {
  id: string;
  title: string;
  text: string;
  accent: AccentToken;
  locale?: AppLocale;
  mascot?: {
    name: string;
    imageSrc: string;
    quote?: string;
  };
}): Promise<boolean> {
  const activeLocale = sticky.locale ?? getStoredLocale();

  // 1. Native Electron always-on-top mini window
  const bridge = getDesktopBridge();
  if (bridge && typeof bridge.floatSticky === 'function') {
    try {
      const res = await bridge.floatSticky({ ...sticky, locale: activeLocale });
      return res && typeof res === 'object' ? Boolean(res.ok) : true;
    } catch {
      return false;
    }
  }

  if (typeof window === 'undefined') return false;

  // 2. Chrome / Edge 116+ Document Picture-in-Picture (true OS-level always-on-top floating window!)
  if (window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function') {
    try {
      const pipWin = await window.documentPictureInPicture.requestWindow({
        width: 320,
        height: 250,
      });
      renderMangaStickyIntoWindow(
        pipWin,
        sticky,
        tOs(activeLocale, 'sticky.floatBadgePip'),
        activeLocale,
      );
      return true;
    } catch {
      // Fall through to popup window fallback
    }
  }

  // 3. Clean fallback popup window for browsers without Document PiP
  try {
    const existing = openPopupWindows.get(sticky.id);
    if (existing && !existing.closed) {
      renderMangaStickyIntoWindow(
        existing,
        sticky,
        tOs(activeLocale, 'sticky.floatBadgePopup'),
        activeLocale,
      );
      existing.focus();
      return true;
    }
    const safeName = `sticky_${sticky.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const popup = window.open('', safeName, 'width=320,height=250,resizable=yes');
    if (!popup) return false;
    openPopupWindows.set(sticky.id, popup);
    popup.addEventListener(
      'pagehide',
      () => {
        if (openPopupWindows.get(sticky.id) === popup) {
          openPopupWindows.delete(sticky.id);
        }
      },
      { once: true },
    );
    renderMangaStickyIntoWindow(
      popup,
      sticky,
      tOs(activeLocale, 'sticky.floatBadgePopup'),
      activeLocale,
    );
    popup.focus();
    return true;
  } catch {
    return false;
  }
}

function normalizeCloseBehavior(value: unknown): DesktopCloseBehavior | null {
  if (value === 'ask' || value === 'tray' || value === 'quit') {
    return value;
  }
  return null;
}

export async function getDesktopCloseBehavior(): Promise<DesktopCloseBehavior | null> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.getCloseBehavior !== 'function') return null;
  try {
    return normalizeCloseBehavior(await bridge.getCloseBehavior());
  } catch {
    return null;
  }
}

export async function setDesktopCloseBehavior(
  behavior: DesktopCloseBehavior,
): Promise<DesktopCloseBehavior> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.setCloseBehavior !== 'function') return behavior;
  try {
    const saved = await bridge.setCloseBehavior(behavior);
    return normalizeCloseBehavior(saved) ?? behavior;
  } catch {
    return behavior;
  }
}

export function onDesktopCloseRequested(handler: () => void): () => void {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.onCloseRequested !== 'function') {
    return () => {};
  }
  try {
    const unsubscribe = bridge.onCloseRequested(handler);
    return typeof unsubscribe === 'function' ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}

export async function respondDesktopCloseRequest(decision: {
  action: 'tray' | 'quit' | 'cancel';
  remember?: boolean;
}): Promise<void> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.respondCloseRequest !== 'function') return;
  try {
    await bridge.respondCloseRequest(decision);
  } catch {
    // Ignore bridge disconnect errors during quit
  }
}

export function onDesktopCloseBehaviorChanged(
  handler: (behavior: DesktopCloseBehavior) => void,
): () => void {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.onCloseBehaviorChanged !== 'function') {
    return () => {};
  }
  try {
    const unsubscribe = bridge.onCloseBehaviorChanged((raw) => {
      const normalized = normalizeCloseBehavior(raw);
      if (normalized) handler(normalized);
    });
    return typeof unsubscribe === 'function' ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}

export function onDesktopContextAction(
  handler: (payload: DesktopContextActionPayload) => void,
): () => void {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.onContextAction !== 'function') {
    return () => {};
  }
  try {
    const unsubscribe = bridge.onContextAction((raw) => {
      if (
        raw &&
        (raw.action === 'ask-ai' || raw.action === 'pin-sticky') &&
        typeof raw.text === 'string'
      ) {
        handler(raw);
      }
    });
    return typeof unsubscribe === 'function' ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}

export async function openDesktopPet(
  pet: DesktopPetPayload,
): Promise<{ ok: boolean; open: boolean }> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.openDesktopPet !== 'function') {
    return { ok: false, open: false };
  }
  try {
    const res = await bridge.openDesktopPet(pet);
    return res && typeof res === 'object'
      ? { ok: Boolean(res.ok), open: Boolean(res.open) }
      : { ok: true, open: true };
  } catch {
    return { ok: false, open: false };
  }
}

export async function updateDesktopPet(
  pet: DesktopPetPayload,
): Promise<{ ok: boolean; open: boolean }> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.updateDesktopPet !== 'function') {
    return { ok: false, open: false };
  }
  try {
    const res = await bridge.updateDesktopPet(pet);
    return res && typeof res === 'object'
      ? { ok: Boolean(res.ok), open: Boolean(res.open) }
      : { ok: true, open: true };
  } catch {
    return { ok: false, open: false };
  }
}

export async function closeDesktopPet(): Promise<{ ok: boolean; open: boolean }> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.closeDesktopPet !== 'function') {
    return { ok: false, open: false };
  }
  try {
    const res = await bridge.closeDesktopPet();
    return res && typeof res === 'object'
      ? { ok: Boolean(res.ok), open: Boolean(res.open) }
      : { ok: true, open: false };
  } catch {
    return { ok: false, open: false };
  }
}

export async function isDesktopPetOpen(): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.isDesktopPetOpen !== 'function') {
    return false;
  }
  try {
    return Boolean(await bridge.isDesktopPetOpen());
  } catch {
    return false;
  }
}

const VALID_PET_EVENT_TYPES = new Set<DesktopPetEvent['type']>([
  'closed',
  'focus_main',
  'switch_mascot',
  'open_stamps',
  'open_settings',
  'poked',
]);

export function subscribeDesktopPetEvent(
  handler: (event: DesktopPetEvent) => void,
): () => void {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.onDesktopPetEvent !== 'function') {
    return () => {};
  }
  try {
    const unsubscribe = bridge.onDesktopPetEvent((raw) => {
      if (raw && typeof raw === 'object' && VALID_PET_EVENT_TYPES.has(raw.type)) {
        handler(raw);
      }
    });
    return typeof unsubscribe === 'function' ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}

const HEX_BG_RE = /^#[0-9a-fA-F]{6}$/;

export async function setWindowBackgroundColor(hex: string): Promise<void> {
  if (typeof hex !== 'string' || !HEX_BG_RE.test(hex.trim())) return;
  const bridge = getDesktopBridge() as
    | (DesktopBridge & {
        setWindowBackgroundColor?: (color: string) => Promise<unknown> | void;
      })
    | null;
  if (!bridge || typeof bridge.setWindowBackgroundColor !== 'function') return;
  try {
    await bridge.setWindowBackgroundColor(hex.trim());
  } catch {
    // Ignore IPC errors on older desktop shells or during teardown
  }
}

export interface DesktopAppViewCaptureResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}

export async function captureCurrentView(): Promise<DesktopAppViewCaptureResult> {
  const bridge = getDesktopBridge() as
    | (DesktopBridge & {
        captureCurrentView?: () => Promise<DesktopAppViewCaptureResult>;
      })
    | null;
  if (!bridge || typeof bridge.captureCurrentView !== 'function') {
    return { ok: false, error: 'Desktop window capture bridge unavailable' };
  }
  try {
    const res = await bridge.captureCurrentView();
    if (res && typeof res === 'object' && res.ok && typeof res.dataUrl === 'string') {
      return res;
    }
    return {
      ok: false,
      error: (res && typeof res.error === 'string' && res.error) || 'Failed to capture view',
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export const captureCurrentDesktopView = captureCurrentView;

const VALID_TUNNEL_STATES = new Set<DesktopTunnelState>([
  'stopped',
  'starting',
  'running',
  'error',
]);

function normalizeDesktopTunnelStatus(raw: unknown): DesktopTunnelStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const state =
    typeof obj.state === 'string' &&
    VALID_TUNNEL_STATES.has(obj.state as DesktopTunnelState)
      ? (obj.state as DesktopTunnelState)
      : 'stopped';
  const mode: CloudflareTunnelMode = obj.mode === 'quick' ? 'quick' : 'named';
  const publicUrl =
    typeof obj.publicUrl === 'string' && obj.publicUrl.trim().length > 0
      ? obj.publicUrl.trim()
      : null;
  const binaryPath =
    typeof obj.binaryPath === 'string' && obj.binaryPath.trim().length > 0
      ? obj.binaryPath.trim()
      : null;
  const pid =
    typeof obj.pid === 'number' && Number.isFinite(obj.pid) ? obj.pid : null;
  const startedAt =
    typeof obj.startedAt === 'string' && obj.startedAt.trim().length > 0
      ? obj.startedAt
      : null;
  const lastError =
    typeof obj.lastError === 'string' && obj.lastError.trim().length > 0
      ? obj.lastError
      : null;
  const recentLogs = Array.isArray(obj.recentLogs)
    ? obj.recentLogs.filter((line): line is string => typeof line === 'string')
    : [];
  return {
    state,
    mode,
    publicUrl,
    binaryFound: Boolean(obj.binaryFound),
    binaryPath,
    pid,
    startedAt,
    lastError,
    recentLogs,
  };
}

export interface StartDesktopTunnelOptions {
  mode?: CloudflareTunnelMode;
  binaryPath?: string;
  customDomain?: string;
  tunnelToken?: string;
}

export async function getDesktopTunnelStatus(): Promise<DesktopTunnelStatus | null> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.getTunnelStatus !== 'function') {
    return null;
  }
  try {
    return normalizeDesktopTunnelStatus(await bridge.getTunnelStatus());
  } catch {
    return null;
  }
}

export async function startDesktopTunnel(
  opts?: StartDesktopTunnelOptions,
): Promise<DesktopTunnelStatus | null> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.startTunnel !== 'function') {
    return null;
  }
  try {
    return normalizeDesktopTunnelStatus(await bridge.startTunnel(opts));
  } catch {
    return null;
  }
}

export async function stopDesktopTunnel(): Promise<DesktopTunnelStatus | null> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.stopTunnel !== 'function') {
    return null;
  }
  try {
    return normalizeDesktopTunnelStatus(await bridge.stopTunnel());
  } catch {
    return null;
  }
}

export async function pickDesktopTunnelBinary(): Promise<string | null> {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.pickTunnelBinary !== 'function') {
    return null;
  }
  try {
    const picked = await bridge.pickTunnelBinary();
    return typeof picked === 'string' && picked.trim().length > 0
      ? picked.trim()
      : null;
  } catch {
    return null;
  }
}

export function subscribeDesktopTunnelStatus(
  handler: (status: DesktopTunnelStatus) => void,
): () => void {
  const bridge = getDesktopBridge();
  if (!bridge || typeof bridge.onTunnelStatusChanged !== 'function') {
    return () => {};
  }
  try {
    const unsubscribe = bridge.onTunnelStatusChanged((raw) => {
      const normalized = normalizeDesktopTunnelStatus(raw);
      if (normalized) {
        handler(normalized);
      }
    });
    return typeof unsubscribe === 'function' ? unsubscribe : () => {};
  } catch {
    return () => {};
  }
}
