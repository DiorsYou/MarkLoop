import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FilePlus2,
  FolderPlus,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { AppLocale, ForgePluginRequest, PluginIconKind } from '@learning-os/shared';
import * as api from '../../lib/api';
import {
  isDesktopApp,
  pickDesktopFiles,
  pickDesktopFolder,
} from '../../lib/desktop';
import { tOs, useOsI18n, type OsMessageKey } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';

const ICON_CHOICES: Array<{ kind: PluginIconKind; labelKey: OsMessageKey }> = [
  { kind: 'spark', labelKey: 'forge.icon.spark' },
  { kind: 'harness', labelKey: 'forge.icon.harness' },
  { kind: 'finance', labelKey: 'forge.icon.finance' },
  { kind: 'video', labelKey: 'forge.icon.video' },
  { kind: 'english', labelKey: 'forge.icon.english' },
  { kind: 'algo', labelKey: 'forge.icon.algo' },
  { kind: 'book', labelKey: 'forge.icon.book' },
];

const QUICK_TOPIC_KEYS: Array<{
  topicKey: OsMessageKey;
  goalKey: OsMessageKey;
  icon: PluginIconKind;
}> = [
  { topicKey: 'forge.preset1.topic', goalKey: 'forge.preset1.goal', icon: 'finance' },
  { topicKey: 'forge.preset2.topic', goalKey: 'forge.preset2.goal', icon: 'algo' },
  { topicKey: 'forge.preset3.topic', goalKey: 'forge.preset3.goal', icon: 'harness' },
  { topicKey: 'forge.preset4.topic', goalKey: 'forge.preset4.goal', icon: 'english' },
];

const ACCEPT_EXTENSIONS =
  '.pdf,.epub,.docx,.xlsx,.xls,.csv,.html,.htm,.md,.markdown,.txt,.srt,.vtt,.json,.yaml,.yml,.xml,.toml,.tex,.bib,.py,.ts,.tsx,.js,.jsx,.rs,.go,.java,.c,.cpp,.h,.sql,.sh,.ps1,.png,.jpg,.jpeg,.webp,.gif,.svg';

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.txt',
  '.html',
  '.htm',
  '.csv',
  '.tsv',
  '.srt',
  '.vtt',
  '.json',
  '.yaml',
  '.yml',
  '.xml',
  '.toml',
  '.tex',
  '.bib',
  '.py',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.rs',
  '.go',
  '.java',
  '.c',
  '.cpp',
  '.h',
  '.sql',
  '.sh',
  '.ps1',
  '.log',
]);

const MAX_INLINE_UPLOAD_BYTES = 15 * 1024 * 1024; // 15MB safety cap for JSON upload in server mode
const MAX_STANDALONE_UPLOAD_BYTES = 50 * 1024 * 1024; // 50MB direct local File import in standalone mode
const MAX_STANDALONE_INLINE_TEXT_BYTES = 2 * 1024 * 1024; // Read small text inline; store larger files directly via raw File

interface AttachedUpload {
  id: string;
  name: string;
  size: number;
  contentText?: string;
  contentBase64?: string;
  rawFile?: File;
}

function getPathLeaf(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File, locale: AppLocale): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () =>
      reject(new Error(tOs(locale, 'forge.errReadFile', { name: file.name })));
    reader.readAsDataURL(file);
  });
}

type WebUrlKind = 'auto' | 'webpage' | 'llms-txt' | 'github';

interface AttachedWebUrl {
  url: string;
  kind: WebUrlKind;
}

