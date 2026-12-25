import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type {
  AccentToken,
  AppLocale,
  BentoSpan,
  CardRenderKind,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  Check,
  Clock,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  FolderPlus,
  Globe,
  GripVertical,
  HardDrive,
  LayoutGrid,
  Link2,
  Loader2,
  Lock,
  Paperclip,
  Pin,
  Plus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
  Unlink,
  Wand2,
  X,
} from 'lucide-react';
import {
  importPluginUrlReference,
  linkPluginReference,
  listPluginReferences,
  reindexPluginLibrary,
  togglePluginReference,
  unlinkPluginReference,
  uploadReferenceFile,
  type LinkedReferenceItem,
  type ReferenceFileItem,
} from '../../lib/api';
import {
  isDesktopApp,
  pickDesktopFiles,
  pickDesktopFolder,
  revealDesktopPath,
} from '../../lib/desktop';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';
import {
  cycleBentoSpan,
  cycleCardAccent,
  getCardGridSpanClasses,
  getFootprint,
  packCardGridIds,
  rotateBentoSpan,
} from './cardGrid';
import { getCardRendererMeta } from './renderers';
import {
  tWorkbench,
  useWorkbenchI18n,
  type WorkbenchMessageKey,
} from './workbenchI18n';

interface BentoCardWallProps {
  plugin: KnowledgePluginWithCards;
  activeCardId: string | null;
  compareCardId: string | null;
  draggingCardId?: string | null;
  draggingCardPinned?: boolean;
  onSelectCard: (cardId: string) => void;
  onCompareCard?: (cardId: string) => void;
  onOpenAgentMobile?: () => void;
  mobileLayout?: boolean;
}

const REFERENCE_ACCEPT =
  '.pdf,.docx,.xlsx,.csv,.epub,.html,.htm,.md,.txt,.srt,.vtt,.json,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.m4a,.ogg,.flac,.mp4,.avi,.mkv,.mov,.webm';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac']);
const VIDEO_EXTS = new Set(['.mp4', '.avi', '.mkv', '.mov', '.webm']);

function getMediaSourceBadge(
  ref: ReferenceFileItem,
  locale: AppLocale
): { label: string; fill: string } | null {
  const rawName = (ref.ext || ref.name || ref.filename || '').toLowerCase();
  const dotIdx = rawName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? rawName.slice(dotIdx) : '';
  if (IMAGE_EXTS.has(ext)) {
    return { label: tWorkbench(locale, 'wall.media.image'), fill: 'fill-mint' };
  }
  if (AUDIO_EXTS.has(ext)) {
    return { label: tWorkbench(locale, 'wall.media.audio'), fill: 'fill-lilac' };
  }
  if (VIDEO_EXTS.has(ext)) {
    return { label: tWorkbench(locale, 'wall.media.video'), fill: 'fill-coral' };
  }
  return null;
}

function notifyRefsChanged(pluginId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('learningos:refs-changed', { detail: { pluginId } })
  );
}

