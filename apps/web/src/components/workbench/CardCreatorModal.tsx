import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type {
  AccentToken,
  AppLocale,
  BentoSpan,
  CardRenderKind,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  Check,
  Clock,
  FileCode2,
  FileVideo,
  FolderPlus,
  HardDrive,
  Loader2,
  Monitor,
  Paperclip,
  Plus,
  Sparkles,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import type { ReferenceFileItem } from '../../lib/api';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';
import {
  tWorkbench,
  useWorkbenchI18n,
  type WorkbenchMessageKey,
} from './workbenchI18n';

export type CardCreatorTab = 'ai-extract' | 'video-companion' | 'manual';

const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mkv', '.mov', '.avi']);

function isVideoRefFile(ref: ReferenceFileItem): boolean {
  const raw = (ref.ext || ref.name || ref.filename || '').toLowerCase();
  const dot = raw.lastIndexOf('.');
  return dot >= 0 && VIDEO_EXTS.has(raw.slice(dot));
}

function isPdfRefFile(ref: ReferenceFileItem): boolean {
  const raw = (ref.ext || ref.name || ref.filename || '').toLowerCase();
  return raw === '.pdf' || raw.endsWith('.pdf');
}

function stripExt(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export interface CardCreatorModalProps {
  open: boolean;
  initialTab: CardCreatorTab;
  plugin: KnowledgePluginWithCards;
  references: ReferenceFileItem[];
  desktopMode: boolean;
  linkingLocal: boolean;
  uploadingRef: boolean;
  onClose: () => void;
  onPickFiles: () => Promise<void>;
  onPickFolder: () => Promise<void>;
  onMountLocalPaths: (paths: string[]) => Promise<void>;
  onTriggerUpload: () => void;
  onCardCreated: (cardId: string) => void;
  onExtractedSuccess: (notice: string, firstCardId?: string) => void;
}

const ACCENTS: Array<{ id: AccentToken; labelKey: WorkbenchMessageKey }> = [
  { id: 'cream', labelKey: 'wall.accent.cream' },
  { id: 'sky', labelKey: 'wall.accent.sky' },
  { id: 'mint', labelKey: 'wall.accent.mint' },
  { id: 'lilac', labelKey: 'wall.accent.lilac' },
  { id: 'coral', labelKey: 'wall.accent.coral' },
  { id: 'paper', labelKey: 'wall.accent.paper' },
];

const SPANS: Array<{ id: BentoSpan; labelKey: WorkbenchMessageKey }> = [
  { id: 'square', labelKey: 'wall.span.square' },
  { id: 'wide', labelKey: 'wall.span.wide' },
  { id: 'tall', labelKey: 'wall.span.tall' },
  { id: 'feature', labelKey: 'wall.span.feature' },
];

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function extractHtmlCardMetadata(
  htmlText: string,
  filename: string,
  locale: AppLocale = 'zh-CN'
): { title: string; summary: string } {
  const fallbackTitle =
    filename.replace(/\.(html?|HTML?)$/, '').trim() ||
    tWorkbench(locale, 'wall.htmlDefaultTitle');
  const fallbackSummary = tWorkbench(locale, 'wall.htmlDefaultSummary', {
    filename,
  });
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlText, 'text/html');
    const parsedTitle = doc
      .querySelector('title')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
    const h1Text = doc
      .querySelector('h1, h2')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
    const metaDesc = doc
      .querySelector('meta[name="description"]')
      ?.getAttribute('content')
      ?.replace(/\s+/g, ' ')
      .trim();

    const title = parsedTitle || h1Text || fallbackTitle;
    const summary =
      metaDesc || (h1Text && h1Text !== title ? h1Text : fallbackSummary);
    return {
      title: title.slice(0, 80),
      summary: summary.slice(0, 140),
    };
  } catch {
    const titleMatch = htmlText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || fallbackTitle;
    return {
      title: title.slice(0, 80),
      summary: fallbackSummary,
    };
  }
}