function getWebUrlBadge(entry: AttachedWebUrl, locale: AppLocale): string {
  if (entry.kind === 'github' || /github\.com\//i.test(entry.url)) return 'GitHub';
  if (entry.kind === 'llms-txt' || /llms(?:-full)?\.txt/i.test(entry.url)) return 'llms.txt';
  return tOs(locale, 'forge.webBadgeWebpage');
}

function getUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.hostname}${tail && tail !== '/' ? tail : ''}`;
  } catch {
    return url;
  }
}

export function ForgePluginModal() {
  const { locale, t } = useOsI18n();
  const forgeOpen = useOSStore((s) => s.forgeOpen);
  const runtimeMode = useOSStore((s) => s.runtimeMode);
  const runtimeCapabilities = useOSStore((s) => s.runtimeCapabilities);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);
  const forgeNewPlugin = useOSStore((s) => s.forgeNewPlugin);
  const extractCardsFromReferences = useOSStore((s) => s.extractCardsFromReferences);
  const refreshVault = useOSStore((s) => s.refreshVault);
  const refreshOutboxCount = useOSStore((s) => s.refreshOutboxCount);
  const refreshStorageBreakdown = useOSStore((s) => s.refreshStorageBreakdown);
  const openPlugin = useOSStore((s) => s.openPlugin);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const desktopMode = isDesktopApp();
  const canMountLocalDir = runtimeCapabilities.canMountLocalDir;
  const isStandalone = runtimeMode === 'standalone';
  const showDesktopPickers = desktopMode && canMountLocalDir;
  const showManualPathInput = !desktopMode && canMountLocalDir;

  const [localPaths, setLocalPaths] = useState<string[]>([]);
  const [uploadedFiles, setUploadedFiles] = useState<AttachedUpload[]>([]);
  const [webUrls, setWebUrls] = useState<AttachedWebUrl[]>([]);
  const [urlDraft, setUrlDraft] = useState('');
  const [urlKindDraft, setUrlKindDraft] = useState<WebUrlKind>('auto');
  const [manualPath, setManualPath] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [topic, setTopic] = useState('');
  const [goal, setGoal] = useState('');
  const [dailyMinutes, setDailyMinutes] = useState(15);
  const [icon, setIcon] = useState<PluginIconKind>('spark');

  const [submittingMode, setSubmittingMode] = useState<'ai-extract' | 'blank' | null>(null);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [localError, setLocalError] = useState<string | null>(null);

  const effectiveLocalPathsCount = canMountLocalDir ? localPaths.length : 0;
  const totalRefs = effectiveLocalPathsCount + uploadedFiles.length + webUrls.length;
  const hasPendingDraftRef =
    urlDraft.trim().length > 0 || (showManualPathInput && manualPath.trim().length > 0);
  const submitting = submittingMode !== null;
  const canSubmit =
    !submitting && (topic.trim().length > 0 || totalRefs > 0 || hasPendingDraftRef);

  useEffect(() => {
    if (!forgeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        setLocalError(null);
        setForgeOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [forgeOpen, submitting, setForgeOpen]);

  const resetForm = () => {
    setLocalPaths([]);
    setUploadedFiles([]);
    setWebUrls([]);
    setUrlDraft('');
    setUrlKindDraft('auto');
    setManualPath('');
    setTopic('');
    setGoal('');
    setLocalError(null);
  };

  const handleClose = () => {
    if (submitting) return;
    setLocalError(null);
    setForgeOpen(false);
  };

  const appendLocalPaths = (paths: string[]) => {
    if (paths.length === 0) return;
    setLocalError(null);
    setLocalPaths((prev) => {
      const existing = new Set(prev.map((p) => p.toLowerCase()));
      const additions = paths.filter((p) => p.trim() && !existing.has(p.trim().toLowerCase()));
      return [...prev, ...additions.map((p) => p.trim())];
    });
  };

  const handlePickDesktopFiles = async () => {
    const picked = await pickDesktopFiles();
    appendLocalPaths(picked);
  };

  const handlePickDesktopFolder = async () => {
    const picked = await pickDesktopFolder();
    if (picked) appendLocalPaths([picked]);
  };

  const handleAddManualPath = () => {
    const cleaned = manualPath.trim().replace(/^["']|["']$/g, '');
    if (!cleaned) return;
    appendLocalPaths([cleaned]);
    setManualPath('');
  };

  const handleAddWebUrl = () => {
    const raw = urlDraft.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setLocalError(t('forge.errUrlProtocol'));
        return;
      }
    } catch {
      setLocalError(t('forge.errUrlInvalid'));
      return;
    }

    setLocalError(null);
    setWebUrls((prev) => {
      if (prev.some((entry) => entry.url.toLowerCase() === normalized.toLowerCase())) {
        return prev;
      }
      return [...prev, { url: normalized, kind: urlKindDraft }];
    });
    setUrlDraft('');
  };

  const ingestBrowserFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setLocalError(null);

    const nextItems: AttachedUpload[] = [];
    const oversized: string[] = [];
    const maxBytes = isStandalone ? MAX_STANDALONE_UPLOAD_BYTES : MAX_INLINE_UPLOAD_BYTES;

    for (const file of files) {
      if (file.size > maxBytes) {
        oversized.push(`${file.name} (${formatBytes(file.size)})`);
        continue;
      }
      const ext = file.name.includes('.')
        ? `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`
        : '';
      try {
        if (isStandalone) {
          // Keep binary/large PDFs & images as raw File objects (zero bloated base64 JSON!)
          if (TEXT_EXTENSIONS.has(ext) && file.size <= MAX_STANDALONE_INLINE_TEXT_BYTES) {
            const contentText = await file.text();
            nextItems.push({
              id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
              name: file.name,
              size: file.size,
              contentText,
            });
          } else {
            nextItems.push({
              id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
              name: file.name,
              size: file.size,
              rawFile: file,
            });
          }
        } else if (TEXT_EXTENSIONS.has(ext)) {
          const contentText = await file.text();
          nextItems.push({
            id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
            name: file.name,
            size: file.size,
            contentText,
          });
        } else {
          const contentBase64 = await readFileAsBase64(file, locale);
          nextItems.push({
            id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
            name: file.name,
            size: file.size,
            contentBase64,
          });
        }
      } catch (err) {
        setLocalError(
          err instanceof Error
            ? err.message
            : t('forge.errReadFile', { name: file.name }),
        );
      }
    }

    if (oversized.length > 0) {
      setLocalError(
        t(
          isStandalone ? 'forge.errOversizedStandalone' : 'forge.errOversized',
          { files: oversized.join(', ') },
        ),
      );
    }

    if (nextItems.length > 0) {
      setUploadedFiles((prev) => {
        const existingNames = new Set(prev.map((f) => f.name));
        return [
          ...prev,
          ...nextItems.filter((item) => !existingNames.has(item.name)),
        ];
      });
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void ingestBrowserFiles(e.dataTransfer.files);
    }
  };

  const submitWithMode = async (mode: 'ai-extract' | 'blank') => {
    // Auto-include any pending manual path (only when local directory mounting is supported) or URL
    let effectiveLocalPaths = canMountLocalDir ? [...localPaths] : [];
    if (showManualPathInput && manualPath.trim()) {
      const cleaned = manualPath.trim().replace(/^["']|["']$/g, '');
      if (
        cleaned &&
        !effectiveLocalPaths.some((p) => p.toLowerCase() === cleaned.toLowerCase())
      ) {
        effectiveLocalPaths.push(cleaned);
      }
    }

    let effectiveWebUrls = [...webUrls];
    if (urlDraft.trim()) {
      const raw = urlDraft.trim();
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        const parsed = new URL(normalized);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setLocalError(t('forge.errUrlProtocol'));
          return;
        }
        if (
          !effectiveWebUrls.some(
            (entry) => entry.url.toLowerCase() === normalized.toLowerCase(),
          )
        ) {
          effectiveWebUrls.push({ url: normalized, kind: urlKindDraft });
        }
      } catch {
        setLocalError(t('forge.errUrlInvalid'));
        return;
      }
    }

    const effectiveTotalRefs =
      effectiveLocalPaths.length + uploadedFiles.length + effectiveWebUrls.length;
    if (submitting || (topic.trim().length === 0 && effectiveTotalRefs === 0)) {
      setLocalError(t('forge.errMissingInput'));
      return;
    }

    setSubmittingMode(mode);
    setLocalError(null);

    const rawFileUploads = uploadedFiles.filter((f) => Boolean(f.rawFile));
    const inlineUploads = uploadedFiles.filter((f) => !f.rawFile);

    try {
      if (isStandalone && rawFileUploads.length > 0) {
        // Standalone direct raw-File import path (supports up to 50MB PDFs without base64 bloat)
        const derivedTopic =
          topic.trim() ||
          rawFileUploads[0]?.name.replace(/\.[^.]+$/, '') ||
          inlineUploads[0]?.name.replace(/\.[^.]+$/, '') ||
          '';

        const forged = await api.forgePlugin({
          topic: derivedTopic,
          goal: goal.trim() || undefined,
          dailyMinutes,
          icon,
          mode: 'blank',
          locale,
          uploadedFiles:
            inlineUploads.length > 0
              ? inlineUploads.map((f) => ({
                  name: f.name,
                  contentText: f.contentText,
                  contentBase64: f.contentBase64,
                }))
              : undefined,
          webUrls: effectiveWebUrls.length > 0 ? effectiveWebUrls : undefined,
        });

        const pluginId = forged.plugin.id;
        setUploadingCount(rawFileUploads.length);
        try {
          for (const item of rawFileUploads) {
            if (item.rawFile) {
              await api.uploadReferenceFile(pluginId, item.rawFile);
            }
          }
        } finally {
          setUploadingCount(0);
        }

        await refreshVault();
        void refreshOutboxCount();
        void refreshStorageBreakdown();

        if (mode === 'ai-extract') {
          try {
            await extractCardsFromReferences(pluginId, {
              focusPrompt: goal.trim() || undefined,
              maxCards: 3,
            });
          } catch {
            // Keep created library & imported local files intact even if extraction had no text
          }
        }

        setForgeOpen(false);
        resetForm();
        await openPlugin(pluginId);
        return;
      }

      const payload: ForgePluginRequest = {
        topic: topic.trim(),
        goal: goal.trim() || undefined,
        dailyMinutes,
        icon,
        mode,
        localPaths: effectiveLocalPaths.length > 0 ? effectiveLocalPaths : undefined,
        uploadedFiles:
          inlineUploads.length > 0
            ? inlineUploads.map((f) => ({
                name: f.name,
                contentText: f.contentText,
                contentBase64: f.contentBase64,
              }))
            : undefined,
        webUrls: effectiveWebUrls.length > 0 ? effectiveWebUrls : undefined,
      };

      await forgeNewPlugin(payload);
      resetForm();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : t('forge.errFailed'));
    } finally {
      setUploadingCount(0);
      setSubmittingMode(null);
    }
  };

  return (
    <AnimatePresence>
      {forgeOpen && (
        <motion.div
          key="forge-backdrop"
          data-no-ai-context="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={handleClose}
          className="fixed inset-0 z-50 flex items-center justify-center p-3"
          style={{ backgroundColor: 'var(--backdrop)' }}
        >
          <motion.div
            key="forge-card"
            data-no-ai-context="true"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="ink-box w-full max-w-2xl p-4 sm:p-5 max-h-[92dvh] overflow-y-auto ink-scroll ink-scroll-stable"
            style={{ scrollbarGutter: 'stable' }}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <PluginIcon kind={icon} className="w-11 h-11 shrink-0" />
                <div>
                  <h2 className="text-lg font-black tracking-tight">{t('forge.title')}</h2>
                  <p className="text-xs font-bold text-[var(--ink-soft)]">
                    {t('forge.subtitlePrefix')}
                    <span className="hl-yellow">{t('forge.subtitleHighlight')}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                aria-label={t('forge.closeAria')}
                className="ink-btn p-1.5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitWithMode('ai-extract');
              }}
              className="mt-3.5 space-y-3.5"
            >
              {/* STEP 1: Reference Material Importer */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-xl border-2 border-[var(--ink)] p-3 space-y-2.5 transition-colors ${
                  isDragging ? 'fill-cream' : 'fill-sky'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black">
                      {canMountLocalDir ? t('forge.step1Title') : t('forge.step1TitleStandalone')}
                    </h3>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      {canMountLocalDir
                        ? t('forge.step1Subtitle')
                        : t('forge.step1SubtitleStandalone')}
                    </p>
                  </div>
                  {totalRefs > 0 && (
                    <span className="rounded-lg border-[1.5px] border-[var(--ink)] fill-mint px-2 py-0.5 text-[11px] font-black">
                      {t('forge.attachedCount', { count: totalRefs })}
                    </span>
                  )}
                </div>

                {/* Native Desktop Pickers (when canMountLocalDir) OR First-Class Local File Import */}
                <div className="flex flex-wrap items-center gap-2">
                  {showDesktopPickers && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handlePickDesktopFiles()}
                        disabled={submitting}
                        className="ink-btn fill-cream px-2.5 py-1.5 text-xs"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>{t('forge.linkFilesBtn')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePickDesktopFolder()}
                        disabled={submitting}
                        className="ink-btn fill-mint px-2.5 py-1.5 text-xs"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>{t('forge.linkFolderBtn')}</span>
                      </button>
                    </>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={ACCEPT_EXTENSIONS}
                    onChange={(e) => {
                      if (e.target.files) {
                        void ingestBrowserFiles(e.target.files);
                      }
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={submitting}
                    className={`ink-btn px-3 py-1.5 text-xs ${
                      canMountLocalDir ? 'bg-[var(--bg-surface)]' : 'fill-cream'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {!canMountLocalDir
                        ? t('forge.importLocalBtnStandalone')
                        : desktopMode
                          ? t('forge.uploadSmallBtn')
                          : t('forge.selectDropBtn')}
                    </span>
                  </button>
                </div>

                {/* Manual Local Path Fallback (ONLY when local directory mounting is supported in browser server mode) */}
                {showManualPathInput && (
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={manualPath}
                        onChange={(e) => setManualPath(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddManualPath();
                          }
                        }}
                        placeholder={t('forge.manualPathPlaceholder')}
                        className="ink-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAddManualPath}
                      disabled={!manualPath.trim() || submitting}
                      className="ink-btn fill-mint px-2.5 py-1.5 text-xs shrink-0"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>{t('forge.linkPathBtn')}</span>
                    </button>
                  </div>
                )}

                {/* Online URL / llms.txt / GitHub Importer */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <input
                    type="text"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddWebUrl();
                      }
                    }}
                    placeholder={t('forge.urlPlaceholder')}
                    className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={urlKindDraft}
                    onChange={(e) => setUrlKindDraft(e.target.value as WebUrlKind)}
                    aria-label={t('forge.urlTypeAria')}
                    className="ink-input px-2 py-1.5 text-xs font-extrabold shrink-0"
                  >
                    <option value="auto">{t('forge.urlAuto')}</option>
                    <option value="webpage">{t('forge.urlWebpage')}</option>
                    <option value="llms-txt">llms.txt</option>
                    <option value="github">{t('forge.urlGithub')}</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddWebUrl}
                    disabled={!urlDraft.trim() || submitting}
                    className="ink-btn fill-lilac px-2.5 py-1.5 text-xs shrink-0"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>{t('forge.addUrlBtn')}</span>
                  </button>
                </div>

                {/* Attached Chips List */}
                {totalRefs > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {canMountLocalDir &&
                      localPaths.map((p) => (
                        <span
                          key={p}
                          title={p}
                          className="inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-extrabold max-w-full"
                        >
                          <HardDrive className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[180px]">{getPathLeaf(p)}</span>
                          <span className="rounded border border-[var(--ink)] fill-mint px-1 py-0 text-[10px] font-black shrink-0">
                            {t('forge.localLinkBadge')}
                          </span>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() =>
                              setLocalPaths((prev) => prev.filter((item) => item !== p))
                            }
                            aria-label={t('forge.removeItemAria', { name: p })}
                            className="hover:text-[var(--em-red)] transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      ))}

                    {uploadedFiles.map((file) => (
                      <span
                        key={file.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-extrabold max-w-full"
                      >
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-[170px]">{file.name}</span>
                        <span className="text-[10px] font-bold text-[var(--ink-muted)] shrink-0">
                          {formatBytes(file.size)}
                        </span>
                        <span
                          className={`rounded border border-[var(--ink)] px-1 py-0 text-[10px] font-black shrink-0 ${
                            file.rawFile ? 'fill-mint' : 'fill-cream'
                          }`}
                        >
                          {file.rawFile
                            ? t('forge.standaloneDirectBadge')
                            : t('forge.uploadedBadge')}
                        </span>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            setUploadedFiles((prev) =>
                              prev.filter((item) => item.id !== file.id),
                            )
                          }
                          aria-label={t('forge.removeItemAria', { name: file.name })}
                          className="hover:text-[var(--em-red)] transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                    {webUrls.map((entry) => (
                      <span
                        key={entry.url}
                        title={entry.url}
                        className="inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-extrabold max-w-full"
                      >
                        <Globe className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-[180px]">{getUrlLabel(entry.url)}</span>
                        <span className="rounded border border-[var(--ink)] fill-lilac px-1 py-0 text-[10px] font-black shrink-0">
                          {getWebUrlBadge(entry, locale)}
                        </span>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            setWebUrls((prev) =>
                              prev.filter((item) => item.url !== entry.url),
                            )
                          }
                          aria-label={t('forge.removeItemAria', { name: entry.url })}
                          className="hover:text-[var(--em-red)] transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] font-bold text-[var(--ink-soft)] border border-dashed border-[var(--ink)]/50 rounded-lg px-2.5 py-1.5 bg-[var(--bg-surface)]/75">
                    {canMountLocalDir ? t('forge.dropHint') : t('forge.dropHintStandalone')}
                  </p>
                )}
              </div>

              {/* STEP 2: Topic, Goal & Style */}
              <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black">{t('forge.step2Title')}</h3>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_TOPIC_KEYS.map((preset) => (
                      <button
                        key={preset.topicKey}
                        type="button"
                        onClick={() => {
                          setTopic(t(preset.topicKey));
                          setGoal(t(preset.goalKey));
                          setIcon(preset.icon);
                        }}
                        className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] font-extrabold hover:bg-[var(--fill-cream)] transition-colors"
                      >
                        {t(preset.topicKey)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-black mb-1">
                    {t('forge.nameLabel')}
                    {totalRefs > 0 ? (
                      <span className="ml-1.5 text-[11px] font-bold text-[var(--em-green)]">
                        {t('forge.nameOptionalHint')}
                      </span>
                    ) : (
                      <span className="em-red ml-0.5">*</span>
                    )}
                  </label>
                  <input
                    type="text"
                    required={totalRefs === 0}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder={
                      totalRefs > 0
                        ? t('forge.namePlaceholderWithRefs')
                        : t('forge.namePlaceholderNoRefs')
                    }
                    className="ink-input w-full px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-black mb-1">
                    {t('forge.goalLabel')}
                  </label>
                  <input
                    type="text"
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder={t('forge.goalPlaceholder')}
                    className="ink-input w-full px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-black mb-1.5">
                      {t('forge.dailyTargetLabel')}
                    </label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[10, 15, 30, 45].map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setDailyMinutes(mins)}
                          className={`rounded-lg border-2 border-[var(--ink)] py-1.5 text-xs font-black transition-colors ${
                            dailyMinutes === mins
                              ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                              : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)]'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-black mb-1.5">
                      {t('forge.iconLabel')}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ICON_CHOICES.map((item) => (
                        <button
                          key={item.kind}
                          type="button"
                          onClick={() => setIcon(item.kind)}
                          title={t(item.labelKey)}
                          className={`rounded-xl border-2 p-0.5 transition-transform ${
                            icon === item.kind
                              ? 'border-[var(--ink)] fill-cream -translate-y-0.5 shadow-[2px_2px_0_var(--shadow-ink)]'
                              : 'border-transparent hover:border-[var(--ink-muted)]'
                          }`}
                        >
                          <PluginIcon kind={item.kind} className="w-8 h-8" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {localError && (
                <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                  {localError}
                </div>
              )}

              {/* Clear Dual Submit Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="ink-btn px-3 py-2 text-xs"
                >
                  {t('common.cancel')}
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() => void submitWithMode('blank')}
                    className="ink-btn bg-[var(--bg-surface)] px-3.5 py-2 text-xs"
                  >
                    {submittingMode === 'blank' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>
                          {uploadingCount > 0
                            ? t('forge.uploadingLocalFiles', { count: uploadingCount })
                            : t('forge.creatingEmptyBtn')}
                        </span>
                      </>
                    ) : (
                      <span>{t('forge.createEmptyBtn')}</span>
                    )}
                  </button>
                  <button
                    type="submit"
                    disabled={!canSubmit}
                    className="ink-btn fill-cream px-4 py-2 text-sm"
                  >
                    {submittingMode === 'ai-extract' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {uploadingCount > 0
                            ? t('forge.uploadingLocalFiles', { count: uploadingCount })
                            : t('forge.extractingBtn')}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>{t('forge.extractBtn')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default ForgePluginModal;
