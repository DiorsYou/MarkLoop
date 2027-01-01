import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  AccentToken,
  AppLocale,
  CodeSandboxRunRequest,
  CodeSandboxRunResult,
  CustomToolRunResult,
  KnowledgeCard,
  KnowledgePluginWithCards,
  SandboxLanguage,
} from '@learning-os/shared';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  Wand2,
} from 'lucide-react';
import * as api from '../../lib/api';
import { useOSStore } from '../../store/useOSStore';
import { CardRevisionPopover } from './CardRevisionPopover';
import { InkAnnotationOverlay } from './InkAnnotationOverlay';
import { tWorkbench, useWorkbenchI18n } from './workbenchI18n';

interface InteractiveHtmlSandboxProps {
  plugin?: KnowledgePluginWithCards;
  card: KnowledgeCard;
  onOpenAgentMobile?: () => void;
}

interface WidgetRuntimeError {
  message: string;
  lineno?: number;
  colno?: number;
}

let lastConsumedFullscreenSeq = 0;

const WIDGET_KV_PREFIX = 'learningos:widget-kv:';
const WIDGET_ACTION_WINDOW_MS = 1000;
const WIDGET_ACTION_MAX_PER_WINDOW = 5;
const WIDGET_RPC_WINDOW_MS = 10_000;
const WIDGET_RPC_MAX_PER_WINDOW = 4;
const VALID_SANDBOX_LANGUAGES: ReadonlySet<SandboxLanguage> = new Set([
  'python',
  'javascript',
  'typescript',
  'cpp',
  'c',
]);
const VALID_ACCENT_TOKENS: ReadonlySet<AccentToken> = new Set([
  'cream',
  'mint',
  'sky',
  'lilac',
  'coral',
  'paper',
]);

export function consumeWidgetActionSlot(
  timestamps: number[],
  now = Date.now(),
  windowMs = WIDGET_ACTION_WINDOW_MS,
  maxPerWindow = WIDGET_ACTION_MAX_PER_WINDOW
): boolean {
  const cutoff = now - windowMs;
  let keepFrom = 0;
  while (keepFrom < timestamps.length && timestamps[keepFrom] <= cutoff) {
    keepFrom += 1;
  }
  if (keepFrom > 0) {
    timestamps.splice(0, keepFrom);
  }
  if (timestamps.length >= maxPerWindow) {
    return false;
  }
  timestamps.push(now);
  return true;
}

function readHostWidgetStorage(cardId: string): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${WIDGET_KV_PREFIX}${cardId}`);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') {
        clean[k] = v;
      } else if (v !== undefined && v !== null) {
        clean[k] = String(v);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function writeHostWidgetStorage(cardId: string, data: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${WIDGET_KV_PREFIX}${cardId}`, JSON.stringify(data));
  } catch {
    // Ignore host storage quota / private mode errors
  }
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function extractProblemLabelsFromHtml(rawHtml: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!rawHtml) return map;
  // Matches structured problem lists like { idx: 1, ..., num: 1, title: '两数之和' }
  const re =
    /\{\s*idx\s*:\s*(\d+)[^}]*?num\s*:\s*(\d+)[^}]*?title\s*:\s*['"]([^'"]{1,48})['"]/g;
  let match: RegExpExecArray | null = re.exec(rawHtml);
  while (match !== null) {
    const [, idx, num, title] = match;
    map[idx] = `LC#${num} ${title}`;
    match = re.exec(rawHtml);
  }
  return map;
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

function tailText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `…${trimmed.slice(Math.max(0, trimmed.length - (maxLen - 1)))}`;
}

function buildLastRunTelemetry(res: CodeSandboxRunResult): Record<string, unknown> {
  const rawStderr = res.stderr || res.error || '';
  const summary: Record<string, unknown> = {
    language: res.language,
    ok: res.ok,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    ...(res.stdout.trim() ? { stdoutTail: tailText(res.stdout, 140) } : {}),
    ...(rawStderr.trim() ? { stderrTail: tailText(rawStderr, 140) } : {}),
    at: new Date().toISOString(),
  };
  if (JSON.stringify(summary).length > 400) {
    if (typeof summary.stdoutTail === 'string') {
      summary.stdoutTail = tailText(res.stdout, 75);
    }
    if (typeof summary.stderrTail === 'string') {
      summary.stderrTail = tailText(rawStderr, 75);
    }
  }
  return summary;
}