function getWebSourceBadge(
  ref: ReferenceFileItem,
  locale: AppLocale
): { label: string; fill: string } | null {
  if (ref.sourceKind === 'github') {
    return { label: '[GitHub]', fill: 'fill-lilac' };
  }
  if (ref.sourceKind === 'llms-txt') {
    return { label: '[llms.txt]', fill: 'fill-mint' };
  }
  if (ref.sourceKind === 'webpage' || ref.source === 'web') {
    return { label: tWorkbench(locale, 'wall.web.webpage'), fill: 'fill-sky' };
  }
  return null;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function extractHtmlCardMetadata(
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
    const parsedTitle = doc.querySelector('title')?.textContent?.replace(/\s+/g, ' ').trim();
    const h1Text = doc.querySelector('h1, h2')?.textContent?.replace(/\s+/g, ' ').trim();
    const metaDesc = doc
      .querySelector('meta[name="description"]')
      ?.getAttribute('content')
      ?.replace(/\s+/g, ' ')
      .trim();

    const title = parsedTitle || h1Text || fallbackTitle;
    const summary =
      metaDesc ||
      (h1Text && h1Text !== title ? h1Text : fallbackSummary);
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

function getKindBadge(kind: CardRenderKind, locale: AppLocale) {
  const meta = getCardRendererMeta(kind, locale);
  return {
    label: meta.shortLabel,
    Icon: meta.icon,
    badgeFill: kind === 'markdown' ? 'fill-paper' : meta.badgeFill,
  };
}

function isCardDueNow(card: KnowledgeCard): boolean {
  if (!card.fsrs?.due) return false;
  const dueTs = Date.parse(card.fsrs.due);
  if (Number.isNaN(dueTs)) return false;
  return dueTs <= Date.now();
}

interface BentoCardTileProps {
  card: KnowledgeCard;
  isActive: boolean;
  isComparing: boolean;
  isAnyDragging: boolean;
  draggingCardPinned: boolean;
  confirmDelete: boolean;
  mobileLayout: boolean;
  onSelect: () => void;
  onCompare?: () => void;
  onCycleSpan: () => void;
  onRotateSpan: () => void;
  onCycleAccent: () => void;
  onTogglePin: () => void;
  onDeleteClick: () => void;
}

function BentoCardTile({
  card,
  isActive,
  isComparing,
  isAnyDragging,
  draggingCardPinned,
  confirmDelete,
  mobileLayout,
  onSelect,
  onCompare,
  onCycleSpan,
  onRotateSpan,
  onCycleAccent,
  onTogglePin,
  onDeleteClick,
}: BentoCardTileProps) {
  const { locale, t } = useWorkbenchI18n();
  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({
    id: card.id,
    data: { card },
  });

  const { setNodeRef: setDropRef, isOver: isOverSlot } = useDroppable({
    id: `slot:${card.id}`,
    data: { cardId: card.id },
  });

  const setCombinedRef = useCallback(
    (node: HTMLDivElement | null) => {
      setDragRef(node);
      setDropRef(node);
    },
    [setDragRef, setDropRef]
  );

  const { label: kindLabel, Icon: KindIcon, badgeFill } = getKindBadge(
    card.renderKind,
    locale
  );
  const dueNow = isCardDueNow(card);
  const isPinned = Boolean(card.pinned);
  const footprint = getFootprint(card.bentoSpan);
  const spanClasses = getCardGridSpanClasses(card.bentoSpan);
  const showSwapOverlay =
    isAnyDragging && isOverSlot && !isDragging && !isPinned && !draggingCardPinned;
  const showLockedOverlay =
    isAnyDragging && isOverSlot && !isDragging && (isPinned || draggingCardPinned);

  const stopDrag = (e: React.PointerEvent | React.MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      ref={setCombinedRef}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`${spanClasses} ink-card fill-${card.accent} p-2 flex flex-col justify-between gap-1.5 text-left select-none relative hover:z-10 group cursor-grab active:cursor-grabbing ${
        isDragging ? 'opacity-30 border-dashed scale-[0.98]' : ''
      } ${
        showSwapOverlay
          ? 'ring-[2.5px] ring-current ring-offset-1 scale-[1.01]'
          : showLockedOverlay
            ? 'ring-2 ring-dashed ring-current opacity-95'
            : isActive
              ? 'ring-2 ring-current ring-offset-1'
              : isComparing
                ? 'ring-2 ring-dashed ring-current'
                : ''
      }`}
    >
      {/* Top Row: Non-Overlapping Meta <-> Action Swap Slot (zero shift even on 1×1 / 1×2 cards) */}
      <div className="min-h-[24px] flex items-center min-w-0">
        {mobileLayout ? (
          <div className="flex items-center justify-between gap-1 w-full min-w-0">
            {!confirmDelete && (
              <span
                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border-[1.5px] border-current text-[10px] font-black leading-none shrink-0 ${badgeFill}`}
              >
                <KindIcon className="w-2.5 h-2.5 shrink-0" />
                {kindLabel}
              </span>
            )}
            <div
              onPointerDown={stopDrag}
              onClick={stopDrag}
              className="flex items-center justify-end gap-1 ml-auto shrink-0"
            >
              <button
                type="button"
                onClick={onTogglePin}
                title={isPinned ? t('wall.tile.unpinTitle') : t('wall.tile.pinTitle')}
                aria-label={isPinned ? t('wall.tile.unpinAria') : t('wall.tile.pinAria')}
                className={`p-0.5 rounded border cursor-pointer ${
                  isPinned
                    ? 'border-current bg-[var(--ink)] text-[var(--bg-surface)]'
                    : 'border-current/55 fill-paper'
                }`}
              >
                <Pin className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={onCycleSpan}
                title={t('wall.tile.cycleSpanMobileTitle', { size: footprint.label })}
                className="px-1 py-0.5 rounded border border-current/60 fill-paper font-mono text-[9px] font-black leading-none cursor-pointer"
              >
                {footprint.label}
              </button>
              {isPinned ? (
                <span
                  title={t('wall.tile.pinnedDeleteTitle')}
                  aria-label={t('wall.tile.lockedAria')}
                  className="p-0.5 rounded border border-current/45 fill-paper opacity-75 inline-flex items-center justify-center"
                >
                  <Lock className="w-2.5 h-2.5" />
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onDeleteClick}
                  title={
                    confirmDelete
                      ? t('wall.tile.confirmDeleteTitle')
                      : t('wall.tile.deleteTitle')
                  }
                  aria-label={
                    confirmDelete
                      ? t('wall.tile.confirmDeleteAria')
                      : t('wall.tile.deleteTitle')
                  }
                  className={`rounded border border-current font-black leading-none inline-flex items-center gap-0.5 cursor-pointer ${
                    confirmDelete
                      ? 'px-1.5 py-0.5 bg-[#C82829] text-white border-[#1E1D1B] text-[9px]'
                      : 'p-0.5 fill-paper hover:bg-[var(--fill-coral)]'
                  }`}
                >
                  {confirmDelete ? (
                    <span>{t('wall.tile.confirmDeleteLabel')}</span>
                  ) : (
                    <Trash2 className="w-2.5 h-2.5" />
                  )}
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Idle Meta View (swaps cleanly out on hover / confirmDelete) */}
            <div
              className={`${
                confirmDelete ? 'hidden' : 'flex group-hover:hidden group-focus-within:hidden'
              } items-center justify-between gap-1 w-full min-w-0`}
            >
              <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                <span
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border-[1.5px] border-current text-[10px] font-black leading-none shrink-0 ${badgeFill}`}
                >
                  <KindIcon className="w-2.5 h-2.5 shrink-0" />
                  {kindLabel}
                </span>
                <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold opacity-75 truncate">
                  <Clock className="w-2.5 h-2.5 shrink-0" />
                  {card.estimatedMinutes}m
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isPinned && (
                  <span
                    title={t('wall.tile.pinned')}
                    className="p-0.5 rounded border border-current bg-[var(--ink)] text-[var(--bg-surface)] inline-flex items-center justify-center"
                  >
                    <Pin className="w-2.5 h-2.5" />
                  </span>
                )}
                <span className="px-1 py-0.5 rounded border border-current/55 fill-paper font-mono text-[9px] font-black leading-none opacity-85">
                  {footprint.label}
                </span>
              </div>
            </div>

            {/* Hover / Focus / Confirm-Delete Control Strip (occupies the exact same 24px header slot) */}
            <div
              onPointerDown={stopDrag}
              onClick={stopDrag}
              className={`${
                confirmDelete ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'
              } items-center justify-between gap-1 w-full min-w-0`}
            >
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={onTogglePin}
                  title={isPinned ? t('wall.tile.unpinTitle') : t('wall.tile.pinTitle')}
                  aria-label={isPinned ? t('wall.tile.unpinAria') : t('wall.tile.pinAria')}
                  className={`p-0.5 rounded border cursor-pointer ${
                    isPinned
                      ? 'border-current bg-[var(--ink)] text-[var(--bg-surface)] shadow-[1px_1px_0_var(--shadow-ink)]'
                      : 'border-current/55 fill-paper hover:bg-[var(--fill-cream)]'
                  }`}
                >
                  <Pin className="w-2.5 h-2.5" />
                </button>

                <button
                  type="button"
                  onClick={onCycleSpan}
                  title={t('wall.tile.cycleSpanTitle', { size: footprint.label })}
                  className="px-1 py-0.5 rounded border border-current/60 fill-paper hover:bg-[var(--fill-cream)] font-mono text-[9px] font-black leading-none cursor-pointer"
                >
                  {footprint.label}
                </button>

                <button
                  type="button"
                  onClick={onRotateSpan}
                  title={t('wall.tile.rotateTitle')}
                  aria-label={t('wall.tile.rotateAria')}
                  className="p-0.5 rounded border border-current/55 fill-paper hover:bg-[var(--fill-sky)] cursor-pointer"
                >
                  <RotateCw className="w-2.5 h-2.5" />
                </button>

                <button
                  type="button"
                  onClick={onCycleAccent}
                  title={t('wall.tile.accentTitle')}
                  aria-label={t('wall.tile.accentTitle')}
                  className={`w-3.5 h-3.5 rounded-full border-[1.5px] border-current fill-${card.accent} cursor-pointer`}
                />
              </div>

              {isPinned ? (
                <span
                  title={t('wall.tile.pinnedDeleteTitle')}
                  aria-label={t('wall.tile.lockedAria')}
                  className="p-0.5 rounded border border-current/45 fill-paper opacity-75 inline-flex items-center justify-center shrink-0"
                >
                  <Lock className="w-2.5 h-2.5" />
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onDeleteClick}
                  title={
                    confirmDelete
                      ? t('wall.tile.confirmDeleteTitle')
                      : t('wall.tile.deleteTitle')
                  }
                  aria-label={
                    confirmDelete
                      ? t('wall.tile.confirmDeleteAria')
                      : t('wall.tile.deleteTitle')
                  }
                  className={`rounded border border-current font-black leading-none inline-flex items-center gap-0.5 cursor-pointer shrink-0 ${
                    confirmDelete
                      ? 'px-1.5 py-0.5 bg-[#C82829] text-white border-[#1E1D1B] text-[9px]'
                      : 'p-0.5 fill-paper hover:bg-[var(--fill-coral)]'
                  }`}
                >
                  {confirmDelete ? (
                    <span>{t('wall.tile.confirmDeleteLabel')}</span>
                  ) : (
                    <Trash2 className="w-2.5 h-2.5" />
                  )}
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Middle: Heavy Bold Title + Summary (scales nicely for 1×1, 2×1, 1×2, 2×2) */}
      <div className="min-w-0 flex-1 flex flex-col justify-center overflow-hidden">
        <div
          className={`font-black tracking-[-0.015em] leading-snug ${
            card.bentoSpan === 'feature'
              ? 'text-sm sm:text-[15px] line-clamp-3'
              : 'text-[12.5px] sm:text-[13px] line-clamp-2'
          }`}
        >
          {card.title}
        </div>
        {card.summary && (
          <p
            className={`text-[10.5px] font-semibold opacity-80 leading-snug mt-0.5 ${
              card.bentoSpan === 'feature'
                ? 'line-clamp-5'
                : card.bentoSpan === 'tall'
                  ? 'line-clamp-5'
                  : card.bentoSpan === 'wide'
                    ? 'line-clamp-2'
                    : 'line-clamp-1'
            }`}
          >
            {card.summary}
          </p>
        )}
      </div>

      {/* Bottom Row: Tag + Status / Quick Compare + Drag Grip */}
      <div className="flex items-center justify-between gap-1 pt-0.5 min-w-0">
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-[10px] font-extrabold opacity-75 truncate">
            #{card.tag || t('wall.tile.defaultTag')}
          </span>
          {dueNow && (
            <span
              className="w-2 h-2 rounded-full border border-current fill-coral shrink-0"
              title={t('wall.tile.dueTooltip')}
            />
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isPinned && (
            <span className="px-1.5 py-0.5 rounded border border-current bg-[var(--ink)] text-[var(--bg-surface)] text-[9px] font-black leading-none inline-flex items-center gap-0.5">
              <Pin className="w-2 h-2" />
              {t('wall.tile.pinned')}
            </span>
          )}
          {isActive && (
            <span className="px-1.5 py-0.5 rounded border border-current fill-paper text-[9px] font-black leading-none">
              {t('wall.tile.active')}
            </span>
          )}
          {isComparing && (
            <span className="px-1.5 py-0.5 rounded border border-current fill-lilac text-[9px] font-black leading-none">
              {t('wall.tile.comparing')}
            </span>
          )}
          {!isActive && onCompare && (
            <button
              type="button"
              onPointerDown={stopDrag}
              onClick={(e) => {
                e.stopPropagation();
                onCompare();
              }}
              title={t('wall.tile.compareTitle')}
              className="p-0.5 rounded-md border border-current/50 fill-paper hover:bg-[var(--fill-lilac)] opacity-80 group-hover:opacity-100 transition-all cursor-pointer"
            >
              <Link2 className="w-2.5 h-2.5" />
            </button>
          )}
          {!mobileLayout && (
            <GripVertical
              className="w-3 h-3 opacity-35 group-hover:opacity-90 transition-opacity"
              aria-hidden="true"
            />
          )}
        </div>
      </div>

      {/* Drag-to-Swap Hover Highlight Overlay (or Locked Notice if Pinned) */}
      {showSwapOverlay && (
        <div
          style={{
            backgroundColor: 'color-mix(in srgb, var(--fill-cream) 82%, transparent)',
          }}
          className="pointer-events-none absolute inset-0 z-10 border-2 border-dashed border-current rounded-[11px] flex items-center justify-center"
        >
          <span className="px-2 py-1 rounded-lg border-2 border-current fill-paper text-[11px] font-black shadow-[2px_2px_0_var(--shadow-ink)]">
            {t('wall.tile.dropSwap')}
          </span>
        </div>
      )}
      {showLockedOverlay && (
        <div
          style={{
            backgroundColor: 'color-mix(in srgb, var(--bg-muted) 84%, transparent)',
          }}
          className="pointer-events-none absolute inset-0 z-10 border-2 border-dashed border-current rounded-[11px] flex items-center justify-center"
        >
          <span className="px-2 py-1 rounded-lg border-2 border-current fill-paper text-[11px] font-black inline-flex items-center gap-1 shadow-[2px_2px_0_var(--shadow-ink)]">
            <Lock className="w-3 h-3 shrink-0" />
            {isPinned ? t('wall.tile.pinned') : t('wall.tile.pinnedLocked')}
          </span>
        </div>
      )}
    </div>
  );
}

export function BentoCardWall({
  plugin,
  activeCardId,
  compareCardId,
  draggingCardId = null,
  draggingCardPinned = false,
  onSelectCard,
  onCompareCard,
  onOpenAgentMobile,
  mobileLayout = false,
}: BentoCardWallProps) {
  const { locale, t } = useWorkbenchI18n();
  const desktopMode = useMemo(() => isDesktopApp(), []);

  const refFileInputRef = useRef<HTMLInputElement | null>(null);
  const htmlCardInputRef = useRef<HTMLInputElement | null>(null);
  const manualHtmlInputRef = useRef<HTMLInputElement | null>(null);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const packToastTimerRef = useRef<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<'ai-extract' | 'manual'>('ai-extract');
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [urlPopoverOpen, setUrlPopoverOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlKind, setUrlKind] = useState<'auto' | 'webpage' | 'llms-txt' | 'github'>('auto');
  const [importingUrl, setImportingUrl] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [togglingRefName, setTogglingRefName] = useState<string | null>(null);
  const [localPathInput, setLocalPathInput] = useState('');
  const [linkingLocal, setLinkingLocal] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const [importingHtml, setImportingHtml] = useState(false);

  // Card grid state: inline 2-click delete confirmation + auto-pack toast
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [packing, setPacking] = useState(false);
  const [packToast, setPackToast] = useState<string | null>(null);

  // Tab 1: AI Reference Extraction State
  const [selectedRefNames, setSelectedRefNames] = useState<string[]>([]);
  const [extractFocusPrompt, setExtractFocusPrompt] = useState('');
  const [extractMaxCards, setExtractMaxCards] = useState<number>(3);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Tab 2: Manual Card State
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('');
  const [summary, setSummary] = useState('');
  const [renderKind, setRenderKind] = useState<CardRenderKind>('markdown');
  const [accent, setAccent] = useState<AccentToken>(plugin.accent || 'cream');
  const [bentoSpan, setBentoSpan] = useState<BentoSpan>('square');
  const [estimatedMinutes, setEstimatedMinutes] = useState(5);
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [references, setReferences] = useState<ReferenceFileItem[]>([]);
  const [linkedRefs, setLinkedRefs] = useState<LinkedReferenceItem[]>([]);
  const [uploadingRef, setUploadingRef] = useState(false);
  const [refNotice, setRefNotice] = useState<string | null>(null);

  const addCard = useOSStore((s) => s.addCard);
  const updateCard = useOSStore((s) => s.updateCard);
  const removeCard = useOSStore((s) => s.removeCard);
  const reorderCards = useOSStore((s) => s.reorderCards);
  const extractCardsFromReferences = useOSStore((s) => s.extractCardsFromReferences);
  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const streamingCardId = useOSStore((s) => s.streamingCardId);

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
      if (packToastTimerRef.current !== null) {
        window.clearTimeout(packToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRefNotice(null);
    setExtractError(null);
    setConfirmDeleteId(null);
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (!cancelled) {
          setReferences(res.files);
          setLinkedRefs(res.links);
          setSelectedRefNames(res.files.slice(0, 6).map((f) => f.name || f.filename));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReferences([]);
          setLinkedRefs([]);
          setSelectedRefNames([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [plugin.id]);

  const sortedCards = useMemo(
    () => [...plugin.cards].sort((a, b) => a.order - b.order),
    [plugin.cards]
  );

  const handleCardDeleteClick = async (card: KnowledgeCard) => {
    if (confirmDeleteId === card.id) {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
        deleteTimerRef.current = null;
      }
      setConfirmDeleteId(null);
      await removeCard(plugin.id, card.id);
      return;
    }

    setConfirmDeleteId(card.id);
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
    }
    deleteTimerRef.current = window.setTimeout(() => {
      setConfirmDeleteId((curr) => (curr === card.id ? null : curr));
    }, 3000);
  };

  const handleAutoPackGrid = async () => {
    if (packing || sortedCards.length <= 1) return;
    setPacking(true);
    try {
      const containerW = gridContainerRef.current?.clientWidth ?? 420;
      const cols = !mobileLayout && containerW >= 380 ? 3 : 2;
      const packedIds = packCardGridIds(sortedCards, cols);
      await reorderCards(plugin.id, packedIds);

      setPackToast(t('wall.packToast'));
      if (packToastTimerRef.current !== null) {
        window.clearTimeout(packToastTimerRef.current);
      }
      packToastTimerRef.current = window.setTimeout(() => {
        setPackToast(null);
      }, 2200);
    } finally {
      setPacking(false);
    }
  };

  const mountLocalPaths = async (paths: string[]) => {
    const cleaned = paths
      .map((p) => p.trim().replace(/^["']|["']$/g, ''))
      .filter((p) => p.length > 0);
    if (cleaned.length === 0 || linkingLocal) return;

    setLinkingLocal(true);
    setRefNotice(null);
    setExtractError(null);
    try {
      let lastRes: Awaited<ReturnType<typeof linkPluginReference>> | null = null;
      const mountedLabels: string[] = [];
      for (const localPath of cleaned) {
        lastRes = await linkPluginReference(plugin.id, localPath);
        mountedLabels.push(lastRes.link.label);
      }
      if (lastRes) {
        setReferences(lastRes.files);
        setLinkedRefs(lastRes.links);
        notifyRefsChanged(plugin.id);
        const allNames = lastRes.files.map((f) => f.name || f.filename);
        setSelectedRefNames((prev) => {
          const merged = new Set(prev.filter((n) => allNames.includes(n)));
          for (const n of allNames.slice(0, 8)) {
            merged.add(n);
          }
          return Array.from(merged);
        });
        setRefNotice(
          mountedLabels.length === 1
            ? t('wall.linkedOne', { label: mountedLabels[0] })
            : t('wall.linkedMany', { count: mountedLabels.length })
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t('wall.linkFailedFallback');
      setRefNotice(t('wall.linkFailed', { error: msg }));
      setExtractError(msg);
    } finally {
      setLinkingLocal(false);
    }
  };

  const handleDesktopPickFiles = async () => {
    const picked = await pickDesktopFiles();
    if (picked.length > 0) {
      await mountLocalPaths(picked);
    }
  };

  const handleDesktopPickFolder = async () => {
    const folder = await pickDesktopFolder();
    if (folder) {
      await mountLocalPaths([folder]);
    }
  };

  const handleImportHtmlCard = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingHtml(true);
    setRefNotice(null);
    try {
      const htmlText = await file.text();
      const meta = extractHtmlCardMetadata(htmlText, file.name, locale);
      const created = await addCard(plugin.id, {
        title: meta.title,
        tag: t('wall.interactiveTag'),
        summary: meta.summary,
        renderKind: 'interactive-html',
        content: htmlText,
        accent: 'mint',
        bentoSpan: 'feature',
        estimatedMinutes: 15,
      });
      if (created) {
        onSelectCard(created.id);
        setRefNotice(t('wall.htmlImported', { title: created.title }));
      }
    } catch (err) {
      setRefNotice(
        err instanceof Error
          ? t('wall.htmlImportFailedReason', { error: err.message })
          : t('wall.htmlImportFailed')
      );
    } finally {
      setImportingHtml(false);
    }
  };

  const handleManualHtmlFill = async (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const handleLinkLocalReferenceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = localPathInput.trim().replace(/^["']|["']$/g, '');
    if (!cleaned || linkingLocal) return;
    await mountLocalPaths([cleaned]);
    setLocalPathInput('');
    setLinkPopoverOpen(false);
  };

  const handleUnlinkReference = async (link: LinkedReferenceItem) => {
    if (unlinkingId) return;
    setUnlinkingId(link.id);
    setRefNotice(null);
    try {
      const res = await unlinkPluginReference(plugin.id, link.id);
      setReferences(res.files);
      setLinkedRefs(res.links);
      notifyRefsChanged(plugin.id);
      const validNames = new Set(res.files.map((f) => f.name || f.filename));
      setSelectedRefNames((prev) => prev.filter((name) => validNames.has(name)));
      setRefNotice(t('wall.unlinked', { label: link.label }));
    } catch (err) {
      setRefNotice(
        err instanceof Error
          ? t('wall.unlinkFailedReason', { error: err.message })
          : t('wall.unlinkFailed')
      );
    } finally {
      setUnlinkingId(null);
    }
  };

  const handleUploadReferences = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    setUploadingRef(true);
    setRefNotice(null);
    setExtractError(null);
    try {
      const uploaded: ReferenceFileItem[] = [];
      for (const file of files) {
        const item = await uploadReferenceFile(plugin.id, file);
        uploaded.push(item);
      }
      const refreshed = await listPluginReferences(plugin.id).catch(() => null);
      if (refreshed) {
        setReferences(refreshed.files);
        setLinkedRefs(refreshed.links);
      } else {
        setReferences((prev) => {
          const existingIds = new Set(uploaded.map((u) => u.id));
          return [...uploaded, ...prev.filter((item) => !existingIds.has(item.id))];
        });
      }
      notifyRefsChanged(plugin.id);
      setSelectedRefNames((prev) => {
        const merged = new Set(prev);
        for (const u of uploaded) {
          merged.add(u.name || u.filename);
        }
        return Array.from(merged);
      });
      setRefNotice(
        uploaded.length === 1
          ? t('wall.uploadedOne', { name: uploaded[0].filename })
          : t('wall.uploadedMany', { count: uploaded.length })
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t('wall.uploadFailedFallback');
      setRefNotice(t('wall.uploadFailed', { error: msg }));
      setExtractError(msg);
    } finally {
      setUploadingRef(false);
    }
  };

  const handleImportUrlReference = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed || importingUrl) return;

    setImportingUrl(true);
    setRefNotice(null);
    setExtractError(null);
    try {
      const res = await importPluginUrlReference(plugin.id, {
        url: trimmed,
        kind: urlKind,
      });
      if (res.files.length > 0) {
        setReferences(res.files);
        setLinkedRefs(res.links);
      } else {
        const refreshed = await listPluginReferences(plugin.id).catch(() => null);
        if (refreshed) {
          setReferences(refreshed.files);
          setLinkedRefs(refreshed.links);
        }
      }
      const newName = res.file?.name || res.file?.filename;
      if (newName) {
        setSelectedRefNames((prev) =>
          prev.includes(newName) ? prev : [newName, ...prev]
        );
      }
      notifyRefsChanged(plugin.id);
      setUrlInput('');
      setUrlPopoverOpen(false);
      setRefNotice(t('wall.urlSaved', { name: newName || trimmed }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t('wall.urlFailedFallback');
      setRefNotice(t('wall.urlFailed', { error: msg }));
      setExtractError(msg);
    } finally {
      setImportingUrl(false);
    }
  };

  const handleToggleSourceEnabled = async (ref: ReferenceFileItem) => {
    const refName = ref.name || ref.filename;
    if (!refName || togglingRefName === refName) return;
    const nextEnabled = ref.enabled === false;
    setTogglingRefName(refName);

    // Optimistic toggle
    setReferences((prev) =>
      prev.map((item) =>
        (item.name || item.filename) === refName
          ? { ...item, enabled: nextEnabled }
          : item
      )
    );
    try {
      const res = await togglePluginReference(plugin.id, refName, nextEnabled);
      if (res.files.length > 0) {
        setReferences(res.files);
        setLinkedRefs(res.links);
      }
      notifyRefsChanged(plugin.id);
    } catch (err) {
      setRefNotice(
        err instanceof Error
          ? t('wall.toggleFailedReason', { error: err.message })
          : t('wall.toggleFailed')
      );
      const refreshed = await listPluginReferences(plugin.id).catch(() => null);
      if (refreshed) {
        setReferences(refreshed.files);
        setLinkedRefs(refreshed.links);
      }
    } finally {
      setTogglingRefName(null);
    }
  };

  const handleReindexLibrary = async () => {
    if (reindexing || references.length === 0) return;
    setReindexing(true);
    setRefNotice(null);
    try {
      const res = await reindexPluginLibrary(plugin.id);
      const sourceText =
        typeof res.sourceCount === 'number'
          ? t('wall.sourceCount', { count: res.sourceCount })
          : t('wall.allSources');
      const chunkText =
        typeof res.chunkCount === 'number'
          ? t('wall.chunkCount', { count: res.chunkCount })
          : '';
      setRefNotice(
        t('wall.reindexed', { sources: sourceText, chunks: chunkText })
      );
    } catch (err) {
      setRefNotice(
        err instanceof Error
          ? t('wall.reindexFailedReason', { error: err.message })
          : t('wall.reindexFailed')
      );
    } finally {
      setReindexing(false);
    }
  };

  const toggleRefSelection = (refName: string) => {
    setSelectedRefNames((prev) =>
      prev.includes(refName) ? prev.filter((n) => n !== refName) : [...prev, refName]
    );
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
    setRefNotice(null);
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
      if (res.cards?.[0]?.id) {
        onSelectCard(res.cards[0].id);
      }
      setExtractFocusPrompt('');
      setCreateOpen(false);
      setRefNotice(
        t('wall.extractedSuccess', {
          cards: createdCount,
          plans:
            planCount > 0 ? t('wall.extractPlanSuffix', { count: planCount }) : '',
          offline: res.offlineMode ? t('wall.extractOfflineSuffix') : '',
        })
      );
    } catch (err) {
      setExtractError(
        err instanceof Error ? err.message : t('wall.extractFailed')
      );
    } finally {
      setExtracting(false);
    }
  };

  const handleAskAgentToDigestRefs = () => {
    if (references.length === 0 || streamingCardId !== null) return;
    const names = references
      .slice(0, 5)
      .map((r) => t('wall.digestQuote', { name: r.name || r.filename }))
      .join(t('wall.digestSep'));
    const more =
      references.length > 5
        ? t('wall.digestMore', { count: references.length })
        : '';
    void sendAgentMessage({
      message: t('wall.digestPrompt', { names, more }),
      mode: 'explain',
    });
    onOpenAgentMobile?.();
  };

  const handleKindChange = (nextKind: CardRenderKind) => {
    setRenderKind(nextKind);
    if (nextKind === 'interactive-html' && !content.trim()) {
      setContent(t('wall.htmlStarter'));
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const created = await addCard(plugin.id, {
        title: title.trim(),
        tag: tag.trim() || t('wall.newCardTag'),
        summary:
          summary.trim() ||
          t('wall.defaultCardSummary', { title: title.trim() }),
        renderKind,
        accent,
        bentoSpan,
        estimatedMinutes: Math.max(1, Number(estimatedMinutes) || 5),
        content:
          content.trim() ||
          (renderKind === 'interactive-html'
            ? t('wall.htmlStarter')
            : t('wall.defaultMdContent', { title: title.trim() })),
      });
      if (created) {
        setTitle('');
        setSummary('');
        setContent('');
        setCreateOpen(false);
        onSelectCard(created.id);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openCreatorPanel = (tab: 'ai-extract' | 'manual' = 'ai-extract') => {
    setCreateTab(tab);
    setCreateOpen(true);
    setLinkPopoverOpen(false);
    setUrlPopoverOpen(false);
    setExtractError(null);
  };

  const enabledRefCount = references.filter((r) => r.enabled !== false).length;

  return (
    <div className="flex flex-col h-full min-h-0 gap-2">
      {/* Hidden File Inputs */}
      <input
        ref={htmlCardInputRef}
        type="file"
        accept=".html,.htm"
        onChange={(e) => void handleImportHtmlCard(e)}
        className="hidden"
      />
      <input
        ref={refFileInputRef}
        type="file"
        multiple
        accept={REFERENCE_ACCEPT}
        onChange={(e) => void handleUploadReferences(e)}
        className="hidden"
      />
      <input
        ref={manualHtmlInputRef}
        type="file"
        accept=".html,.htm"
        onChange={(e) => void handleManualHtmlFill(e)}
        className="hidden"
      />

      {/* Compact Bento Wall Top Bar + Auto-Pack + Quick Import/Link Ribbon */}
      <div className="ink-box fill-paper px-2.5 py-2 shrink-0">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <PluginIcon kind={plugin.icon} className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-black tracking-tight truncate">
                  {plugin.name}
                </span>
                <span className="px-1.5 py-0.5 rounded-full border border-current/60 fill-cream text-[10px] font-black shrink-0">
                  {t('wall.cardsCount', { count: sortedCards.length })}
                </span>
                {packToast && (
                  <span className="px-1.5 py-0.5 rounded-full border border-current fill-mint text-[10px] font-black shrink-0">
                    {packToast}
                  </span>
                )}
              </div>
              <div className="text-[10px] font-bold opacity-70 truncate">
                {mobileLayout ? t('wall.hintMobile') : t('wall.hintDesktop')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {sortedCards.length > 1 && (
              <button
                type="button"
                disabled={packing}
                onClick={() => void handleAutoPackGrid()}
                title={t('wall.autoPackTitle')}
                className="ink-btn fill-cream px-2 py-1.5 text-[11px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {packing ? t('wall.packing') : t('wall.autoPack')}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (createOpen) {
                  setCreateOpen(false);
                } else {
                  openCreatorPanel('ai-extract');
                }
              }}
              className={`ink-btn px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                createOpen ? 'fill-coral' : 'fill-mint'
              }`}
            >
              {createOpen ? (
                <>
                  <X className="w-3.5 h-3.5" />
                  {t('wall.close')}
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  {t('wall.addCards')}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Slim Action Ribbon: Desktop Native Pickers OR Browser Upload/Path + HTML Live Card */}
        <div className="mt-2 pt-1.5 border-t border-dashed border-current/25 flex flex-wrap items-center gap-1.5">
          {desktopMode ? (
            <>
              <button
                type="button"
                disabled={linkingLocal}
                onClick={() => void handleDesktopPickFiles()}
                title={t('wall.pickFilesTitle')}
                className="ink-btn fill-cream px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <HardDrive className="w-3 h-3 shrink-0" />
                {linkingLocal ? t('wall.linking') : t('wall.pickFiles')}
              </button>
              <button
                type="button"
                disabled={linkingLocal}
                onClick={() => void handleDesktopPickFolder()}
                title={t('wall.pickFolderTitle')}
                className="ink-btn fill-sky px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderPlus className="w-3 h-3 shrink-0" />
                {t('wall.pickFolder')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setLinkPopoverOpen((v) => !v);
                  setUrlPopoverOpen(false);
                  setCreateOpen(false);
                }}
                title={t('wall.linkPathTitle')}
                className={`ink-btn px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                  linkPopoverOpen ? 'fill-coral' : 'fill-cream'
                }`}
              >
                <HardDrive className="w-3 h-3 shrink-0" />
                {t('wall.linkPath')}
              </button>

              <button
                type="button"
                disabled={uploadingRef}
                onClick={() => refFileInputRef.current?.click()}
                title={t('wall.uploadTitle')}
                className="ink-btn fill-sky px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <Paperclip className="w-3 h-3 shrink-0" />
                {uploadingRef ? t('wall.uploading') : t('wall.upload')}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setUrlPopoverOpen((v) => !v);
              setLinkPopoverOpen(false);
              setCreateOpen(false);
            }}
            title={t('wall.importUrlTitle')}
            className={`ink-btn px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
              urlPopoverOpen ? 'fill-coral' : 'fill-lilac'
            }`}
          >
            <Globe className="w-3 h-3 shrink-0" />
            {t('wall.importUrl')}
          </button>

          <button
            type="button"
            disabled={importingHtml}
            onClick={() => htmlCardInputRef.current?.click()}
            title={t('wall.importHtmlTitle')}
            className="ink-btn fill-mint px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <FileCode2 className="w-3 h-3 shrink-0" />
            {importingHtml ? t('wall.importing') : t('wall.importHtml')}
          </button>
        </div>
      </div>

      {/* Inline URL / GitHub Popover */}
      {urlPopoverOpen && (
        <form
          onSubmit={(e) => void handleImportUrlReference(e)}
          className="ink-box fill-lilac p-2.5 flex flex-col gap-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              {t('wall.urlPopoverTitle')}
            </span>
            <button
              type="button"
              onClick={() => setUrlPopoverOpen(false)}
              aria-label={t('wall.closeUrlPopoverAria')}
              className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'auto', label: t('wall.urlKindAuto') },
                { id: 'webpage', label: t('wall.urlKindWebpage') },
                { id: 'llms-txt', label: 'llms.txt' },
                { id: 'github', label: 'GitHub' },
              ] as Array<{
                id: 'auto' | 'webpage' | 'llms-txt' | 'github';
                label: string;
              }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setUrlKind(opt.id)}
                className={`px-2 py-0.5 rounded-md border-[1.5px] border-current text-[10px] font-black cursor-pointer ${
                  urlKind === opt.id ? 'fill-cream' : 'fill-paper opacity-75'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="url"
              required
              autoFocus
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t('wall.urlPlaceholder')}
              className="flex-1 min-w-0 rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none"
            />
            <button
              type="submit"
              disabled={importingUrl || !urlInput.trim()}
              className="ink-btn fill-mint px-3 py-1.5 text-xs font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              {importingUrl ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {t('wall.fetching')}
                </>
              ) : (
                t('wall.fetchImport')
              )}
            </button>
          </div>
        </form>
      )}

      {/* Inline Browser-Mode Local Path Popover */}
      {linkPopoverOpen && (
        <form
          onSubmit={(e) => void handleLinkLocalReferenceSubmit(e)}
          className="ink-box fill-cream p-2.5 flex flex-col gap-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              {t('wall.linkPopoverTitle')}
            </span>
            <button
              type="button"
              onClick={() => setLinkPopoverOpen(false)}
              aria-label={t('wall.closeLinkPopoverAria')}
              className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              required
              autoFocus
              value={localPathInput}
              onChange={(e) => setLocalPathInput(e.target.value)}
              placeholder={t('wall.linkPlaceholder')}
              className="flex-1 min-w-0 rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none"
            />
            <button
              type="submit"
              disabled={linkingLocal || !localPathInput.trim()}
              className="ink-btn fill-mint px-3 py-1.5 text-xs font-black shrink-0 cursor-pointer"
            >
              {linkingLocal ? t('wall.linking') : t('wall.linkNow')}
            </button>
          </div>

          <div className="text-[10px] font-bold opacity-80 leading-snug">
            {t('wall.linkNotice')}
          </div>
        </form>
      )}

      {/* 2-Tab Card Creator Panel (Tab 1: AI Reference Extraction | Tab 2: Manual Creation) */}
      {createOpen && (
        <div className="ink-box fill-paper p-2.5 flex flex-col gap-2 shrink-0 max-h-[64%] overflow-y-auto ink-scroll">
          {/* Tab Switcher */}
          <div className="flex items-center gap-1.5 border-b-2 border-current/20 pb-2">
            <button
              type="button"
              onClick={() => setCreateTab('ai-extract')}
              className={`flex-1 py-1.5 px-2 rounded-xl border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer ${
                createTab === 'ai-extract'
                  ? 'fill-lilac shadow-[2px_2px_0_var(--shadow-ink)]'
                  : 'fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5 shrink-0" />
              {t('wall.tabAiExtract')}
            </button>
            <button
              type="button"
              onClick={() => setCreateTab('manual')}
              className={`py-1.5 px-2.5 rounded-xl border-[1.5px] border-current text-xs font-black inline-flex items-center justify-center gap-1 transition-all cursor-pointer shrink-0 ${
                createTab === 'manual'
                  ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                  : 'fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              {t('wall.tabManual')}
            </button>
          </div>

          {createTab === 'ai-extract' ? (
            /* TAB 1: AI Extract Native Manga Cards From References */
            <form
              onSubmit={(e) => void handleExtractCardsSubmit(e)}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black">
                  {t('wall.extractStep1', {
                    selected: selectedRefNames.length,
                    total: references.length,
                  })}
                </span>
                <div className="flex items-center gap-1">
                  {desktopMode ? (
                    <>
                      <button
                        type="button"
                        disabled={linkingLocal}
                        onClick={() => void handleDesktopPickFiles()}
                        className="px-1.5 py-0.5 rounded-md border border-current fill-cream text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <HardDrive className="w-2.5 h-2.5" />
                        {t('wall.addFilesShort')}
                      </button>
                      <button
                        type="button"
                        disabled={linkingLocal}
                        onClick={() => void handleDesktopPickFolder()}
                        className="px-1.5 py-0.5 rounded-md border border-current fill-sky text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <FolderPlus className="w-2.5 h-2.5" />
                        {t('wall.addFolderShort')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={uploadingRef}
                        onClick={() => refFileInputRef.current?.click()}
                        className="px-1.5 py-0.5 rounded-md border border-current fill-sky text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <Paperclip className="w-2.5 h-2.5" />
                        {t('wall.uploadShort')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setLinkPopoverOpen((v) => !v)}
                        className="px-1.5 py-0.5 rounded-md border border-current fill-cream text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <HardDrive className="w-2.5 h-2.5" />
                        {t('wall.linkPathShort')}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {references.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-current/45 fill-cream p-3 text-center space-y-1.5">
                  <div className="text-xs font-black">{t('wall.noRefsTitle')}</div>
                  <p className="text-[11px] font-bold opacity-80">
                    {desktopMode
                      ? t('wall.noRefsDesktop')
                      : t('wall.noRefsBrowser')}
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border-[1.5px] border-current/60 bg-[var(--bg-muted)] p-1.5 max-h-[118px] overflow-y-auto ink-scroll space-y-1">
                  {references.map((ref) => {
                    const refName = ref.name || ref.filename;
                    const checked = selectedRefNames.includes(refName);
                    return (
                      <label
                        key={ref.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1 rounded-lg border cursor-pointer transition-colors ${
                          checked
                            ? 'border-current fill-paper font-black'
                            : 'border-transparent hover:border-current/30 opacity-75 font-bold'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0 text-[11px]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRefSelection(refName)}
                            className="sr-only"
                          />
                          <span
                            className={`w-3.5 h-3.5 rounded border-[1.5px] border-current flex items-center justify-center shrink-0 ${
                              checked ? 'fill-mint' : 'fill-paper'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </span>
                          <span className="truncate" title={ref.localPath || refName}>
                            {refName}
                          </span>
                        </span>
                        <span className="text-[9px] font-black opacity-70 shrink-0">
                          {ref.source === 'linked'
                            ? t('wall.refLinkedShort')
                            : formatFileSize(ref.sizeBytes || ref.size)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-black block">
                  {t('wall.extractStep2')}
                </label>
                <input
                  type="text"
                  value={extractFocusPrompt}
                  onChange={(e) => setExtractFocusPrompt(e.target.value)}
                  placeholder={t('wall.extractFocusPlaceholder')}
                  className="w-full rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-bold focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1">
                  <span className="font-black opacity-75">
                    {t('wall.extractCountLabel')}
                  </span>
                  {[2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setExtractMaxCards(n)}
                      className={`px-2 py-0.5 rounded-md border-[1.5px] border-current text-[11px] font-black cursor-pointer ${
                        extractMaxCards === n ? 'fill-cream' : 'fill-paper opacity-70'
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
                    className="text-[11px] font-black underline cursor-pointer"
                  >
                    {selectedRefNames.length === references.length
                      ? t('wall.clearAll')
                      : t('wall.selectAll')}
                  </button>
                )}
              </div>

              {extractError && (
                <div className="rounded-lg border-[1.5px] border-current fill-coral px-2.5 py-1.5 text-[11px] font-black">
                  {extractError}
                </div>
              )}

              <div className="flex items-center justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="ink-btn fill-paper px-2.5 py-1.5 text-xs font-bold cursor-pointer"
                >
                  {t('wall.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={extracting || references.length === 0}
                  className="ink-btn fill-lilac px-3 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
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
          ) : (
            /* TAB 2: Manual Card Creation (Markdown / Interactive HTML / Video Companion) */
            <form
              onSubmit={(e) => void handleCreateSubmit(e)}
              className="flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'markdown', labelKey: 'wall.kindMarkdown' },
                      { id: 'interactive-html', labelKey: 'wall.kindHtml' },
                      { id: 'video-companion', labelKey: 'wall.kindVideo' },
                    ] as Array<{ id: CardRenderKind; labelKey: WorkbenchMessageKey }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleKindChange(item.id)}
                      className={`px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[10px] font-black cursor-pointer ${
                        renderKind === item.id ? 'fill-sky' : 'fill-paper opacity-70'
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
                    className="px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-mint text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <FileCode2 className="w-3 h-3" />
                    {t('wall.importHtmlFileBtn')}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('wall.titlePlaceholder')}
                  className="col-span-2 sm:col-span-1 rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
                />
                <input
                  type="text"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder={t('wall.tagPlaceholder')}
                  className="col-span-2 sm:col-span-1 rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
                />
              </div>

              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder={t('wall.summaryPlaceholder')}
                className="w-full rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
              />

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <div className="flex items-center gap-1">
                  <span className="font-black opacity-75">{t('wall.colorLabel')}</span>
                  {ACCENTS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setAccent(a.id)}
                      title={t(a.labelKey)}
                      className={`w-5 h-5 rounded-full border-[1.5px] border-current fill-${a.id} cursor-pointer ${
                        accent === a.id ? 'ring-2 ring-current ring-offset-1' : 'opacity-75'
                      }`}
                    />
                  ))}
                </div>

                <select
                  value={bentoSpan}
                  onChange={(e) => setBentoSpan(e.target.value as BentoSpan)}
                  aria-label={t('wall.sizeAria')}
                  className="rounded-lg border-[1.5px] border-current fill-paper px-1.5 py-0.5 text-[11px] font-black"
                >
                  {SPANS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {t(s.labelKey)}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-1 font-black">
                  <Clock className="w-3 h-3" />
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={estimatedMinutes}
                    onChange={(e) => setEstimatedMinutes(Number(e.target.value))}
                    className="w-12 rounded-lg border-[1.5px] border-current fill-paper px-1.5 py-0.5 text-[11px] font-black"
                  />
                  <span>{t('wall.minUnit')}</span>
                </label>
              </div>

              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={renderKind === 'interactive-html' ? 5 : 4}
                placeholder={
                  renderKind === 'interactive-html'
                    ? t('wall.htmlContentPlaceholder')
                    : t('wall.mdContentPlaceholder')
                }
                className="w-full rounded-lg border-[1.5px] border-current fill-paper p-2 text-xs font-mono leading-relaxed resize-y focus:outline-none"
              />

              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="ink-btn fill-paper px-2.5 py-1 text-xs font-bold cursor-pointer"
                >
                  {t('wall.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={submitting || !title.trim()}
                  className="ink-btn fill-mint px-3 py-1 text-xs font-black disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? t('wall.saving') : t('wall.createAndOpen')}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Multi-Source Reference Library Strip (Per-Source Checkboxes + Web Badges + Reindex) */}
      {(linkedRefs.length > 0 || references.length > 0 || refNotice) && (
        <div className="rounded-xl border-2 border-current fill-paper px-2.5 py-2 space-y-1.5 shrink-0 shadow-[2px_2px_0_var(--shadow-ink)]">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] font-black inline-flex items-center gap-1 shrink-0">
                <FileText className="w-3.5 h-3.5 shrink-0" />
                {t('wall.refLibTitle')}
              </span>
              {references.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full border border-current text-[10px] font-black leading-none shrink-0 ${
                    enabledRefCount > 0 ? 'fill-mint' : 'fill-paper opacity-70'
                  }`}
                >
                  {t('wall.refLibActive', {
                    enabled: enabledRefCount,
                    total: references.length,
                  })}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {references.length > 0 && (
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={() => void handleReindexLibrary()}
                  title={t('wall.reindexTitle')}
                  className="px-1.5 py-0.5 rounded-md border border-current/70 fill-paper hover:bg-[var(--fill-sky)] text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${reindexing ? 'animate-spin' : ''}`} />
                  {reindexing ? t('wall.indexing') : t('wall.reindex')}
                </button>
              )}
            </div>
          </div>

          {refNotice && (
            <div className="text-[10.5px] font-bold em-blue truncate">
              {refNotice}
            </div>
          )}

          {/* Linked Local Files / Directories with Safe Unlink + Desktop Reveal */}
          {linkedRefs.length > 0 && (
            <div className="flex flex-col gap-1 max-h-[84px] overflow-y-auto ink-scroll">
              {linkedRefs.map((link) => (
                <div
                  key={link.id}
                  title={link.localPath}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border-[1.5px] border-current fill-cream text-[11px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {link.kind === 'directory' ? (
                      <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <HardDrive className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="font-black truncate">{link.label}</span>
                    <span className="px-1.5 py-0.5 rounded border border-current/60 fill-mint text-[9px] font-black leading-none shrink-0">
                      {t('wall.localZeroCopyBadge')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {desktopMode && (
                      <button
                        type="button"
                        onClick={() => void revealDesktopPath(link.localPath)}
                        title={t('wall.revealTitle')}
                        aria-label={t('wall.revealAria')}
                        className="p-1 rounded-md border border-current/60 fill-paper hover:bg-[var(--fill-sky)] cursor-pointer"
                      >
                        <ExternalLink className="w-2.5 h-2.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={unlinkingId === link.id}
                      onClick={() => void handleUnlinkReference(link)}
                      title={t('wall.unlinkTitle')}
                      className="px-1.5 py-0.5 rounded-md border border-current/60 fill-paper hover:bg-[var(--fill-coral)] text-[10px] font-black inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                    >
                      <Unlink className="w-2.5 h-2.5" />
                      {unlinkingId === link.id
                        ? t('wall.unlinking')
                        : t('wall.unlink')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Per-Source Enable/Disable Checkboxes + Source Type Badges */}
          {references.length > 0 && (
            <>
              <div className="flex flex-col gap-1 max-h-[108px] overflow-y-auto ink-scroll pr-0.5">
                {references.slice(0, 12).map((ref) => {
                  const refName = ref.name || ref.filename;
                  const isEnabled = ref.enabled !== false;
                  const webBadge = getWebSourceBadge(ref, locale);
                  const mediaBadge = getMediaSourceBadge(ref, locale);
                  return (
                    <label
                      key={ref.id}
                      title={ref.sourceUrl || ref.localPath || refName}
                      className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border cursor-pointer transition-all text-[10.5px] ${
                        isEnabled
                          ? 'border-current/60 fill-paper font-black'
                          : 'border-dashed border-current/35 bg-[var(--bg-muted)] opacity-55 font-bold'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isEnabled}
                          disabled={togglingRefName === refName}
                          onChange={() => void handleToggleSourceEnabled(ref)}
                          className="sr-only"
                        />
                        <span
                          className={`w-3.5 h-3.5 rounded border-[1.5px] border-current flex items-center justify-center shrink-0 ${
                            isEnabled ? 'fill-mint' : 'fill-paper'
                          }`}
                        >
                          {isEnabled && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                        <span className={`truncate ${isEnabled ? '' : 'line-through'}`}>
                          {refName}
                        </span>
                      </span>

                      <span className="flex items-center gap-1 shrink-0">
                        {mediaBadge && (
                          <span
                            className={`px-1 py-0.5 rounded border border-current/55 text-[9px] font-black leading-none ${mediaBadge.fill}`}
                          >
                            {mediaBadge.label}
                          </span>
                        )}
                        {webBadge ? (
                          <span
                            className={`px-1 py-0.5 rounded border border-current/55 text-[9px] font-black leading-none ${webBadge.fill}`}
                          >
                            {webBadge.label}
                          </span>
                        ) : ref.source === 'linked' ? (
                          <span className="px-1 py-0.5 rounded border border-current/45 fill-cream text-[9px] font-black leading-none">
                            {t('wall.localBadge')}
                          </span>
                        ) : (
                          <span className="text-[9px] font-bold opacity-65">
                            {formatFileSize(ref.sizeBytes || ref.size)}
                          </span>
                        )}
                      </span>
                    </label>
                  );
                })}
                {references.length > 12 && (
                  <div className="text-[10px] font-black opacity-70 px-1">
                    {t('wall.moreRefs', { count: references.length - 12 })}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openCreatorPanel('ai-extract')}
                  className="ink-btn fill-lilac flex-1 py-1.5 px-2 text-xs font-black inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5 shrink-0" />
                  {t('wall.extractBtn')}
                </button>
                <button
                  type="button"
                  disabled={streamingCardId !== null}
                  onClick={handleAskAgentToDigestRefs}
                  title={t('wall.askAgentRefsTitle')}
                  className="ink-btn fill-cream py-1.5 px-2.5 text-xs font-black inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  {streamingCardId !== null
                    ? t('wall.readingRefs')
                    : t('wall.askAgent')}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Resizable Dense Card Grid (1×1 / 2×1 / 1×2 / 2×2 Slots) */}
      <div
        ref={gridContainerRef}
        style={{
          backgroundColor: 'color-mix(in srgb, var(--bg-muted) 52%, transparent)',
          backgroundImage:
            'radial-gradient(var(--dot-color) 1.2px, transparent 1.2px)',
          backgroundSize: '16px 16px',
        }}
        className="@container flex-1 overflow-y-auto ink-scroll rounded-xl border-2 border-dashed border-current/25 pt-3 pl-3 pr-3.5 pb-3.5 min-h-0"
      >
        {sortedCards.length === 0 ? (
          <div className="ink-box fill-paper p-6 text-center space-y-2">
            <div className="text-sm font-black">{t('wall.emptyCards')}</div>
            <button
              type="button"
              onClick={() => openCreatorPanel(references.length > 0 ? 'ai-extract' : 'manual')}
              className="ink-btn fill-mint px-3 py-1.5 text-xs font-black cursor-pointer"
            >
              {t('wall.createFirstCard')}
            </button>
          </div>
        ) : (
          <div
            className={`grid gap-2.5 grid-flow-dense ${
              mobileLayout
                ? 'grid-cols-2 auto-rows-[116px]'
                : 'grid-cols-2 @[380px]:grid-cols-3 auto-rows-[124px]'
            }`}
          >
            {sortedCards.map((card) => (
              <BentoCardTile
                key={card.id}
                card={card}
                isActive={card.id === activeCardId}
                isComparing={card.id === compareCardId}
                isAnyDragging={Boolean(draggingCardId)}
                draggingCardPinned={draggingCardPinned}
                confirmDelete={confirmDeleteId === card.id}
                mobileLayout={mobileLayout}
                onSelect={() => onSelectCard(card.id)}
                onCompare={onCompareCard ? () => onCompareCard(card.id) : undefined}
                onCycleSpan={() =>
                  void updateCard(plugin.id, card.id, {
                    bentoSpan: cycleBentoSpan(card.bentoSpan),
                  })
                }
                onRotateSpan={() =>
                  void updateCard(plugin.id, card.id, {
                    bentoSpan: rotateBentoSpan(card.bentoSpan),
                  })
                }
                onCycleAccent={() =>
                  void updateCard(plugin.id, card.id, {
                    accent: cycleCardAccent(card.accent),
                  })
                }
                onTogglePin={() => {
                  const nextPinned = !card.pinned;
                  if (nextPinned && confirmDeleteId === card.id) {
                    setConfirmDeleteId(null);
                  }
                  void updateCard(plugin.id, card.id, { pinned: nextPinned });
                }}
                onDeleteClick={() => void handleCardDeleteClick(card)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default BentoCardWall;
