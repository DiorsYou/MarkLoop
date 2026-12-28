import type { RuntimeCapabilities, RuntimeMode } from '@learning-os/shared';
import { isCapacitorNativeApp, isDesktopApp } from '../lib/desktop';
import { LocalWorkspaceDriver, STANDALONE_CAPABILITIES } from './localDriver';
import { SERVER_CAPABILITIES, ServerWorkspaceDriver } from './serverDriver';
import type { WorkspaceDriver } from './types';

export const RUNTIME_MODE_STORAGE_KEY = 'markloop-runtime-mode';

const serverDriver = new ServerWorkspaceDriver();
const localDriver = new LocalWorkspaceDriver();

type RuntimeModeListener = (mode: RuntimeMode, capabilities: RuntimeCapabilities) => void;
const listeners = new Set<RuntimeModeListener>();

function readPersistedRuntimeMode(): RuntimeMode | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(RUNTIME_MODE_STORAGE_KEY);
    if (raw === 'standalone' || raw === 'server') {
      return raw;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function persistRuntimeMode(mode: RuntimeMode): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Resolves the initial runtime mode:
 * - Electron desktop always boots into `'server'` mode unless explicitly overridden.
 * - Capacitor native APK boots DIRECTLY into `'standalone'` mode (unless user explicitly switched to `'server'`).
 * - Web browsers boot into `'standalone'` when persisted in `localStorage`, else `'server'` (same-origin live server).
 */
export function detectInitialRuntimeMode(): RuntimeMode {
  if (isDesktopApp()) {
    return 'server';
  }
  const persisted = readPersistedRuntimeMode();
  if (isCapacitorNativeApp()) {
    return persisted === 'server' ? 'server' : 'standalone';
  }
  if (persisted === 'standalone') {
    return 'standalone';
  }
  return 'server';
}

let activeMode: RuntimeMode = detectInitialRuntimeMode();

export function getRuntimeMode(): RuntimeMode {
  return activeMode;
}

export function getRuntimeCapabilities(mode: RuntimeMode = activeMode): RuntimeCapabilities {
  return mode === 'standalone' ? STANDALONE_CAPABILITIES : SERVER_CAPABILITIES;
}

export function setRuntimeMode(mode: RuntimeMode): RuntimeMode {
  const next: RuntimeMode = mode === 'standalone' ? 'standalone' : 'server';
  activeMode = next;
  persistRuntimeMode(next);
  const caps = getRuntimeCapabilities(next);
  for (const listener of listeners) {
    try {
      listener(next, caps);
    } catch {
      // Ignore subscriber errors
    }
  }
  return next;
}

export function getActiveDriver(): WorkspaceDriver {
  return activeMode === 'standalone' ? localDriver : serverDriver;
}

export function getServerDriver(): ServerWorkspaceDriver {
  return serverDriver;
}

export function getLocalDriver(): LocalWorkspaceDriver {
  return localDriver;
}

export function onRuntimeModeChanged(listener: RuntimeModeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