async function copyTextToHostClipboard(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to hidden textarea execCommand fallback
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function summarizeWidgetStorage(
  kv: Record<string, string>,
  problemLabels: Record<string, string>,
  locale: AppLocale = 'zh-CN'
): { telemetry: Record<string, unknown>; badgeHint: string | null } {
  const keys = Object.keys(kv);
  const keyCount = keys.length;

  let pass1Count = 0;
  let pass2Count = 0;
  let pass3Count = 0;
  let masteredCount = 0;
  let genericCheckedCount = 0;
  let notesCount = 0;
  const checkedItems: string[] = [];
  const noteSnippets: string[] = [];
  let hasMultiPassSchema = false;
  let hasChecklistSchema = false;

  const inspectProgressMap = (mapObj: Record<string, unknown>) => {
    for (const [id, entry] of Object.entries(mapObj)) {
      const label = problemLabels[id] ? `${id}:${problemLabels[id]}` : id;
      if (typeof entry === 'boolean') {
        hasChecklistSchema = true;
        if (entry) {
          genericCheckedCount += 1;
          checkedItems.push(label);
        }
        continue;
      }
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue;
      }
      const rec = entry as Record<string, unknown>;
      const hasPassFields =
        typeof rec.p1 === 'boolean' ||
        typeof rec.p2 === 'boolean' ||
        typeof rec.p3 === 'boolean';
      if (hasPassFields) {
        hasMultiPassSchema = true;
        const p1 = Boolean(rec.p1);
        const p2 = Boolean(rec.p2);
        const p3 = Boolean(rec.p3);
        if (p1) pass1Count += 1;
        if (p2) pass2Count += 1;
        if (p3) pass3Count += 1;
        if (p1 && p2 && p3) masteredCount += 1;
        if (p1 || p2 || p3) {
          const passes = [p1 ? 'p1' : '', p2 ? 'p2' : '', p3 ? 'p3' : '']
            .filter(Boolean)
            .join('/');
          checkedItems.push(`${label}(${passes})`);
        }
        if (typeof rec.note === 'string' && rec.note.trim()) {
          notesCount += 1;
          if (noteSnippets.length < 3) {
            noteSnippets.push(`${label}: ${truncateText(rec.note.trim(), 36)}`);
          }
        }
        continue;
      }

      const checkedFlag = rec.done ?? rec.checked ?? rec.completed;
      if (typeof checkedFlag === 'boolean') {
        hasChecklistSchema = true;
        if (checkedFlag) {
          genericCheckedCount += 1;
          checkedItems.push(label);
        }
        if (typeof rec.note === 'string' && rec.note.trim()) {
          notesCount += 1;
          if (noteSnippets.length < 3) {
            noteSnippets.push(`${label}: ${truncateText(rec.note.trim(), 36)}`);
          }
        }
      }
    }
  };

  for (const val of Object.values(kv)) {
    try {
      const parsed: unknown = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const obj = parsed as Record<string, unknown>;
        const nestedProgress = obj.progress ?? obj.checked ?? obj.completed ?? obj.items;
        if (
          nestedProgress &&
          typeof nestedProgress === 'object' &&
          !Array.isArray(nestedProgress)
        ) {
          inspectProgressMap(nestedProgress as Record<string, unknown>);
        } else {
          inspectProgressMap(obj);
        }
      }
    } catch {
      // Plain string storage entry (e.g. theme preference)
    }
  }

  if (hasMultiPassSchema) {
    const compactPayload: Record<string, unknown> = {
      p1: pass1Count,
      p2: pass2Count,
      p3: pass3Count,
      mastered: masteredCount,
      notes: notesCount,
      checked: checkedItems.slice(0, 10),
    };
    if (noteSnippets.length > 0) {
      compactPayload.recentNotes = noteSnippets;
    }
    const storageSummary = truncateText(JSON.stringify(compactPayload), 500);
    const hintParts: string[] = [];
    if (pass1Count > 0 || masteredCount > 0 || notesCount > 0) {
      hintParts.push(tWorkbench(locale, 'sandbox.pass1Count', { count: pass1Count }));
      if (masteredCount > 0) {
        hintParts.push(tWorkbench(locale, 'sandbox.masteredCount', { count: masteredCount }));
      }
      if (notesCount > 0) {
        hintParts.push(tWorkbench(locale, 'sandbox.notesCount', { count: notesCount }));
      }
    }
    const badgeHint = hintParts.length > 0 ? hintParts.join(' · ') : null;
    return {
      telemetry: {
        savedEntries: keyCount,
        checkedCount: checkedItems.length,
        pass1Count,
        masteredCount,
        notesCount,
        storageSummary,
      },
      badgeHint,
    };
  }

  if (hasChecklistSchema) {
    const compactPayload: Record<string, unknown> = {
      checkedCount: genericCheckedCount,
      notesCount,
      checked: checkedItems.slice(0, 12),
    };
    if (noteSnippets.length > 0) {
      compactPayload.recentNotes = noteSnippets;
    }
    const storageSummary = truncateText(JSON.stringify(compactPayload), 500);
    return {
      telemetry: {
        savedEntries: keyCount,
        checkedCount: genericCheckedCount,
        notesCount,
        storageSummary,
      },
      badgeHint:
        genericCheckedCount > 0
          ? tWorkbench(locale, 'sandbox.checkedCount', { count: genericCheckedCount })
          : null,
    };
  }

  const rawCompact = truncateText(JSON.stringify(kv), 500);
  return {
    telemetry: {
      savedEntries: keyCount,
      storageKeys: keys.slice(0, 6),
      storageSummary: rawCompact,
    },
    badgeHint: null,
  };
}