export function CardCreatorModal({
  open,
  initialTab,
  plugin,
  references,
  desktopMode,
  linkingLocal,
  uploadingRef,
  onClose,
  onPickFiles,
  onPickFolder,
  onMountLocalPaths,
  onTriggerUpload,
  onCardCreated,
  onExtractedSuccess,
}: CardCreatorModalProps) {
  const { locale, t } = useWorkbenchI18n();
  const addCard = useOSStore((s) => s.addCard);
  const extractCardsFromReferences = useOSStore(
    (s) => s.extractCardsFromReferences
  );

  const manualHtmlInputRef = useRef<HTMLInputElement | null>(null);
  const prevPluginIdRef = useRef<string | null>(null);
  const prevRefNamesRef = useRef<Set<string>>(new Set());

  const [activeTab, setActiveTab] = useState<CardCreatorTab>(initialTab);
  const [inlineLinkOpen, setInlineLinkOpen] = useState(false);
  const [inlineLinkPath, setInlineLinkPath] = useState('');

  // Tab 1: AI Reference Extraction State
  const [selectedRefNames, setSelectedRefNames] = useState<string[]>([]);
  const [extractFocusPrompt, setExtractFocusPrompt] = useState('');
  const [extractMaxCards, setExtractMaxCards] = useState<number>(3);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Tab 2: Video Companion State
  const [selectedVideoRefName, setSelectedVideoRefName] = useState<string>('');
  const [videoCardTitle, setVideoCardTitle] = useState('');
  const [creatingVideo, setCreatingVideo] = useState(false);

  // Tab 3: Manual Card State
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('');
  const [summary, setSummary] = useState('');
  const [renderKind, setRenderKind] = useState<CardRenderKind>('markdown');
  const [selectedPdfRefName, setSelectedPdfRefName] = useState('');
  const [accent, setAccent] = useState<AccentToken>(plugin.accent || 'cream');
  const [bentoSpan, setBentoSpan] = useState<BentoSpan>('square');
  const [estimatedMinutes, setEstimatedMinutes] = useState(5);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const videoReferences = useMemo(
    () => references.filter((r) => isVideoRefFile(r)),
    [references]
  );

  const pdfReferences = useMemo(
    () => references.filter((r) => isPdfRefFile(r)),
    [references]
  );

  // Keep selectedVideoRefName synced cleanly with mounted video files
  useEffect(() => {
    if (videoReferences.length === 0) {
      setSelectedVideoRefName('');
      return;
    }
    const valid = videoReferences.some(
      (r) => (r.name || r.filename) === selectedVideoRefName
    );
    if (!valid) {
      setSelectedVideoRefName(
        videoReferences[0].name || videoReferences[0].filename
      );
    }
  }, [videoReferences, selectedVideoRefName]);

  // Keep selectedPdfRefName synced cleanly with mounted PDF files
  useEffect(() => {
    if (pdfReferences.length === 0) {
      setSelectedPdfRefName('');
      return;
    }
    const valid = pdfReferences.some(
      (r) => (r.name || r.filename) === selectedPdfRefName
    );
    if (!valid) {
      setSelectedPdfRefName(pdfReferences[0].name || pdfReferences[0].filename);
    }
  }, [pdfReferences, selectedPdfRefName]);

  // Sync tab & clean transient notices whenever the modal opens
  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    setExtractError(null);
    setInlineLinkOpen(false);
  }, [open, initialTab]);

  // Keep selectedRefNames synchronized across plugin switches and newly added sources
  useEffect(() => {
    const currentNames = references
      .map((r) => r.name || r.filename)
      .filter((name): name is string => Boolean(name));
    const currentSet = new Set(currentNames);

    if (prevPluginIdRef.current !== plugin.id) {
      prevPluginIdRef.current = plugin.id;
      prevRefNamesRef.current = currentSet;
      const enabledNames = references
        .filter((r) => r.enabled !== false)
        .map((r) => r.name || r.filename)
        .filter((name): name is string => Boolean(name));
      const initialSelection =
        enabledNames.length > 0 ? enabledNames : currentNames;
      setSelectedRefNames(initialSelection.slice(0, 6));
      setAccent(plugin.accent || 'cream');
      setExtractError(null);
      return;
    }

    const newlyAdded = currentNames.filter(
      (name) => !prevRefNamesRef.current.has(name)
    );
    prevRefNamesRef.current = currentSet;

    setSelectedRefNames((prev) => {
      const stillValid = prev.filter((name) => currentSet.has(name));
      if (newlyAdded.length === 0) {
        return stillValid;
      }
      const merged = new Set(stillValid);
      for (const name of newlyAdded) {
        merged.add(name);
      }
      return Array.from(merged);
    });
  }, [plugin.id, plugin.accent, references]);

  // Capture-phase Escape handler so Esc reliably closes this modal without leaking
  useEffect(() => {
    if (!open) return;
    const onCaptureKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onCaptureKeyDown, true);
    return () => window.removeEventListener('keydown', onCaptureKeyDown, true);
  }, [open, onClose]);

  const toggleRefSelection = (refName: string) => {
    setSelectedRefNames((prev) =>
      prev.includes(refName)
        ? prev.filter((n) => n !== refName)
        : [...prev, refName]
    );
  };

  const handleInlineLinkSubmit = async () => {
    const cleaned = inlineLinkPath.trim().replace(/^["']|["']$/g, '');
    if (!cleaned || linkingLocal) return;
    setExtractError(null);
    try {
      await onMountLocalPaths([cleaned]);
      setInlineLinkPath('');
      setInlineLinkOpen(false);
    } catch (err) {
      setExtractError(
        err instanceof Error ? err.message : t('wall.linkFailedFallback')
      );
    }
  };

  const handleExtractCardsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (extracting) return;
    if (references.length === 0) {
      setExtractError(t('wall.extractNeedRefs'));
      return;
    }

    setExtracting(true);
    setExtractError(null);
    try {
      const targetRefs =
        selectedRefNames.length > 0
          ? selectedRefNames
          : references.slice(0, 4).map((r) => r.name || r.filename);

      const res = await extractCardsFromReferences(plugin.id, {
        refNames: targetRefs,
        focusPrompt: extractFocusPrompt.trim() || undefined,
        maxCards: extractMaxCards,
      });

      const createdCount = res.cards?.length ?? 0;
      const planCount = res.plans?.length ?? 0;
      const notice = t('wall.extractedSuccess', {
        cards: createdCount,
        plans:
          planCount > 0 ? t('wall.extractPlanSuffix', { count: planCount }) : '',
        offline: res.offlineMode ? t('wall.extractOfflineSuffix') : '',
      });
      setExtractFocusPrompt('');
      onExtractedSuccess(notice, res.cards?.[0]?.id);
      onClose();
    } catch (err) {
      setExtractError(
        err instanceof Error ? err.message : t('wall.extractFailed')
      );
    } finally {
      setExtracting(false);
    }
  };

  const handleKindChange = (nextKind: CardRenderKind) => {
    setRenderKind(nextKind);
    if (nextKind === 'interactive-html' && !content.trim()) {
      setContent(t('wall.htmlStarter'));
    }
    if (nextKind === 'pdf-reader' && selectedPdfRefName && !title.trim()) {
      setTitle(stripExt(selectedPdfRefName));
      setAccent('coral');
      setBentoSpan('feature');
      setEstimatedMinutes(25);
    }
  };

  const handleManualHtmlFill = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const htmlText = await file.text();
      const meta = extractHtmlCardMetadata(htmlText, file.name, locale);
      setRenderKind('interactive-html');
      setTitle(meta.title);
      setTag(t('wall.interactiveTag'));
      setSummary(meta.summary);
      setAccent('mint');
      setBentoSpan('feature');
      setEstimatedMinutes(15);
      setContent(htmlText);
    } catch {
      // Ignore file read errors cleanly
    }
  };

  const handleCreateLocalVideoCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVideoRefName || creatingVideo) return;
    setCreatingVideo(true);
    try {
      const derivedTitle =
        videoCardTitle.trim() || stripExt(selectedVideoRefName);
      const created = await addCard(plugin.id, {
        title: derivedTitle,
        tag: t('wall.videoTag'),
        summary: t('wall.videoLocalDefaultSummary', {
          name: selectedVideoRefName,
        }),
        renderKind: 'video-companion',
        content: '',
        accent: 'lilac',
        bentoSpan: 'feature',
        estimatedMinutes: 30,
        videoMeta: {
          sourceRefName: selectedVideoRefName,
          notes: [],
        },
      });
      if (created) {
        setVideoCardTitle('');
        onCardCreated(created.id);
        onClose();
      }
    } finally {
      setCreatingVideo(false);
    }
  };

  const handleCreateCaptureVideoCard = async () => {
    if (creatingVideo) return;
    setCreatingVideo(true);
    try {
      const derivedTitle =
        videoCardTitle.trim() || t('wall.videoCaptureDefaultTitle');
      const created = await addCard(plugin.id, {
        title: derivedTitle,
        tag: t('wall.videoTag'),
        summary: t('wall.videoCaptureDefaultSummary'),
        renderKind: 'video-companion',
        content: '',
        accent: 'lilac',
        bentoSpan: 'feature',
        estimatedMinutes: 30,
        videoMeta: {
          notes: [],
        },
      });
      if (created) {
        setVideoCardTitle('');
        onCardCreated(created.id);
        onClose();
      }
    } finally {
      setCreatingVideo(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveTitle =
      title.trim() ||
      (renderKind === 'pdf-reader' && selectedPdfRefName
        ? stripExt(selectedPdfRefName)
        : '');
    if (!effectiveTitle || submitting) return;
    if (renderKind === 'pdf-reader' && !selectedPdfRefName) return;
    setSubmitting(true);
    try {
      const created = await addCard(plugin.id, {
        title: effectiveTitle,
        tag:
          tag.trim() ||
          (renderKind === 'pdf-reader' ? t('wall.pdfTag') : t('wall.newCardTag')),
        summary:
          summary.trim() ||
          (renderKind === 'pdf-reader'
            ? t('wall.pdfDefaultSummary', { name: selectedPdfRefName })
            : t('wall.defaultCardSummary', { title: effectiveTitle })),
        renderKind,
        accent,
        bentoSpan,
        estimatedMinutes: Math.max(1, Number(estimatedMinutes) || 5),
        content:
          renderKind === 'pdf-reader'
            ? ''
            : content.trim() ||
              (renderKind === 'interactive-html'
                ? t('wall.htmlStarter')
                : t('wall.defaultMdContent', { title: effectiveTitle })),
        ...(renderKind === 'pdf-reader'
          ? { pdfMeta: { sourceRefName: selectedPdfRefName, lastPage: 1 } }
          : {}),
      });
      if (created) {
        setTitle('');
        setSummary('');
        setContent('');
        onCardCreated(created.id);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="card-creator-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[62] flex items-center justify-center p-3 sm:p-5"
          style={{ backgroundColor: 'var(--backdrop)' }}
        >
          <motion.div
            key="card-creator-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="card-creator-modal-title"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', stiffness: 460, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="ink-box fill-paper w-full max-w-xl max-h-[86dvh] flex flex-col overflow-hidden"
          >
            {/* Hidden HTML picker for manual tab */}
            <input
              ref={manualHtmlInputRef}
              type="file"
              accept=".html,.htm"
              onChange={(e) => void handleManualHtmlFill(e)}
              className="hidden"
            />

            {/* Modal Header */}
            <div className="px-4 py-3 border-b-2 border-current fill-cream flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <PluginIcon kind={plugin.icon} className="w-7 h-7 shrink-0" />
                <div className="min-w-0">
                  <h2
                    id="card-creator-modal-title"
                    className="text-sm sm:text-base font-black tracking-tight leading-tight truncate"
                  >
                    {t('wall.creatorModalTitle')}
                  </h2>
                  <div className="text-[11px] font-bold opacity-75 truncate">
                    {plugin.name}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onClose}
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border border-current/60 fill-paper font-mono text-[10px] font-black opacity-80 hover:opacity-100 cursor-pointer"
                >
                  Esc
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('wall.closeCreatorModalAria')}
                  className="ink-btn fill-paper p-1.5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Clean 3-Tab Switcher (AI Extract | Video Companion | Manual) */}
            <div className="px-4 pt-3 pb-2.5 border-b border-dashed border-current/25 flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('ai-extract')}
                className={`flex-1 min-w-[140px] py-2 px-2.5 rounded-xl border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === 'ai-extract'
                    ? 'fill-lilac shadow-[2px_2px_0_var(--shadow-ink)]'
                    : 'fill-paper opacity-75 hover:opacity-100'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5 shrink-0" />
                {t('wall.tabAiExtract')}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('video-companion')}
                className={`py-2 px-3 rounded-xl border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                  activeTab === 'video-companion'
                    ? 'fill-sky shadow-[2px_2px_0_var(--shadow-ink)]'
                    : 'fill-paper opacity-75 hover:opacity-100'
                }`}
              >
                <Video className="w-3.5 h-3.5 shrink-0" />
                {t('wall.tabVideoCompanion')}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('manual')}
                className={`py-2 px-3 rounded-xl border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                  activeTab === 'manual'
                    ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                    : 'fill-paper opacity-75 hover:opacity-100'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                {t('wall.tabManual')}
              </button>
            </div>

            {activeTab === 'ai-extract' ? (
              /* TAB 1: AI Extract Study Cards From References */
              <form
                onSubmit={(e) => void handleExtractCardsSubmit(e)}
                className="flex-1 min-h-0 flex flex-col"
              >
                <div className="flex-1 min-h-0 overflow-y-auto ink-scroll px-4 py-3.5 space-y-3.5">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black">
                        {t('wall.extractStep1', {
                          selected: selectedRefNames.length,
                          total: references.length,
                        })}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {desktopMode ? (
                          <>
                            <button
                              type="button"
                              disabled={linkingLocal}
                              onClick={() => void onPickFiles()}
                              className="px-2 py-1 rounded-lg border border-current fill-cream hover:brightness-95 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <HardDrive className="w-3 h-3" />
                              {t('wall.addFilesShort')}
                            </button>
                            <button
                              type="button"
                              disabled={linkingLocal}
                              onClick={() => void onPickFolder()}
                              className="px-2 py-1 rounded-lg border border-current fill-sky hover:brightness-95 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <FolderPlus className="w-3 h-3" />
                              {t('wall.addFolderShort')}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={uploadingRef}
                              onClick={onTriggerUpload}
                              className="px-2 py-1 rounded-lg border border-current fill-sky hover:brightness-95 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Paperclip className="w-3 h-3" />
                              {t('wall.uploadShort')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlineLinkOpen((v) => !v)}
                              className={`px-2 py-1 rounded-lg border border-current text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                                inlineLinkOpen ? 'fill-coral' : 'fill-cream'
                              }`}
                            >
                              <HardDrive className="w-3 h-3" />
                              {t('wall.linkPathShort')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Self-contained inline path linker for browser mode */}
                    {!desktopMode && inlineLinkOpen && (
                      <div className="rounded-xl border-[1.5px] border-current fill-cream p-2.5 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={inlineLinkPath}
                            onChange={(e) => setInlineLinkPath(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleInlineLinkSubmit();
                              }
                            }}
                            placeholder={t('wall.linkPlaceholder')}
                            className="flex-1 min-w-0 rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={linkingLocal || !inlineLinkPath.trim()}
                            onClick={() => void handleInlineLinkSubmit()}
                            className="ink-btn fill-mint px-3 py-1.5 text-xs font-black shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {linkingLocal ? t('wall.linking') : t('wall.linkNow')}
                          </button>
                        </div>
                        <div className="text-[10.5px] font-bold opacity-80 leading-snug">
                          {t('wall.linkNotice')}
                        </div>
                      </div>
                    )}

                    {references.length === 0 ? (
                      <div className="rounded-xl border-2 border-dashed border-current/45 fill-cream p-5 text-center space-y-1.5">
                        <div className="text-xs sm:text-sm font-black">
                          {t('wall.noRefsTitle')}
                        </div>
                        <p className="text-xs font-bold opacity-80">
                          {desktopMode
                            ? t('wall.noRefsDesktop')
                            : t('wall.noRefsBrowser')}
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-xl border-[1.5px] border-current/60 bg-[var(--bg-muted)] p-2 max-h-[210px] overflow-y-auto ink-scroll space-y-1.5">
                        {references.map((ref) => {
                          const refName = ref.name || ref.filename;
                          const checked = selectedRefNames.includes(refName);
                          return (
                            <label
                              key={ref.id}
                              className={`flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                                checked
                                  ? 'border-current fill-paper font-black shadow-[1px_1px_0_var(--shadow-ink)]'
                                  : 'border-transparent hover:border-current/30 opacity-75 font-bold'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0 text-xs">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleRefSelection(refName)}
                                  className="sr-only"
                                />
                                <span
                                  className={`w-4 h-4 rounded border-[1.5px] border-current flex items-center justify-center shrink-0 ${
                                    checked ? 'fill-mint' : 'fill-paper'
                                  }`}
                                >
                                  {checked && (
                                    <Check className="w-3 h-3 stroke-[3]" />
                                  )}
                                </span>
                                <span
                                  className="truncate"
                                  title={ref.localPath || ref.sourceUrl || refName}
                                >
                                  {refName}
                                </span>
                              </span>
                              <span className="text-[10px] font-black opacity-70 shrink-0">
                                {ref.source === 'linked'
                                  ? t('wall.refLinkedShort')
                                  : formatFileSize(ref.sizeBytes || ref.size)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-black block">
                      {t('wall.extractStep2')}
                    </label>
                    <input
                      type="text"
                      value={extractFocusPrompt}
                      onChange={(e) => setExtractFocusPrompt(e.target.value)}
                      placeholder={t('wall.extractFocusPlaceholder')}
                      className="w-full rounded-xl border-[1.5px] border-current fill-paper px-3 py-2 text-xs sm:text-[13px] font-bold focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-black opacity-75">
                        {t('wall.extractCountLabel')}
                      </span>
                      {[2, 3, 4].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setExtractMaxCards(n)}
                          className={`px-2.5 py-1 rounded-lg border-[1.5px] border-current text-xs font-black cursor-pointer ${
                            extractMaxCards === n
                              ? 'fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                              : 'fill-paper opacity-75'
                          }`}
                        >
                          {t('wall.extractCountOption', { count: n })}
                        </button>
                      ))}
                    </div>

                    {references.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedRefNames(
                            selectedRefNames.length === references.length
                              ? []
                              : references.map((r) => r.name || r.filename)
                          )
                        }
                        className="text-xs font-black underline cursor-pointer"
                      >
                        {selectedRefNames.length === references.length
                          ? t('wall.clearAll')
                          : t('wall.selectAll')}
                      </button>
                    )}
                  </div>

                  {extractError && (
                    <div className="rounded-xl border-[1.5px] border-current fill-coral px-3 py-2 text-xs font-black">
                      {extractError}
                    </div>
                  )}
                </div>

                {/* Sticky Footer */}
                <div className="px-4 py-3 border-t-2 border-current/15 bg-[var(--bg-surface)] flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onClose}
                    className="ink-btn fill-paper px-3 py-1.5 text-xs font-bold cursor-pointer"
                  >
                    {t('wall.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={extracting || references.length === 0}
                    className="ink-btn fill-lilac px-4 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {extracting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {t('wall.extracting')}
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        {t('wall.extractSubmit')}
                      </>
                    )}
                  </button>
                </div>
              </form>
            ) : activeTab === 'video-companion' ? (
              /* TAB 2: Video Companion (Mounted Local Video or Live Window Capture) */
              <form
                onSubmit={(e) => void handleCreateLocalVideoCard(e)}
                className="flex-1 min-h-0 flex flex-col"
              >
                <div className="flex-1 min-h-0 overflow-y-auto ink-scroll px-4 py-3.5 space-y-3.5">
                  {/* Optional custom card title */}
                  <div className="space-y-1">
                    <label className="text-xs font-black block">
                      {t('wall.videoTitleLabel')}
                    </label>
                    <input
                      type="text"
                      value={videoCardTitle}
                      onChange={(e) => setVideoCardTitle(e.target.value)}
                      placeholder={t('wall.videoTitlePlaceholder')}
                      className="w-full rounded-xl border-[1.5px] border-current fill-paper px-3 py-2 text-xs sm:text-[13px] font-bold focus:outline-none"
                    />
                  </div>

                  {/* Option 1: Mounted Local Video */}
                  <div className="rounded-xl border-2 border-current fill-paper p-3 space-y-2.5 shadow-[2px_2px_0_var(--shadow-ink)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black inline-flex items-center gap-1.5">
                        <FileVideo className="w-4 h-4 shrink-0" />
                        {t('wall.videoStepLocalTitle')}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {desktopMode ? (
                          <button
                            type="button"
                            disabled={linkingLocal}
                            onClick={() => void onPickFiles()}
                            className="px-2 py-1 rounded-lg border border-current fill-cream hover:brightness-95 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                          >
                            <HardDrive className="w-3 h-3" />
                            {t('wall.addFilesShort')}
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={uploadingRef}
                              onClick={onTriggerUpload}
                              className="px-2 py-1 rounded-lg border border-current fill-sky hover:brightness-95 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Paperclip className="w-3 h-3" />
                              {t('wall.uploadShort')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setInlineLinkOpen((v) => !v)}
                              className={`px-2 py-1 rounded-lg border border-current text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                                inlineLinkOpen ? 'fill-coral' : 'fill-cream'
                              }`}
                            >
                              <HardDrive className="w-3 h-3" />
                              {t('wall.linkPathShort')}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {!desktopMode && inlineLinkOpen && (
                      <div className="rounded-xl border-[1.5px] border-current fill-cream p-2 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineLinkPath}
                          onChange={(e) => setInlineLinkPath(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleInlineLinkSubmit();
                            }
                          }}
                          placeholder={t('wall.linkPlaceholder')}
                          className="flex-1 min-w-0 rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={linkingLocal || !inlineLinkPath.trim()}
                          onClick={() => void handleInlineLinkSubmit()}
                          className="ink-btn fill-mint px-2.5 py-1.5 text-xs font-black shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {linkingLocal ? t('wall.linking') : t('wall.linkNow')}
                        </button>
                      </div>
                    )}

                    {videoReferences.length === 0 ? (
                      <div className="rounded-xl border-2 border-dashed border-current/40 fill-cream p-3.5 text-center text-xs font-bold opacity-85">
                        {t('wall.videoNoRefsHint')}
                      </div>
                    ) : (
                      <div className="rounded-xl border-[1.5px] border-current/55 bg-[var(--bg-muted)] p-1.5 max-h-[155px] overflow-y-auto ink-scroll space-y-1">
                        {videoReferences.map((ref) => {
                          const refName = ref.name || ref.filename;
                          const selected = selectedVideoRefName === refName;
                          return (
                            <label
                              key={ref.id}
                              className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                                selected
                                  ? 'border-current fill-lilac font-black shadow-[1px_1px_0_var(--shadow-ink)]'
                                  : 'border-transparent hover:border-current/30 opacity-80 font-bold'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0 text-xs">
                                <input
                                  type="radio"
                                  name="video-companion-source"
                                  checked={selected}
                                  onChange={() => setSelectedVideoRefName(refName)}
                                  className="sr-only"
                                />
                                <span
                                  className={`w-3.5 h-3.5 rounded-full border-[1.5px] border-current flex items-center justify-center shrink-0 ${
                                    selected ? 'fill-mint' : 'fill-paper'
                                  }`}
                                >
                                  {selected && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                                  )}
                                </span>
                                <span
                                  className="truncate"
                                  title={ref.localPath || refName}
                                >
                                  {refName}
                                </span>
                              </span>
                              <span className="text-[10px] font-black opacity-75 shrink-0">
                                {ref.source === 'linked'
                                  ? t('wall.refLinkedShort')
                                  : formatFileSize(ref.sizeBytes || ref.size)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={creatingVideo || !selectedVideoRefName}
                        className="ink-btn fill-lilac px-3.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                      >
                        {creatingVideo ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FileVideo className="w-3.5 h-3.5" />
                        )}
                        {t('wall.videoCreateLocalBtn')}
                      </button>
                    </div>
                  </div>

                  {/* Option 2: 1-Click Live Course Window Capture Companion */}
                  <div className="rounded-xl border-2 border-current fill-mint p-3 flex flex-col gap-2 shadow-[2px_2px_0_var(--shadow-ink)]">
                    <div className="text-xs font-black inline-flex items-center gap-1.5">
                      <Monitor className="w-4 h-4 shrink-0" />
                      {t('wall.videoStepCaptureTitle')}
                    </div>
                    <p className="text-[11.5px] font-bold opacity-85 leading-relaxed m-0">
                      {t('wall.videoStepCaptureDesc')}
                    </p>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={creatingVideo}
                        onClick={() => void handleCreateCaptureVideoCard()}
                        className="ink-btn fill-paper px-3.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Monitor className="w-3.5 h-3.5" />
                        {t('wall.videoCreateCaptureBtn')}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="px-4 py-3 border-t-2 border-current/15 bg-[var(--bg-surface)] flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onClose}
                    className="ink-btn fill-paper px-3 py-1.5 text-xs font-bold cursor-pointer"
                  >
                    {t('wall.cancel')}
                  </button>
                </div>
              </form>
            ) : (
              /* TAB 3: Manual Card Creation */
              <form
                onSubmit={(e) => void handleCreateSubmit(e)}
                className="flex-1 min-h-0 flex flex-col"
              >
                <div className="flex-1 min-h-0 overflow-y-auto ink-scroll px-4 py-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { id: 'markdown', labelKey: 'wall.kindMarkdown' },
                          { id: 'pdf-reader', labelKey: 'wall.kindPdf' },
                          { id: 'interactive-html', labelKey: 'wall.kindHtml' },
                          { id: 'video-companion', labelKey: 'wall.kindVideo' },
                        ] as Array<{
                          id: CardRenderKind;
                          labelKey: WorkbenchMessageKey;
                        }>
                      ).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleKindChange(item.id)}
                          className={`px-2.5 py-1 rounded-lg border-[1.5px] border-current text-xs font-black cursor-pointer ${
                            renderKind === item.id
                              ? 'fill-sky shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                              : 'fill-paper opacity-75'
                          }`}
                        >
                          {t(item.labelKey)}
                        </button>
                      ))}
                    </div>

                    {renderKind === 'interactive-html' && (
                      <button
                        type="button"
                        onClick={() => manualHtmlInputRef.current?.click()}
                        className="px-2.5 py-1 rounded-lg border-[1.5px] border-current fill-mint text-xs font-black inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        {t('wall.importHtmlFileBtn')}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required={renderKind !== 'pdf-reader'}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={t('wall.titlePlaceholder')}
                      className="rounded-xl border-[1.5px] border-current fill-paper px-3 py-2 text-xs sm:text-[13px] font-bold focus:outline-none"
                    />
                    <input
                      type="text"
                      value={tag}
                      onChange={(e) => setTag(e.target.value)}
                      placeholder={t('wall.tagPlaceholder')}
                      className="rounded-xl border-[1.5px] border-current fill-paper px-3 py-2 text-xs sm:text-[13px] font-bold focus:outline-none"
                    />
                  </div>

                  <input
                    type="text"
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder={t('wall.summaryPlaceholder')}
                    className="w-full rounded-xl border-[1.5px] border-current fill-paper px-3 py-2 text-xs sm:text-[13px] font-bold focus:outline-none"
                  />

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="font-black opacity-75">
                        {t('wall.colorLabel')}
                      </span>
                      {ACCENTS.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => setAccent(a.id)}
                          title={t(a.labelKey)}
                          className={`w-5 h-5 rounded-full border-[1.5px] border-current fill-${a.id} cursor-pointer ${
                            accent === a.id
                              ? 'ring-2 ring-current ring-offset-1'
                              : 'opacity-75'
                          }`}
                        />
                      ))}
                    </div>

                    <select
                      value={bentoSpan}
                      onChange={(e) => setBentoSpan(e.target.value as BentoSpan)}
                      aria-label={t('wall.sizeAria')}
                      className="rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-black"
                    >
                      {SPANS.map((s) => (
                        <option key={s.id} value={s.id}>
                          {t(s.labelKey)}
                        </option>
                      ))}
                    </select>

                    <label className="inline-flex items-center gap-1 font-black">
                      <Clock className="w-3.5 h-3.5" />
                      <input
                        type="number"
                        min={1}
                        max={120}
                        value={estimatedMinutes}
                        onChange={(e) =>
                          setEstimatedMinutes(Number(e.target.value))
                        }
                        className="w-14 rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-black"
                      />
                      <span>{t('wall.minUnit')}</span>
                    </label>
                  </div>

                  {renderKind === 'pdf-reader' ? (
                    <div className="rounded-xl border-2 border-current fill-paper p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-black">
                          {t('wall.pdfPickLabel')}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {desktopMode ? (
                            <button
                              type="button"
                              disabled={linkingLocal}
                              onClick={() => void onPickFiles()}
                              className="px-2 py-0.5 rounded-lg border border-current fill-cream text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              <HardDrive className="w-3 h-3" />
                              {t('wall.addFilesShort')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={uploadingRef}
                              onClick={onTriggerUpload}
                              className="px-2 py-0.5 rounded-lg border border-current fill-sky text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Paperclip className="w-3 h-3" />
                              {t('wall.uploadShort')}
                            </button>
                          )}
                        </div>
                      </div>

                      {pdfReferences.length === 0 ? (
                        <div className="rounded-lg border-2 border-dashed border-current/40 fill-cream p-3 text-center text-xs font-bold opacity-85">
                          {t('wall.pdfNoRefsHint')}
                        </div>
                      ) : (
                        <div className="rounded-lg border-[1.5px] border-current/55 bg-[var(--bg-muted)] p-1.5 max-h-[150px] overflow-y-auto ink-scroll space-y-1">
                          {pdfReferences.map((ref) => {
                            const refName = ref.name || ref.filename;
                            const selected = selectedPdfRefName === refName;
                            return (
                              <label
                                key={ref.id}
                                className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                                  selected
                                    ? 'border-current fill-coral font-black'
                                    : 'border-transparent hover:border-current/30 opacity-80 font-bold'
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0 text-xs">
                                  <input
                                    type="radio"
                                    name="pdf-reader-source"
                                    checked={selected}
                                    onChange={() => {
                                      setSelectedPdfRefName(refName);
                                      if (!title.trim()) {
                                        setTitle(stripExt(refName));
                                      }
                                    }}
                                    className="sr-only"
                                  />
                                  <span
                                    className={`w-3.5 h-3.5 rounded-full border-[1.5px] border-current flex items-center justify-center shrink-0 ${
                                      selected ? 'fill-mint' : 'fill-paper'
                                    }`}
                                  >
                                    {selected && (
                                      <span className="w-1.5 h-1.5 rounded-full bg-current" />
                                    )}
                                  </span>
                                  <span className="truncate">{refName}</span>
                                </span>
                                <span className="text-[10px] font-black opacity-75 shrink-0">
                                  {ref.source === 'linked'
                                    ? t('wall.refLinkedShort')
                                    : formatFileSize(ref.sizeBytes || ref.size)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <textarea
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      rows={renderKind === 'interactive-html' ? 7 : 6}
                      placeholder={
                        renderKind === 'interactive-html'
                          ? t('wall.htmlContentPlaceholder')
                          : t('wall.mdContentPlaceholder')
                      }
                      className="w-full rounded-xl border-[1.5px] border-current fill-paper p-3 text-xs font-mono leading-relaxed resize-y focus:outline-none"
                    />
                  )}
                </div>

                {/* Sticky Footer */}
                <div className="px-4 py-3 border-t-2 border-current/15 bg-[var(--bg-surface)] flex items-center justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onClose}
                    className="ink-btn fill-paper px-3 py-1.5 text-xs font-bold cursor-pointer"
                  >
                    {t('wall.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      (renderKind === 'pdf-reader'
                        ? !selectedPdfRefName
                        : !title.trim())
                    }
                    className="ink-btn fill-mint px-4 py-1.5 text-xs font-black disabled:opacity-50 cursor-pointer"
                  >
                    {submitting ? t('wall.saving') : t('wall.createAndOpen')}
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export default CardCreatorModal;