export function buildSandboxedHtml(
  rawHtml: string,
  cardId: string,
  initialStorage: Record<string, string>
): string {
  const safeCardId = safeInlineJson(cardId);
  const safeInitialStorage = safeInlineJson(initialStorage);

  const bridgeScript = `<script>
(function () {
  var CARD_ID = ${safeCardId};
  var store = Object.create(null);
  var initial = ${safeInitialStorage};
  if (initial && typeof initial === 'object') {
    var initKeys = Object.keys(initial);
    for (var i = 0; i < initKeys.length; i++) {
      var k = initKeys[i];
      store[k] = String(initial[k]);
    }
  }

  function snapshotStore() {
    var out = {};
    var keys = Object.keys(store);
    for (var j = 0; j < keys.length; j++) {
      out[keys[j]] = store[keys[j]];
    }
    return out;
  }

  function syncToHost() {
    try {
      window.parent.postMessage(
        {
          type: 'LEARNING_WIDGET_STORAGE_SYNC',
          cardId: CARD_ID,
          data: snapshotStore()
        },
        '*'
      );
    } catch (err) {
      // Ignore messaging failures
    }
  }

  function createMemoryStorage(shouldSync) {
    var data = shouldSync ? store : Object.create(null);
    var api = {
      getItem: function (key) {
        var k = String(key);
        return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null;
      },
      setItem: function (key, value) {
        var k = String(key);
        data[k] = String(value);
        if (shouldSync) syncToHost();
      },
      removeItem: function (key) {
        var k = String(key);
        if (Object.prototype.hasOwnProperty.call(data, k)) {
          delete data[k];
          if (shouldSync) syncToHost();
        }
      },
      clear: function () {
        var ks = Object.keys(data);
        for (var m = 0; m < ks.length; m++) {
          delete data[ks[m]];
        }
        if (shouldSync) syncToHost();
      },
      key: function (index) {
        var ks = Object.keys(data);
        return index >= 0 && index < ks.length ? ks[index] : null;
      }
    };

    Object.defineProperty(api, 'length', {
      enumerable: false,
      configurable: true,
      get: function () {
        return Object.keys(data).length;
      }
    });

    if (typeof Proxy === 'function') {
      return new Proxy(api, {
        get: function (target, prop) {
          if (prop in target) {
            var val = target[prop];
            return typeof val === 'function' ? val.bind(target) : val;
          }
          if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(data, prop)) {
            return data[prop];
          }
          return undefined;
        },
        set: function (target, prop, value) {
          if (typeof prop === 'string' && !(prop in target)) {
            data[prop] = String(value);
            if (shouldSync) syncToHost();
            return true;
          }
          target[prop] = value;
          return true;
        },
        deleteProperty: function (target, prop) {
          if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(data, prop)) {
            delete data[prop];
            if (shouldSync) syncToHost();
          }
          return true;
        },
        ownKeys: function () {
          return Object.keys(data);
        },
        getOwnPropertyDescriptor: function (target, prop) {
          if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(data, prop)) {
            return { enumerable: true, configurable: true, value: data[prop], writable: true };
          }
          return Object.getOwnPropertyDescriptor(target, prop);
        },
        has: function (target, prop) {
          return (prop in target) || (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(data, prop));
        }
      });
    }
    return api;
  }

  var localShim = createMemoryStorage(true);
  var sessionShim = createMemoryStorage(false);

  try {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      enumerable: true,
      get: function () {
        return localShim;
      }
    });
  } catch (err) {
    // Fallback if non-configurable
  }

  try {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      enumerable: true,
      get: function () {
        return sessionShim;
      }
    });
  } catch (err) {
    // Fallback if non-configurable
  }

  function postCopyToHost(text) {
    try {
      window.parent.postMessage(
        {
          type: 'LEARNING_WIDGET_COPY_TEXT',
          cardId: CARD_ID,
          text: String(text === undefined || text === null ? '' : text)
        },
        '*'
      );
    } catch (err) {
      // Ignore cross-frame messaging errors in isolated contexts
    }
  }

  function postWidgetAction(action, payload) {
    try {
      window.parent.postMessage(
        {
          type: 'LEARNING_WIDGET_ACTION',
          cardId: CARD_ID,
          action: action,
          payload: payload
        },
        '*'
      );
    } catch (err) {
      // Ignore cross-frame messaging errors in isolated contexts
    }
  }

  var commandListeners = [];
  var rpcSeq = 0;
  var pendingRpcs = Object.create(null);
  var RPC_CLIENT_TIMEOUT_MS = 15000;

  function invokeHostRpc(method, payload) {
    return new Promise(function (resolve) {
      rpcSeq += 1;
      var reqId = CARD_ID + ':rpc:' + rpcSeq + ':' + Date.now();
      var timer = setTimeout(function () {
        if (!Object.prototype.hasOwnProperty.call(pendingRpcs, reqId)) return;
        delete pendingRpcs[reqId];
        resolve({
          ok: false,
          exitCode: null,
          timedOut: true,
          durationMs: RPC_CLIENT_TIMEOUT_MS,
          stdout: '',
          stderr: '',
          error: 'LearningBridge.' + method + ' timed out waiting for host response (15s)'
        });
      }, RPC_CLIENT_TIMEOUT_MS);

      pendingRpcs[reqId] = function (result) {
        clearTimeout(timer);
        resolve(result);
      };

      try {
        window.parent.postMessage(
          {
            type: 'LEARNING_WIDGET_RPC_REQUEST',
            cardId: CARD_ID,
            reqId: reqId,
            method: method,
            payload: payload
          },
          '*'
        );
      } catch (err) {
        clearTimeout(timer);
        delete pendingRpcs[reqId];
        resolve({
          ok: false,
          exitCode: null,
          timedOut: false,
          durationMs: 0,
          stdout: '',
          stderr: '',
          error: err && err.message ? err.message : String(err)
        });
      }
    });
  }

  window.addEventListener('message', function (ev) {
    try {
      var data = ev && ev.data;
      if (!data || typeof data !== 'object') return;
      if (data.cardId !== CARD_ID) return;

      if (data.type === 'LEARNING_WIDGET_RPC_RESPONSE') {
        var rid = typeof data.reqId === 'string' ? data.reqId : '';
        if (rid && Object.prototype.hasOwnProperty.call(pendingRpcs, rid)) {
          var resolver = pendingRpcs[rid];
          delete pendingRpcs[rid];
          resolver(data.result);
        }
        return;
      }

      if (data.type !== 'LEARNING_WIDGET_COMMAND') return;
      var cmd = typeof data.command === 'string' ? data.command : '';
      if (!cmd) return;
      var cmdArgs =
        data.args && typeof data.args === 'object' && !Array.isArray(data.args)
          ? data.args
          : {};
      var snapshot = commandListeners.slice();
      for (var c = 0; c < snapshot.length; c++) {
        try {
          snapshot[c](cmd, cmdArgs);
        } catch (cbErr) {
          postRuntimeError(
            cbErr && cbErr.message ? cbErr.message : String(cbErr),
            0,
            0
          );
        }
      }
    } catch (err) {
      // Ignore command dispatch errors
    }
  });

  window.LearningBridge = {
    reportState: function (payload) {
      try {
        window.parent.postMessage(
          { type: 'LEARNING_WIDGET_STATE', cardId: CARD_ID, payload: payload },
          '*'
        );
      } catch (err) {
        // Ignore cross-frame messaging errors in isolated contexts
      }
    },
    askAI: function (prompt, opts) {
      try {
        window.parent.postMessage(
          {
            type: 'LEARNING_WIDGET_ASK_AI',
            cardId: CARD_ID,
            prompt: String(prompt === undefined || prompt === null ? '' : prompt),
            autoSend: Boolean(opts && opts.autoSend)
          },
          '*'
        );
      } catch (err) {
        // Ignore cross-frame messaging errors in isolated contexts
      }
    },
    copyText: function (text) {
      postCopyToHost(text);
    },
    openCard: function (targetCardId) {
      postWidgetAction('openCard', {
        targetCardId: String(
          targetCardId === undefined || targetCardId === null ? '' : targetCardId
        )
      });
    },
    pinSticky: function (title, text, accent) {
      postWidgetAction('pinSticky', {
        title: title === undefined || title === null ? '' : String(title),
        text: text === undefined || text === null ? '' : String(text),
        accent: typeof accent === 'string' ? accent : undefined
      });
    },
    addPlan: function (text, minutes) {
      postWidgetAction('addPlan', {
        text: text === undefined || text === null ? '' : String(text),
        minutes: typeof minutes === 'number' ? minutes : undefined
      });
    },
    recordReview: function (rating) {
      postWidgetAction('recordReview', {
        rating: Number(rating)
      });
    },
    onCommand: function (fn) {
      if (typeof fn !== 'function') {
        return function () {};
      }
      commandListeners.push(fn);
      return function () {
        var idx = commandListeners.indexOf(fn);
        if (idx >= 0) {
          commandListeners.splice(idx, 1);
        }
      };
    },
    runCode: function (req) {
      var safeReq = req && typeof req === 'object' ? req : {};
      return invokeHostRpc('runCode', {
        language: typeof safeReq.language === 'string' ? safeReq.language : 'python',
        files: safeReq.files && typeof safeReq.files === 'object' ? safeReq.files : {},
        entry: typeof safeReq.entry === 'string' ? safeReq.entry : undefined,
        stdin: typeof safeReq.stdin === 'string' ? safeReq.stdin : undefined,
        timeoutMs: typeof safeReq.timeoutMs === 'number' ? safeReq.timeoutMs : undefined
      });
    },
    callTool: function (nameOrId, args) {
      return invokeHostRpc('callTool', {
        nameOrId: String(nameOrId === undefined || nameOrId === null ? '' : nameOrId),
        args: args && typeof args === 'object' && !Array.isArray(args) ? args : {}
      });
    }
  };

  try {
    var bridgeWriteText = function (text) {
      postCopyToHost(text);
      return Promise.resolve();
    };
    var existingClipboard =
      typeof navigator === 'object' && navigator ? navigator.clipboard : null;
    var shimmed = false;
    if (existingClipboard) {
      try {
        Object.defineProperty(existingClipboard, 'writeText', {
          configurable: true,
          writable: true,
          value: bridgeWriteText
        });
        shimmed = existingClipboard.writeText === bridgeWriteText;
      } catch (innerErr) {
        shimmed = false;
      }
    }
    if (!shimmed && typeof navigator === 'object' && navigator) {
      var clipboardProxy = {
        writeText: bridgeWriteText
      };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        enumerable: true,
        get: function () {
          return clipboardProxy;
        }
      });
    }
  } catch (err) {
    // Ignore non-configurable navigator.clipboard environments
  }

  function postRuntimeError(rawMessage, lineno, colno) {
    try {
      var msgText = String(
        rawMessage === undefined || rawMessage === null
          ? 'Unknown script error'
          : rawMessage
      );
      if (msgText.length > 300) {
        msgText = msgText.slice(0, 300);
      }
      var errPayload = {
        type: 'LEARNING_WIDGET_RUNTIME_ERROR',
        cardId: CARD_ID,
        message: msgText
      };
      if (typeof lineno === 'number' && isFinite(lineno) && lineno > 0) {
        errPayload.lineno = lineno;
      }
      if (typeof colno === 'number' && isFinite(colno) && colno > 0) {
        errPayload.colno = colno;
      }
      window.parent.postMessage(errPayload, '*');
    } catch (err) {
      // Ignore cross-frame messaging errors in isolated contexts
    }
  }

  window.addEventListener('error', function (ev) {
    try {
      var errObj = ev && ev.error;
      var msg =
        (ev && ev.message) ||
        (errObj && errObj.message) ||
        'Script runtime error';
      postRuntimeError(msg, ev && ev.lineno, ev && ev.colno);
    } catch (err) {
      // Ignore error listener failure
    }
  });

  window.addEventListener('unhandledrejection', function (ev) {
    try {
      var reason = ev && ev.reason;
      var msg =
        reason && typeof reason === 'object' && reason.message
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection';
      postRuntimeError('UnhandledRejection: ' + msg, 0, 0);
    } catch (err) {
      // Ignore rejection listener failure
    }
  });

  var downX = 0;
  var downY = 0;
  var dragged = false;
  var hadSelectionOnDown = false;

  document.addEventListener(
    'mousedown',
    function (ev) {
      if (ev.button !== 0) {
        hadSelectionOnDown = false;
        return;
      }
      downX = ev.clientX || 0;
      downY = ev.clientY || 0;
      dragged = false;
      hadSelectionOnDown = Boolean(
        window.getSelection && String(window.getSelection() || '').trim().length > 0
      );
    },
    true
  );

  document.addEventListener(
    'mousemove',
    function (ev) {
      if (dragged) return;
      if (!ev.buttons) return;
      var dx = (ev.clientX || 0) - downX;
      var dy = (ev.clientY || 0) - downY;
      if (Math.abs(dx) >= 4 || Math.abs(dy) >= 4) {
        dragged = true;
      }
    },
    true
  );

  document.addEventListener(
    'click',
    function (ev) {
      try {
        var wasDragged = dragged;
        var wasSelectionClear = hadSelectionOnDown;
        dragged = false;
        hadSelectionOnDown = false;

        var target = ev.target;
        var interactive =
          target && typeof target.closest === 'function'
            ? target.closest('button, a, input, select, textarea, label, [role="button"]')
            : null;
        var selText = '';
        if (window.getSelection) {
          selText = String(window.getSelection() || '').trim();
        }
        if (!interactive && ((wasDragged && selText.length > 0) || wasSelectionClear)) {
          ev.stopPropagation();
          ev.stopImmediatePropagation();
          return;
        }

        var anchor =
          target && typeof target.closest === 'function'
            ? target.closest('a[href]')
            : null;
        if (!anchor) return;
        var rawHref = anchor.getAttribute('href') || '';
        var resolvedHref = String(anchor.href || rawHref || '').trim();
        var lowerHref = resolvedHref.toLowerCase();
        if (lowerHref.indexOf('http://') !== 0 && lowerHref.indexOf('https://') !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        window.parent.postMessage(
          { type: 'learning-os:open-external', cardId: CARD_ID, url: resolvedHref },
          '*'
        );
      } catch (err) {
        // Ignore click interception errors
      }
    },
    true
  );
})();
</script>`;

  const hasViewportMeta = /<meta\s+[^>]*name\s*=\s*["']viewport["']/i.test(rawHtml);
  const viewportMetaTag = hasViewportMeta
    ? ''
    : '<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n';

  const mobileGuardStyle = `<style data-markloop-mobile-guard>
  :where(html, body) { max-width: 100%; overflow-x: clip; }
  :where(img, svg, canvas, video) { max-width: 100%; height: auto; }
  @media (max-width: 640px) {
    html, body { box-sizing: border-box; max-width: 100% !important; overflow-x: hidden !important; }
    body { padding-left: min(12px, 3vw) !important; padding-right: min(12px, 3vw) !important; }
    body * { min-width: 0; }
    table { display: block !important; max-width: 100% !important; overflow-x: auto !important; -webkit-overflow-scrolling: touch; }
    th, td { overflow-wrap: anywhere; word-break: break-word; }
    :not(pre) > code { overflow-wrap: anywhere; word-break: break-word; max-width: 100%; }
    pre, textarea { max-width: 100% !important; overflow-x: auto !important; }
  }
</style>`;

  if (/<head(?:\s[^>]*)?>/i.test(rawHtml)) {
    let html = rawHtml.replace(
      /<head(?:\s[^>]*)?>/i,
      (match) => `${match}\n${viewportMetaTag}${bridgeScript}`
    );
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, (match) => `${mobileGuardStyle}\n${match}`);
    } else if (/<body(?:\s[^>]*)?>/i.test(html)) {
      html = html.replace(/<body(?:\s[^>]*)?>/i, (match) => `${mobileGuardStyle}\n${match}`);
    } else {
      html = `${html}\n${mobileGuardStyle}`;
    }
    return html;
  }
  if (/<html(?:\s[^>]*)?>/i.test(rawHtml)) {
    return rawHtml.replace(
      /<html(?:\s[^>]*)?>/i,
      (match) => `${match}\n<head>\n${viewportMetaTag}${bridgeScript}\n${mobileGuardStyle}\n</head>`
    );
  }
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  ${bridgeScript}
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 14px;
      background: #FAF6EC;
      color: #1E1D1B;
      font-family: "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei UI", "Noto Sans SC", system-ui, sans-serif;
      font-size: 14px;
      line-height: 1.5;
    }
  </style>
  ${mobileGuardStyle}
</head>
<body>
${rawHtml}
</body>
</html>`;
}

function formatTelemetryValue(value: unknown, locale: AppLocale): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') {
    return tWorkbench(locale, value ? 'sandbox.boolYes' : 'sandbox.boolNo');
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  if (typeof value === 'string') {
    return value.length > 18 ? `${value.slice(0, 18)}…` : value;
  }
  try {
    const text = JSON.stringify(value);
    return text.length > 20 ? `${text.slice(0, 20)}…` : text;
  } catch {
    return String(value);
  }
}

const HIDDEN_TELEMETRY_KEYS = new Set([
  'storageSummary',
  'storageKeys',
  'savedEntries',
  'checkedCount',
  'pass1Count',
  'masteredCount',
  'notesCount',
  'lastRun',
]);

export function InteractiveHtmlSandbox({
  plugin,
  card,
  onOpenAgentMobile,
}: InteractiveHtmlSandboxProps) {
  const { locale, t } = useWorkbenchI18n();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const storagePulseTimerRef = useRef<number | null>(null);
  const actionTimestampsRef = useRef<number[]>([]);
  const rpcTimestampsRef = useRef<number[]>([]);
  const rpcInFlightRef = useRef<boolean>(false);
  const rpcGenerationRef = useRef<number>(0);
  const lastForwardedCommandRef = useRef<string | null>(null);

  const [iframeKey, setIframeKey] = useState(0);
  const [justSynced, setJustSynced] = useState(false);
  const [storageSavedCount, setStorageSavedCount] = useState<number>(() => {
    return Object.keys(readHostWidgetStorage(card.id)).length;
  });
  const [storageBadgeHint, setStorageBadgeHint] = useState<string | null>(null);
  const [storageJustSaved, setStorageJustSaved] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [inkDrawMode, setInkDrawMode] = useState(false);
  const [telemetryExpanded, setTelemetryExpanded] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<WidgetRuntimeError[]>([]);
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const onOpenAgentMobileRef = useRef(onOpenAgentMobile);
  onOpenAgentMobileRef.current = onOpenAgentMobile;

  const telemetry = useOSStore((s) => s.widgetTelemetry[card.id]);
  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const uiFullscreenCard = useOSStore((s) => s.uiFullscreenCard);
  const widgetCommandSignal = useOSStore((s) => s.widgetCommandSignal);
  const setPendingAgentDraft = useOSStore((s) => s.setPendingAgentDraft);

  const pluginId = plugin?.id ?? card.pluginId;
  const pluginRef = useRef(plugin);
  pluginRef.current = plugin;

  // Forward AI / host widget commands down into the sandboxed iframe
  useEffect(() => {
    if (!widgetCommandSignal) return;
    if (widgetCommandSignal.cardId !== card.id) return;
    const dedupeKey = `${widgetCommandSignal.issuedAt}|${widgetCommandSignal.command}`;
    if (lastForwardedCommandRef.current === dedupeKey) return;
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    lastForwardedCommandRef.current = dedupeKey;
    try {
      targetWindow.postMessage(
        {
          type: 'LEARNING_WIDGET_COMMAND',
          cardId: card.id,
          command: widgetCommandSignal.command,
          args: widgetCommandSignal.args ?? {},
        },
        '*'
      );
    } catch {
      // Ignore cross-frame postMessage errors
    }
  }, [widgetCommandSignal, card.id]);

  // React to AI control_workspace_ui fullscreen signal
  useEffect(() => {
    if (!uiFullscreenCard) return;
    if (uiFullscreenCard.seq <= lastConsumedFullscreenSeq) return;
    lastConsumedFullscreenSeq = uiFullscreenCard.seq;
    setExpanded(uiFullscreenCard.open);
  }, [uiFullscreenCard]);

  const problemLabels = useMemo(
    () => extractProblemLabelsFromHtml(card.content || ''),
    [card.content]
  );

  // Sync saved count & initial progress telemetry whenever switching cards
  useEffect(() => {
    setInkDrawMode(false);
    setTelemetryExpanded(false);
    const saved = readHostWidgetStorage(card.id);
    const count = Object.keys(saved).length;
    setStorageSavedCount(count);
    setStorageJustSaved(false);
    if (count > 0) {
      const { telemetry: summaryTelemetry, badgeHint } = summarizeWidgetStorage(
        saved,
        problemLabels,
        locale
      );
      setStorageBadgeHint(badgeHint);
      useOSStore.getState().setWidgetTelemetry(card.id, summaryTelemetry);
    } else {
      setStorageBadgeHint(null);
    }
  }, [card.id, problemLabels, locale]);

  // Clear runtime errors & invalidate any in-flight RPCs whenever switching cards, editing content, or reloading iframe
  useEffect(() => {
    rpcGenerationRef.current += 1;
    rpcInFlightRef.current = false;
    rpcTimestampsRef.current = [];
    setRuntimeErrors([]);
    const existing = useOSStore.getState().widgetTelemetry[card.id];
    if (existing && '_runtimeErrors' in existing) {
      const next = { ...existing };
      delete next._runtimeErrors;
      useOSStore.getState().setWidgetTelemetry(card.id, next);
    }
    return () => {
      rpcGenerationRef.current += 1;
      rpcInFlightRef.current = false;
    };
  }, [card.id, card.content, iframeKey]);

  // Allow Escape key to exit Focus/Expand mode (after inkDrawMode exits first)
  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !inkDrawMode) {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded, inkDrawMode]);

  // Hydrate initial localStorage snapshot ONLY on card change or explicit reload (iframeKey),
  // never on every live save so the iframe never reloads mid-interaction.
  const wrappedHtml = useMemo(() => {
    const initialKv = readHostWidgetStorage(card.id);
    return buildSandboxedHtml(card.content || '', card.id, initialKv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.content, card.id, iframeKey]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object') {
        return;
      }
      const msg = data as {
        type?: unknown;
        cardId?: unknown;
        reqId?: unknown;
        method?: unknown;
        action?: unknown;
        payload?: unknown;
        data?: unknown;
        url?: unknown;
        prompt?: unknown;
        autoSend?: unknown;
        text?: unknown;
        message?: unknown;
        lineno?: unknown;
        colno?: unknown;
      };
      if (msg.cardId !== card.id) {
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_RPC_REQUEST') {
        const reqId = typeof msg.reqId === 'string' ? msg.reqId : '';
        const method = typeof msg.method === 'string' ? msg.method : '';
        const targetWindow = iframeRef.current?.contentWindow;
        if (!reqId || !targetWindow) return;

        const postRpcReply = (
          gen: number,
          result: CodeSandboxRunResult | CustomToolRunResult,
        ) => {
          if (
            rpcGenerationRef.current !== gen ||
            iframeRef.current?.contentWindow !== targetWindow
          ) {
            return;
          }
          try {
            targetWindow.postMessage(
              {
                type: 'LEARNING_WIDGET_RPC_RESPONSE',
                cardId: card.id,
                reqId,
                result,
              },
              '*',
            );
          } catch {
            // Ignore cross-frame messaging errors during teardown
          }
        };

        const rpcPayload =
          msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload)
            ? (msg.payload as Record<string, unknown>)
            : {};

        const makeErrorReply = (
          error: string,
        ): CodeSandboxRunResult | CustomToolRunResult => {
          if (method === 'runCode') {
            const langRaw =
              typeof rpcPayload.language === 'string'
                ? (rpcPayload.language.trim().toLowerCase() as SandboxLanguage)
                : 'python';
            return {
              ok: false,
              language: VALID_SANDBOX_LANGUAGES.has(langRaw) ? langRaw : 'python',
              runtime: 'host',
              exitCode: null,
              timedOut: false,
              durationMs: 0,
              stdout: '',
              stderr: '',
              error,
            };
          }
          return {
            ok: false,
            exitCode: null,
            timedOut: false,
            durationMs: 0,
            stdout: '',
            stderr: '',
            error,
          };
        };

        const myGen = rpcGenerationRef.current;

        if (method !== 'runCode' && method !== 'callTool') {
          postRpcReply(myGen, makeErrorReply(`Unsupported LearningBridge RPC method: ${method}`));
          return;
        }

        if (rpcInFlightRef.current) {
          postRpcReply(
            myGen,
            makeErrorReply('Another execution is already in progress for this card.'),
          );
          return;
        }

        if (
          !consumeWidgetActionSlot(
            rpcTimestampsRef.current,
            Date.now(),
            WIDGET_RPC_WINDOW_MS,
            WIDGET_RPC_MAX_PER_WINDOW,
          )
        ) {
          postRpcReply(
            myGen,
            makeErrorReply('Execution rate limit reached (max 4 runs per 10 seconds).'),
          );
          return;
        }

        if (method === 'runCode') {
          const langRaw =
            typeof rpcPayload.language === 'string'
              ? (rpcPayload.language.trim().toLowerCase() as SandboxLanguage)
              : ('python' as SandboxLanguage);
          if (!VALID_SANDBOX_LANGUAGES.has(langRaw)) {
            postRpcReply(
              myGen,
              makeErrorReply(`Unsupported sandbox language: ${String(rpcPayload.language ?? '')}`),
            );
            return;
          }
          const rawFiles =
            rpcPayload.files &&
            typeof rpcPayload.files === 'object' &&
            !Array.isArray(rpcPayload.files)
              ? (rpcPayload.files as Record<string, unknown>)
              : {};
          const files: Record<string, string> = {};
          for (const [k, v] of Object.entries(rawFiles)) {
            if (typeof v === 'string') {
              files[k] = v;
            }
          }
          const runReq: CodeSandboxRunRequest = {
            language: langRaw,
            files,
            ...(typeof rpcPayload.entry === 'string' && rpcPayload.entry.trim()
              ? { entry: rpcPayload.entry.trim() }
              : {}),
            ...(typeof rpcPayload.stdin === 'string'
              ? { stdin: rpcPayload.stdin }
              : {}),
            ...(typeof rpcPayload.timeoutMs === 'number' &&
            Number.isFinite(rpcPayload.timeoutMs)
              ? { timeoutMs: rpcPayload.timeoutMs }
              : {}),
          };

          rpcInFlightRef.current = true;
          void api
            .runCodeSandbox(runReq)
            .then((res) => {
              if (
                rpcGenerationRef.current !== myGen ||
                iframeRef.current?.contentWindow !== targetWindow
              ) {
                return;
              }
              const existingTelemetry =
                useOSStore.getState().widgetTelemetry[card.id] ?? {};
              useOSStore.getState().setWidgetTelemetry(card.id, {
                ...existingTelemetry,
                lastRun: buildLastRunTelemetry(res),
              });
              postRpcReply(myGen, res);
            })
            .catch((err) => {
              postRpcReply(
                myGen,
                makeErrorReply(err instanceof Error ? err.message : String(err)),
              );
            })
            .finally(() => {
              if (rpcGenerationRef.current === myGen) {
                rpcInFlightRef.current = false;
              }
            });
          return;
        }

        // method === 'callTool'
        const nameOrId =
          typeof rpcPayload.nameOrId === 'string' ? rpcPayload.nameOrId.trim() : '';
        if (!nameOrId) {
          postRpcReply(myGen, makeErrorReply('Missing custom tool name or id.'));
          return;
        }
        const toolArgs =
          rpcPayload.args &&
          typeof rpcPayload.args === 'object' &&
          !Array.isArray(rpcPayload.args)
            ? (rpcPayload.args as Record<string, unknown>)
            : {};

        rpcInFlightRef.current = true;
        void api
          .runCustomTool(nameOrId, toolArgs)
          .then((res) => {
            postRpcReply(myGen, res);
          })
          .catch((err) => {
            postRpcReply(
              myGen,
              makeErrorReply(err instanceof Error ? err.message : String(err)),
            );
          })
          .finally(() => {
            if (rpcGenerationRef.current === myGen) {
              rpcInFlightRef.current = false;
            }
          });
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_ACTION') {
        if (!consumeWidgetActionSlot(actionTimestampsRef.current)) {
          return;
        }
        const action = typeof msg.action === 'string' ? msg.action : '';
        const actionPayload =
          msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload)
            ? (msg.payload as Record<string, unknown>)
            : {};
        const storeState = useOSStore.getState();
        const activePluginObj =
          storeState.plugins.find((p) => p.id === pluginId) ?? pluginRef.current;

        if (action === 'openCard') {
          const targetCardId =
            typeof actionPayload.targetCardId === 'string'
              ? actionPayload.targetCardId.trim()
              : '';
          if (
            targetCardId &&
            activePluginObj?.cards.some((c) => c.id === targetCardId)
          ) {
            if (expandedRef.current) {
              setExpanded(false);
            }
            void storeState.selectCard(targetCardId);
          }
          return;
        }

        if (action === 'pinSticky') {
          const title =
            typeof actionPayload.title === 'string'
              ? actionPayload.title.trim().slice(0, 80)
              : '';
          const text =
            typeof actionPayload.text === 'string'
              ? actionPayload.text.trim().slice(0, 1000)
              : '';
          if (!title || !text) return;
          const rawAccent =
            typeof actionPayload.accent === 'string'
              ? (actionPayload.accent.trim() as AccentToken)
              : 'cream';
          const accent: AccentToken = VALID_ACCENT_TOKENS.has(rawAccent)
            ? rawAccent
            : 'cream';
          void storeState.addSticky(title, text, accent, pluginId, card.id);
          return;
        }

        if (action === 'addPlan') {
          const text =
            typeof actionPayload.text === 'string'
              ? actionPayload.text.trim().slice(0, 200)
              : '';
          if (!text) return;
          const rawMin = Number(actionPayload.minutes);
          const minutes =
            Number.isFinite(rawMin) && rawMin > 0
              ? Math.round(Math.min(180, Math.max(5, rawMin)))
              : 15;
          void storeState.addPlan(text, pluginId, card.id, minutes);
          return;
        }

        if (action === 'recordReview') {
          const rawRating = actionPayload.rating;
          if (
            typeof rawRating === 'number' &&
            Number.isInteger(rawRating) &&
            (rawRating === 1 || rawRating === 2 || rawRating === 3 || rawRating === 4)
          ) {
            void storeState.reviewCard(pluginId, card.id, rawRating);
          }
          return;
        }
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_RUNTIME_ERROR') {
        const rawMessage =
          typeof msg.message === 'string' ? msg.message.trim().slice(0, 300) : '';
        if (!rawMessage) return;
        const lineno =
          typeof msg.lineno === 'number' &&
          Number.isFinite(msg.lineno) &&
          msg.lineno > 0
            ? Math.floor(msg.lineno)
            : undefined;
        const colno =
          typeof msg.colno === 'number' &&
          Number.isFinite(msg.colno) &&
          msg.colno > 0
            ? Math.floor(msg.colno)
            : undefined;

        setRuntimeErrors((prev) => {
          const dup = prev.some(
            (item) =>
              item.message === rawMessage &&
              item.lineno === lineno &&
              item.colno === colno
          );
          if (dup) return prev;
          const next = [...prev, { message: rawMessage, lineno, colno }].slice(-5);
          const existingTelemetry =
            useOSStore.getState().widgetTelemetry[card.id] ?? {};
          useOSStore.getState().setWidgetTelemetry(card.id, {
            ...existingTelemetry,
            _runtimeErrors: next,
          });
          return next;
        });
        return;
      }

      if (msg.type === 'learning-os:open-external') {
        if (typeof msg.url === 'string') {
          const safeUrl = msg.url.trim();
          if (/^https?:\/\//i.test(safeUrl)) {
            window.open(safeUrl, '_blank', 'noopener,noreferrer');
          }
        }
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_ASK_AI') {
        if (!consumeWidgetActionSlot(actionTimestampsRef.current)) {
          return;
        }
        if (typeof msg.prompt === 'string') {
          const prompt = msg.prompt.trim().slice(0, 2000);
          if (prompt) {
            const storeState = useOSStore.getState();
            const activeScopeId =
              storeState.activePluginId &&
              storeState.chatScopeModeByPlugin[storeState.activePluginId] === 'plugin'
                ? `plugin-${storeState.activePluginId}`
                : card.id;
            if (expandedRef.current) {
              setExpanded(false);
            }
            if (
              msg.autoSend === true &&
              storeState.streamingCardId !== card.id &&
              storeState.streamingCardId !== activeScopeId
            ) {
              void storeState.sendAgentMessage({
                message: prompt,
                mode: 'explain',
                chatScopeId: activeScopeId,
              });
            } else {
              storeState.setPendingAgentDraft(prompt);
            }
            onOpenAgentMobileRef.current?.();
          }
        }
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_COPY_TEXT') {
        if (typeof msg.text === 'string' && msg.text.length > 0) {
          void copyTextToHostClipboard(msg.text.slice(0, 20_000));
        }
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_STATE') {
        const rawPayload = msg.payload;
        const normalizedPayload: Record<string, unknown> =
          rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
            ? (rawPayload as Record<string, unknown>)
            : { value: rawPayload };

        const existingTelemetry = useOSStore.getState().widgetTelemetry[card.id];
        const existingRuntimeErrors = existingTelemetry?._runtimeErrors;
        const existingLastRun = existingTelemetry?.lastRun;
        useOSStore.getState().setWidgetTelemetry(card.id, {
          ...(existingRuntimeErrors ? { _runtimeErrors: existingRuntimeErrors } : {}),
          ...(existingLastRun ? { lastRun: existingLastRun } : {}),
          ...normalizedPayload,
        });
        setJustSynced(true);
        if (pulseTimerRef.current !== null) {
          window.clearTimeout(pulseTimerRef.current);
        }
        pulseTimerRef.current = window.setTimeout(() => {
          setJustSynced(false);
        }, 1400);
        return;
      }

      if (msg.type === 'LEARNING_WIDGET_STORAGE_SYNC') {
        const rawKv = msg.data;
        const normalizedKv: Record<string, string> = {};
        if (rawKv && typeof rawKv === 'object' && !Array.isArray(rawKv)) {
          for (const [k, v] of Object.entries(rawKv as Record<string, unknown>)) {
            if (typeof v === 'string') {
              normalizedKv[k] = v;
            } else if (v !== undefined && v !== null) {
              normalizedKv[k] = String(v);
            }
          }
        }
        writeHostWidgetStorage(card.id, normalizedKv);
        const keyCount = Object.keys(normalizedKv).length;
        setStorageSavedCount(keyCount);
        setStorageJustSaved(true);

        const { telemetry: summaryTelemetry, badgeHint } = summarizeWidgetStorage(
          normalizedKv,
          problemLabels,
          locale
        );
        setStorageBadgeHint(badgeHint);
        const existingTelemetry = useOSStore.getState().widgetTelemetry[card.id];
        const existingRuntimeErrors = existingTelemetry?._runtimeErrors;
        const existingLastRun = existingTelemetry?.lastRun;
        useOSStore.getState().setWidgetTelemetry(card.id, {
          ...(existingRuntimeErrors ? { _runtimeErrors: existingRuntimeErrors } : {}),
          ...(existingLastRun ? { lastRun: existingLastRun } : {}),
          ...summaryTelemetry,
        });

        if (storagePulseTimerRef.current !== null) {
          window.clearTimeout(storagePulseTimerRef.current);
        }
        storagePulseTimerRef.current = window.setTimeout(() => {
          setStorageJustSaved(false);
        }, 2000);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      if (storagePulseTimerRef.current !== null) {
        window.clearTimeout(storagePulseTimerRef.current);
      }
    };
  }, [card.id, pluginId, problemLabels, locale]);

  const customTelemetryEntries = useMemo(() => {
    if (!telemetry) return [];
    return Object.entries(telemetry)
      .filter(([key]) => !key.startsWith('_') && !HIDDEN_TELEMETRY_KEYS.has(key))
      .slice(0, 3);
  }, [telemetry]);

  const handleAskAboutState = () => {
    void sendAgentMessage({
      message: t('sandbox.askStatePrompt', { title: card.title }),
      mode: 'explain',
    });
  };

  const handleAskAiImprove = () => {
    if (expanded) {
      setExpanded(false);
    }
    setPendingAgentDraft(t('sandbox.improveDraft'));
    onOpenAgentMobile?.();
  };

  const handleFixRuntimeErrors = () => {
    if (runtimeErrors.length === 0) return;
    const errorLines = runtimeErrors
      .map((err, i) => {
        const loc = err.lineno
          ? ` (L${err.lineno}${err.colno ? `:${err.colno}` : ''})`
          : '';
        return `${i + 1}. ${err.message}${loc}`;
      })
      .join('\n');
    const prompt = t('sandbox.runtimeErrorPrompt', {
      title: card.title,
      errors: errorLines,
    });
    if (expanded) {
      setExpanded(false);
    }
    const storeState = useOSStore.getState();
    const activeScopeId =
      storeState.activePluginId &&
      storeState.chatScopeModeByPlugin[storeState.activePluginId] === 'plugin'
        ? `plugin-${storeState.activePluginId}`
        : card.id;
    if (
      storeState.streamingCardId !== card.id &&
      storeState.streamingCardId !== activeScopeId
    ) {
      void storeState.sendAgentMessage({
        message: prompt,
        mode: 'explain',
        chatScopeId: activeScopeId,
      });
    } else {
      storeState.setPendingAgentDraft(prompt);
    }
    onOpenAgentMobile?.();
  };

  const hasStorageState = storageJustSaved || storageSavedCount > 0;

  const compactTelemetryPreview = useMemo(() => {
    if (customTelemetryEntries.length === 0) return '';
    return customTelemetryEntries
      .map(([k, v]) => `${k}:${formatTelemetryValue(v, locale)}`)
      .join(' · ');
  }, [customTelemetryEntries, locale]);

  const sandboxContent = (
    <div
      className={
        expanded
          ? 'fixed inset-2.5 sm:inset-4 z-50 ink-box fill-paper p-2.5 flex flex-col gap-2 shadow-[6px_6px_0_var(--shadow-ink)]'
          : 'flex flex-col gap-2 flex-1 w-full min-w-0'
      }
    >
      {/* Compact Slim Sandbox Toolbar (Reclaims Vertical Height for Interactive Content) */}
      <div className="w-full min-w-0 max-w-full flex flex-col gap-1.5 px-2 py-1.5 rounded-xl border-2 border-current/85 fill-paper shrink-0">
        <div className="w-full min-w-0 max-w-full flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            {expanded && (
              <span className="text-[11px] font-black px-2 py-0.5 rounded-md border-[1.5px] border-current fill-cream truncate max-w-[220px]">
                {card.title}
              </span>
            )}

            {hasStorageState ? (
              <span
                className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full border-[1.5px] border-current text-[11px] font-black transition-transform ${
                  storageJustSaved ? 'fill-mint scale-105' : 'fill-mint'
                }`}
                title={t('sandbox.storageTooltip', { count: storageSavedCount })}
              >
                <Save className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {t('sandbox.storageSaved')}
                  {storageBadgeHint ? ` · ${storageBadgeHint}` : ''}
                </span>
              </span>
            ) : (
              <span
                className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full border-[1.5px] border-current text-[11px] font-black transition-transform ${
                  telemetry ? 'fill-mint' : 'fill-cream'
                } ${justSynced ? 'scale-105' : ''}`}
              >
                <Activity className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {telemetry ? t('sandbox.liveSynced') : t('sandbox.interactiveCard')}
                </span>
              </span>
            )}

            {customTelemetryEntries.length > 0 && (
              <button
                type="button"
                data-testid="sandbox-telemetry-toggle"
                onClick={() => setTelemetryExpanded((v) => !v)}
                title={`${t('sandbox.telemetryToggleTitle')}: ${compactTelemetryPreview}`}
                className="inline-flex items-center gap-1 max-w-[180px] px-2 py-0.5 rounded-full border border-current/55 fill-sky text-[10.5px] font-black cursor-pointer hover:brightness-95 transition-all"
              >
                <span className="truncate">{compactTelemetryPreview}</span>
                {telemetryExpanded ? (
                  <ChevronUp className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                )}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
            {runtimeErrors.length > 0 && (
              <button
                type="button"
                data-testid="sandbox-runtime-error-fix"
                onClick={handleFixRuntimeErrors}
                title={runtimeErrors.map((e) => e.message).join('\n')}
                className="ink-btn fill-coral px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 max-w-full cursor-pointer"
              >
                <AlertTriangle className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {t('sandbox.runtimeErrorFix', { count: runtimeErrors.length })}
                </span>
              </button>
            )}
            {telemetry && (
              <button
                type="button"
                onClick={handleAskAboutState}
                disabled={streamingCardId === card.id}
                className="ink-btn fill-sky px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                title={t('sandbox.askStateTitle')}
              >
                <Sparkles className="w-3 h-3" />
                {t('sandbox.askState')}
              </button>
            )}
            <button
              type="button"
              onClick={handleAskAiImprove}
              className="ink-btn fill-cream px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              title={t('sandbox.improveTitle')}
            >
              <Wand2 className="w-3 h-3" />
              {t('sandbox.improve')}
            </button>
            <CardRevisionPopover
              pluginId={pluginId}
              cardId={card.id}
              updatedAt={card.updatedAt}
              content={card.content}
              onRolledBack={() => setIframeKey((k) => k + 1)}
            />
            <button
              type="button"
              onClick={() => setInkDrawMode((v) => !v)}
              className={`ink-btn px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                inkDrawMode ? 'fill-coral' : 'fill-paper'
              }`}
              title={t('sandbox.inkToggleTitle')}
            >
              <Pencil className="w-3 h-3" />
              {inkDrawMode ? t('sandbox.inkActive') : t('sandbox.inkToggle')}
            </button>
            <button
              type="button"
              onClick={() => setIframeKey((k) => k + 1)}
              className="ink-btn fill-paper px-2 py-1 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
              title={t('sandbox.reloadTitle')}
            >
              <RefreshCw className="w-3 h-3" />
              {t('sandbox.reload')}
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className={`ink-btn px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                expanded ? 'fill-coral' : 'fill-lilac'
              }`}
              title={
                expanded
                  ? t('sandbox.exitFullscreenTitle')
                  : t('sandbox.enterFullscreenTitle')
              }
            >
              {expanded ? (
                <>
                  <Minimize2 className="w-3 h-3" />
                  {t('sandbox.exitFullscreen')}
                </>
              ) : (
                <>
                  <Maximize2 className="w-3 h-3" />
                  {t('sandbox.enterFullscreen')}
                </>
              )}
            </button>
          </div>
        </div>

        {telemetryExpanded && customTelemetryEntries.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-dashed border-current/25 min-w-0 max-w-full">
            {customTelemetryEntries.map(([key, val]) => (
              <span
                key={key}
                className="inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded-md border border-current/40 text-[11px] font-bold fill-sky"
              >
                <span className="opacity-70 shrink-0">{key}:</span>
                <span className="font-black truncate">
                  {formatTelemetryValue(val, locale)}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Sandboxed Interactive HTML Frame with On-Demand Vector Ink Overlay */}
      <InkAnnotationOverlay
        targetKey={`card:${card.id}`}
        awarenessCardId={card.id}
        anchorKind="card"
        drawMode={inkDrawMode}
        onDrawModeChange={setInkDrawMode}
        hideCollapsedTab={!inkDrawMode}
        captureTitle={card.title}
        captureExcerptText={card.summary}
        className={`flex-1 w-full min-w-0 flex flex-col rounded-xl border-2 border-current overflow-hidden bg-[#FAF6EC] ${
          expanded ? 'min-h-0 h-full' : 'min-h-[380px] sm:min-h-[420px]'
        }`}
      >
        <iframe
          key={iframeKey}
          ref={iframeRef}
          title={card.title}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          srcDoc={wrappedHtml}
          style={{ width: '100%' }}
          className={`w-full min-w-0 flex-1 border-0 block bg-[#FAF6EC] ${
            expanded ? 'h-full min-h-0' : 'h-full min-h-[380px] sm:min-h-[420px]'
          }`}
        />
      </InkAnnotationOverlay>
    </div>
  );

  if (expanded && typeof document !== 'undefined') {
    return (
      <>
        <div className="flex-1 min-h-[240px] rounded-xl border-2 border-dashed border-current/50 fill-paper flex flex-col items-center justify-center gap-2 p-4 text-center">
          <span className="text-xs font-black">
            {t('sandbox.runningFullscreen', { title: card.title })}
          </span>
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="ink-btn fill-cream px-3 py-1.5 text-xs font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
            {t('sandbox.returnWorkbench')}
          </button>
        </div>
        {createPortal(
          <>
            <div
              onClick={() => setExpanded(false)}
              className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[1px]"
              aria-hidden="true"
            />
            {sandboxContent}
          </>,
          document.body
        )}
      </>
    );
  }

  return sandboxContent;
}

export default InteractiveHtmlSandbox;
