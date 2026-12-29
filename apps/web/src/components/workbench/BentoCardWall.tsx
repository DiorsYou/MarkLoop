import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type {
  AppLocale,
  CardRenderKind,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  FileCode2,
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
  RotateCcw,
  RotateCw,
  Trash2,
  Upload,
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
import {
  BACK_PRIORITY,
  MobileBottomSheet,
  useBackHandler,
} from '../../mobile';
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
import {
  CardCreatorModal,
  extractHtmlCardMetadata,
  type CardCreatorTab,
} from './CardCreatorModal';
import { ReferenceLibraryPanel } from './ReferenceLibraryPanel';
import { getCardRendererMeta } from './renderers';
import { useWorkbenchI18n } from './workbenchI18n';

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
  '.pdf,.docx,.xlsx,.pptx,.csv,.epub,.html,.htm,.md,.txt,.srt,.vtt,.json,.yaml,.yml,.toml,.xml,.sql,.log,.ipynb,.tex,.bib,.py,.ts,.tsx,.js,.jsx,.c,.h,.cpp,.rs,.go,.java,.r,.m,.sh,.ps1,.svg,.png,.jpg,.jpeg,.webp,.gif,.mp3,.wav,.m4a,.ogg,.flac,.mp4,.avi,.mkv,.mov,.webm';

function formatDeletedRelativeTime(
  deletedAt: string | undefined,
  t: ReturnType<typeof useWorkbenchI18n>['t']
): string {
  if (!deletedAt) return t('wall.trash.deletedJustNow');
  const ms = Date.parse(deletedAt);
  if (Number.isNaN(ms)) return t('wall.trash.deletedJustNow');
  const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (diffMin < 1) return t('wall.trash.deletedJustNow');
  if (diffMin < 60) return t('wall.trash.deletedMinsAgo', { mins: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t('wall.trash.deletedHoursAgo', { hours: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  return t('wall.trash.deletedDaysAgo', { days: diffDays });
}

function CardTrashDropZone({
  draggingCardPinned,
}: {
  draggingCardPinned: boolean;
}) {
  const { t } = useWorkbenchI18n();
  const { setNodeRef, isOver } = useDroppable({
    id: 'card-trash-dropzone',
    disabled: draggingCardPinned,
  });

  return (
    <div
      ref={setNodeRef}
      data-testid="card-trash-dropzone"
      className={`shrink-0 rounded-xl border-2 px-3 py-2 flex items-center justify-center gap-2 text-xs font-black transition-[background-color,border-color,color,transform] select-none ${
        draggingCardPinned
          ? 'border-dashed border-current/45 bg-[var(--bg-muted)] text-[var(--ink-muted)]'
          : isOver
            ? 'border-solid border-[#1E1D1B] bg-[#C82829] text-white shadow-[3px_3px_0_var(--shadow-ink)] scale-[1.01]'
            : 'border-dashed border-[#C82829] fill-coral text-[#8F1D1D]'
      }`}
    >
      {draggingCardPinned ? (
        <>
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{t('wall.trash.dropZonePinnedLocked')}</span>
        </>
      ) : (
        <>
          <Trash2 className="w-4 h-4 shrink-0" />
          <span className="truncate">{t('wall.trash.dropZoneLabel')}</span>
        </>
      )}
    </div>
  );
}

function notifyRefsChanged(pluginId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('learningos:refs-changed', { detail: { pluginId } })
  );
}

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
  const isNarrow = footprint.w === 1;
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
      className={`${spanClasses} ink-card fill-${card.accent} p-2 flex flex-col justify-between gap-1 text-left select-none relative overflow-hidden hover:z-10 group cursor-grab active:cursor-grabbing ${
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
      <div className="min-h-[24px] shrink-0 flex items-center min-w-0">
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
              <div className="flex items-center gap-1 min-w-0">
                <span
                  className={`inline-flex items-center gap-0.5 rounded-md border-[1.5px] border-current font-black leading-none shrink-0 ${
                    isNarrow ? 'px-1 py-0.5 text-[9.5px]' : 'px-1.5 py-0.5 text-[10px]'
                  } ${badgeFill}`}
                >
                  <KindIcon className="w-2.5 h-2.5 shrink-0" />
                  {kindLabel}
                </span>
                <span
                  className={`inline-flex items-center gap-0.5 font-extrabold opacity-75 whitespace-nowrap shrink-0 ${
                    isNarrow ? 'text-[9.5px]' : 'text-[10px]'
                  }`}
                >
                  {!isNarrow && <Clock className="w-2.5 h-2.5 shrink-0" />}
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
                <span className="px-1 py-0.5 rounded border border-current/55 fill-paper font-mono text-[9px] font-black leading-none opacity-85 shrink-0">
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

      {/* Middle: Heavy Bold Title + Summary (scales nicely for 1×1, 2×1, 1×2, 2×2 without vertical clipping) */}
      <div className="min-w-0 min-h-0 flex-1 flex flex-col justify-start pt-0.5 overflow-hidden">
        <div
          className={`font-black tracking-[-0.015em] leading-[1.3] ${
            card.bentoSpan === 'feature'
              ? 'text-[13.5px] sm:text-[14.5px] line-clamp-3'
              : 'text-[12.5px] sm:text-[13px] line-clamp-2'
          }`}
        >
          {card.title}
        </div>
        {card.summary && (
          <p
            className={`text-[10.5px] font-semibold opacity-80 leading-[1.35] mt-1 ${
              card.bentoSpan === 'feature'
                ? 'line-clamp-4'
                : card.bentoSpan === 'tall'
                  ? 'line-clamp-4'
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
      <div className="shrink-0 flex items-center justify-between gap-1 pt-0.5 min-w-0">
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
              className="p-0.5 rounded-md border border-current/50 fill-paper hover:bg-[var(--fill-lilac)] opacity-80 group-hover:opacity-100 transition-[background-color,opacity] cursor-pointer"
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
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const packToastTimerRef = useRef<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<CardCreatorTab>('ai-extract');
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const [refPanelExpanded, setRefPanelExpanded] = useState(false);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [urlPopoverOpen, setUrlPopoverOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlKind, setUrlKind] = useState<'auto' | 'webpage' | 'llms-txt' | 'github'>('auto');
  const [importingUrl, setImportingUrl] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [togglingRefName, setTogglingRefName] = useState<string | null>(null);
  const [deletingRefName, setDeletingRefName] = useState<string | null>(null);
  const [localPathInput, setLocalPathInput] = useState('');
  const [linkingLocal, setLinkingLocal] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const [importingHtml, setImportingHtml] = useState(false);

  // Card grid state: Trash drawer + auto-pack toast
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [packing, setPacking] = useState(false);
  const [packToast, setPackToast] = useState<string | null>(null);

  const [references, setReferences] = useState<ReferenceFileItem[]>([]);
  const [linkedRefs, setLinkedRefs] = useState<LinkedReferenceItem[]>([]);
  const [uploadingRef, setUploadingRef] = useState(false);
  const [refNotice, setRefNotice] = useState<string | null>(null);

  const runtimeCapabilities = useOSStore((s) => s.runtimeCapabilities);
  const trashedCardsByPlugin = useOSStore((s) => s.trashedCardsByPlugin);
  const loadTrashedCards = useOSStore((s) => s.loadTrashedCards);
  const trashCard = useOSStore((s) => s.trashCard);
  const restoreCard = useOSStore((s) => s.restoreCard);
  const permanentlyDeleteCard = useOSStore((s) => s.permanentlyDeleteCard);
  const emptyTrash = useOSStore((s) => s.emptyTrash);
  const deleteReferenceFile = useOSStore((s) => s.deleteReferenceFile);
  const addCard = useOSStore((s) => s.addCard);
  const updateCard = useOSStore((s) => s.updateCard);
  const reorderCards = useOSStore((s) => s.reorderCards);
  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const referencesRevision = useOSStore((s) => s.referencesRevision);

  const canMountLocalDir = runtimeCapabilities.canMountLocalDir;
  const trashedCards = trashedCardsByPlugin[plugin.id] ?? [];

  // Unified hardware/gesture back handlers for modals & inline popovers inside BentoCardWall
  useBackHandler(BACK_PRIORITY.MODAL, createOpen, () => setCreateOpen(false));
  useBackHandler(BACK_PRIORITY.POPOVER, importMenuOpen, () =>
    setImportMenuOpen(false),
  );
  useBackHandler(BACK_PRIORITY.MODAL, !mobileLayout && trashOpen, () =>
    setTrashOpen(false),
  );
  useBackHandler(BACK_PRIORITY.POPOVER, !mobileLayout && urlPopoverOpen, () =>
    setUrlPopoverOpen(false),
  );
  useBackHandler(
    BACK_PRIORITY.POPOVER,
    !mobileLayout && linkPopoverOpen && canMountLocalDir,
    () => setLinkPopoverOpen(false),
  );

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
    setConfirmDeleteId(null);
    setTrashOpen(false);
    setConfirmPurgeId(null);
    setConfirmEmptyTrash(false);
    setImportMenuOpen(false);
    setRefPanelExpanded(false);
    void loadTrashedCards(plugin.id);
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (!cancelled) {
          setReferences(res.files);
          setLinkedRefs(res.links);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReferences([]);
          setLinkedRefs([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [plugin.id, loadTrashedCards]);

  // Live refresh reference library whenever AI imports a web URL or links a local source
  useEffect(() => {
    if (referencesRevision === 0) return;
    let cancelled = false;
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (!cancelled) {
          setReferences(res.files);
          setLinkedRefs(res.links);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [plugin.id, referencesRevision]);

  const sortedCards = useMemo(
    () => [...plugin.cards].sort((a, b) => a.order - b.order),
    [plugin.cards]
  );

  // Safe & reversible Apple-style soft-delete into Trash Bin (with 6s Undo toast)
  const handleCardDeleteClick = async (card: KnowledgeCard) => {
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    setConfirmDeleteId(null);
    await trashCard(plugin.id, card.id);
  };

  const handleDeleteReference = async (ref: ReferenceFileItem) => {
    const refName = ref.name || ref.filename;
    if (!refName || deletingRefName === refName) return;
    setDeletingRefName(refName);
    setRefNotice(null);
    try {
      await deleteReferenceFile(plugin.id, refName);
      setReferences((prev) =>
        prev.filter((item) => (item.name || item.filename) !== refName)
      );
      notifyRefsChanged(plugin.id);
      setRefNotice(t('wall.refDeletedNotice', { name: refName }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRefNotice(t('wall.refDeleteFailed', { error: msg }));
    } finally {
      setDeletingRefName(null);
    }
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
        setRefNotice(
          mountedLabels.length === 1
            ? t('wall.linkedOne', { label: mountedLabels[0] })
            : t('wall.linkedMany', { count: mountedLabels.length })
        );
        if (!createOpen) {
          setRefPanelExpanded(true);
        }
        setImportMenuOpen(false);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t('wall.linkFailedFallback');
      setRefNotice(t('wall.linkFailed', { error: msg }));
      throw err;
    } finally {
      setLinkingLocal(false);
    }
  };

  const handleDesktopPickFiles = async () => {
    const picked = await pickDesktopFiles();
    if (picked.length > 0) {
      await mountLocalPaths(picked).catch(() => undefined);
    }
  };

  const handleDesktopPickFolder = async () => {
    const folder = await pickDesktopFolder();
    if (folder) {
      await mountLocalPaths([folder]).catch(() => undefined);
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

  const handleLinkLocalReferenceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = localPathInput.trim().replace(/^["']|["']$/g, '');
    if (!cleaned || linkingLocal) return;
    try {
      await mountLocalPaths([cleaned]);
      setLocalPathInput('');
      setLinkPopoverOpen(false);
    } catch {
      // Notice already reported by mountLocalPaths
    }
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
      setRefNotice(
        uploaded.length === 1
          ? t('wall.uploadedOne', { name: uploaded[0].filename })
          : t('wall.uploadedMany', { count: uploaded.length })
      );
      if (!createOpen) {
        setRefPanelExpanded(true);
      }
      setImportMenuOpen(false);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t('wall.uploadFailedFallback');
      setRefNotice(t('wall.uploadFailed', { error: msg }));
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
      notifyRefsChanged(plugin.id);
      setUrlInput('');
      setUrlPopoverOpen(false);
      setImportMenuOpen(false);
      setRefPanelExpanded(true);
      setRefNotice(t('wall.urlSaved', { name: newName || trimmed }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : t('wall.urlFailedFallback');
      setRefNotice(t('wall.urlFailed', { error: msg }));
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

  const handleOpenVideoCompanion = async (ref: ReferenceFileItem) => {
    const refName = ref.name || ref.filename;
    if (!refName) return;
    const existing = plugin.cards.find(
      (c) =>
        c.renderKind === 'video-companion' &&
        c.videoMeta?.sourceRefName === refName
    );
    if (existing) {
      onSelectCard(existing.id);
      setRefNotice(t('wall.videoCardOpenedNotice', { title: existing.title }));
      return;
    }
    const dot = refName.lastIndexOf('.');
    const baseTitle = dot > 0 ? refName.slice(0, dot) : refName;
    const created = await addCard(plugin.id, {
      title: baseTitle,
      tag: t('wall.videoTag'),
      summary: t('wall.videoLocalDefaultSummary', { name: refName }),
      renderKind: 'video-companion',
      content: '',
      accent: 'lilac',
      bentoSpan: 'feature',
      estimatedMinutes: 30,
      videoMeta: {
        sourceRefName: refName,
        notes: [],
      },
    });
    if (created) {
      onSelectCard(created.id);
      setRefNotice(t('wall.videoCardCreatedNotice', { name: refName }));
    }
  };

  const handleOpenPdfReader = async (ref: ReferenceFileItem) => {
    const refName = ref.name || ref.filename;
    if (!refName) return;
    const existing = plugin.cards.find(
      (c) =>
        c.renderKind === 'pdf-reader' &&
        c.pdfMeta?.sourceRefName === refName
    );
    if (existing) {
      onSelectCard(existing.id);
      setRefNotice(t('wall.pdfCardOpenedNotice', { title: existing.title }));
      return;
    }
    const dot = refName.lastIndexOf('.');
    const baseTitle = dot > 0 ? refName.slice(0, dot) : refName;
    const created = await addCard(plugin.id, {
      title: baseTitle,
      tag: t('wall.pdfTag'),
      summary: t('wall.pdfDefaultSummary', { name: refName }),
      renderKind: 'pdf-reader',
      content: '',
      accent: 'coral',
      bentoSpan: 'feature',
      estimatedMinutes: 25,
      pdfMeta: {
        sourceRefName: refName,
        lastPage: 1,
      },
    });
    if (created) {
      onSelectCard(created.id);
      setRefNotice(t('wall.pdfCardCreatedNotice', { name: refName }));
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

  const openCreatorModal = (tab: CardCreatorTab = 'ai-extract') => {
    setCreateTab(tab);
    setCreateOpen(true);
    setImportMenuOpen(false);
    setLinkPopoverOpen(false);
    setUrlPopoverOpen(false);
  };

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 gap-2">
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

      {/* Compact Bento Wall Top Bar + Auto-Pack + Quick Import/Link Ribbon */}
      <div className="ink-box fill-paper px-2.5 py-2 shrink-0 min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1 basis-[150px]">
            <PluginIcon kind={plugin.icon} className="w-7 h-7 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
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

          <div className="flex flex-wrap items-center gap-1 min-w-0 ml-auto">
            <button
              type="button"
              onClick={() => {
                setImportMenuOpen((v) => !v);
                setCreateOpen(false);
                setLinkPopoverOpen(false);
                setUrlPopoverOpen(false);
              }}
              title={t('wall.importToggleTitle')}
              className={`ink-btn px-2 py-1.5 text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                importMenuOpen ? 'fill-coral' : 'fill-paper'
              }`}
            >
              <Upload className="w-3 h-3 shrink-0" />
              <span>{t('wall.importToggle')}</span>
              {importMenuOpen ? (
                <ChevronUp className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 shrink-0" />
              )}
            </button>

            {sortedCards.length > 1 && (
              <button
                type="button"
                disabled={packing}
                onClick={() => void handleAutoPackGrid()}
                title={t('wall.autoPackTitle')}
                className="ink-btn fill-cream px-2 py-1.5 text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {packing ? t('wall.packing') : t('wall.autoPack')}
                </span>
              </button>
            )}

            <button
              type="button"
              data-testid="wall-trash-btn"
              onClick={() => {
                setTrashOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    setConfirmPurgeId(null);
                    setConfirmEmptyTrash(false);
                    void loadTrashedCards(plugin.id);
                  }
                  return next;
                });
              }}
              title={t('wall.trash.btnTitle')}
              className={`ink-btn px-2 py-1.5 text-[11px] font-black inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${
                trashOpen ? 'fill-coral' : 'fill-paper'
              }`}
            >
              <Trash2 className="w-3 h-3 shrink-0" />
              <span className="hidden sm:inline">{t('wall.trash.btn')}</span>
              {trashedCards.length > 0 && (
                <span className="px-1 rounded-full border border-current fill-cream text-[9.5px] font-mono font-black leading-tight">
                  {trashedCards.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openCreatorModal('ai-extract')}
              className="ink-btn fill-mint px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              {t('wall.addCards')}
            </button>
          </div>
        </div>

        {/* Collapsible Import Ribbon (hidden by default so header stays 1 clean ~52px row) */}
        {importMenuOpen && (
          <div className="mt-2 pt-1.5 border-t border-dashed border-current/25 flex flex-wrap items-center gap-1.5">
            {desktopMode && canMountLocalDir ? (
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
                {canMountLocalDir && (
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
                )}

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
              onClick={() => {
                setImportMenuOpen(false);
                htmlCardInputRef.current?.click();
              }}
              title={t('wall.importHtmlTitle')}
              className="ink-btn fill-mint px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
            >
              <FileCode2 className="w-3 h-3 shrink-0" />
              {importingHtml ? t('wall.importing') : t('wall.importHtml')}
            </button>
          </div>
        )}
      </div>

      {/* Inline URL / GitHub Popover (Desktop inline; Mobile bottom sheet) */}
      {!mobileLayout && urlPopoverOpen && (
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

      {mobileLayout && (
        <MobileBottomSheet
          open={urlPopoverOpen}
          onClose={() => setUrlPopoverOpen(false)}
          testId="wall-url-import-sheet"
          initialSnap="half"
          title={
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Globe className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('wall.urlPopoverTitle')}</span>
            </span>
          }
        >
          <form
            onSubmit={(e) => void handleImportUrlReference(e)}
            className="flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center gap-1.5">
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
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg border-[1.5px] border-current text-xs font-black cursor-pointer touch-manipulation ${
                    urlKind === opt.id ? 'fill-cream' : 'fill-paper opacity-75'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <input
              type="url"
              required
              autoFocus
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t('wall.urlPlaceholder')}
              className="w-full min-w-0 rounded-xl border-2 border-current fill-paper px-3 py-2.5 text-sm font-mono font-bold focus:outline-none"
            />
            <button
              type="submit"
              disabled={importingUrl || !urlInput.trim()}
              className="ink-btn fill-mint min-h-[44px] px-4 py-2 text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
            >
              {importingUrl ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t('wall.fetching')}
                </>
              ) : (
                t('wall.fetchImport')
              )}
            </button>
          </form>
        </MobileBottomSheet>
      )}

      {/* Inline Browser-Mode Local Path Popover (Desktop inline; Mobile bottom sheet) */}
      {!mobileLayout && linkPopoverOpen && canMountLocalDir && (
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

      {mobileLayout && canMountLocalDir && (
        <MobileBottomSheet
          open={linkPopoverOpen}
          onClose={() => setLinkPopoverOpen(false)}
          testId="wall-link-local-sheet"
          initialSnap="half"
          title={
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <HardDrive className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('wall.linkPopoverTitle')}</span>
            </span>
          }
        >
          <form
            onSubmit={(e) => void handleLinkLocalReferenceSubmit(e)}
            className="flex flex-col gap-3"
          >
            <input
              type="text"
              required
              autoFocus
              value={localPathInput}
              onChange={(e) => setLocalPathInput(e.target.value)}
              placeholder={t('wall.linkPlaceholder')}
              className="w-full min-w-0 rounded-xl border-2 border-current fill-paper px-3 py-2.5 text-sm font-mono font-bold focus:outline-none"
            />
            <div className="text-xs font-bold opacity-80 leading-snug">
              {t('wall.linkNotice')}
            </div>
            <button
              type="submit"
              disabled={linkingLocal || !localPathInput.trim()}
              className="ink-btn fill-mint min-h-[44px] px-4 py-2 text-xs font-black cursor-pointer touch-manipulation"
            >
              {linkingLocal ? t('wall.linking') : t('wall.linkNow')}
            </button>
          </form>
        </MobileBottomSheet>
      )}

      {/* Apple-Style Trash Bin Recovery Drawer (Desktop inline; Mobile draggable bottom sheet) */}
      {!mobileLayout && trashOpen && (
        <div
          data-testid="wall-trash-drawer"
          className="ink-box fill-paper p-2.5 flex flex-col gap-2 shrink-0 max-h-[260px] overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 shrink-0">
            <span className="text-xs font-black inline-flex items-center gap-1.5 min-w-0 truncate">
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {t('wall.trash.drawerTitle', { count: trashedCards.length })}
              </span>
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {trashedCards.length > 0 && (
                <button
                  type="button"
                  data-testid="wall-trash-empty-btn"
                  onClick={() => {
                    if (confirmEmptyTrash) {
                      setConfirmEmptyTrash(false);
                      void emptyTrash(plugin.id);
                    } else {
                      setConfirmEmptyTrash(true);
                    }
                  }}
                  className={`px-2 py-0.5 rounded-lg border border-current text-[10.5px] font-black cursor-pointer ${
                    confirmEmptyTrash
                      ? 'bg-[#C82829] text-white border-[#1E1D1B]'
                      : 'fill-coral hover:brightness-95'
                  }`}
                >
                  {confirmEmptyTrash
                    ? t('wall.trash.emptyAllConfirmBtn')
                    : t('wall.trash.emptyAllBtn')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setTrashOpen(false)}
                aria-label={t('wall.close')}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto ink-scroll space-y-1.5 pr-0.5">
            {trashedCards.length === 0 ? (
              <div className="py-4 px-2 text-center text-[11px] font-bold opacity-70">
                {t('wall.trash.empty')}
              </div>
            ) : (
              trashedCards.map((card) => {
                const isConfirmPurge = confirmPurgeId === card.id;
                return (
                  <div
                    key={card.id}
                    className="rounded-xl border-[1.5px] border-current/65 bg-[var(--bg-muted)] px-2.5 py-1.5 flex items-start justify-between gap-2 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-black truncate">{card.title}</div>
                      {card.summary && (
                        <p className="m-0 text-[10.5px] font-semibold opacity-75 truncate">
                          {card.summary}
                        </p>
                      )}
                      <div className="text-[9.5px] font-bold opacity-65 mt-0.5">
                        {formatDeletedRelativeTime(card.deletedAt, t)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmPurgeId(null);
                          void restoreCard(plugin.id, card.id);
                        }}
                        className="px-2 py-0.5 rounded-lg border border-current fill-mint hover:brightness-95 text-[10.5px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5 shrink-0" />
                        {t('wall.trash.restoreBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isConfirmPurge) {
                            setConfirmPurgeId(null);
                            void permanentlyDeleteCard(plugin.id, card.id);
                          } else {
                            setConfirmPurgeId(card.id);
                          }
                        }}
                        className={`px-2 py-0.5 rounded-lg border border-current text-[10.5px] font-black cursor-pointer ${
                          isConfirmPurge
                            ? 'bg-[#C82829] text-white border-[#1E1D1B]'
                            : 'fill-paper hover:bg-[var(--fill-coral)]'
                        }`}
                      >
                        {isConfirmPurge
                          ? t('wall.trash.purgeConfirmBtn')
                          : t('wall.trash.purgeBtn')}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {mobileLayout && (
        <MobileBottomSheet
          open={trashOpen}
          onClose={() => setTrashOpen(false)}
          testId="wall-trash-drawer"
          initialSnap="half"
          title={
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Trash2 className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {t('wall.trash.drawerTitle', { count: trashedCards.length })}
              </span>
            </span>
          }
          headerExtra={
            trashedCards.length > 0 ? (
              <button
                type="button"
                data-testid="wall-trash-empty-btn"
                onClick={() => {
                  if (confirmEmptyTrash) {
                    setConfirmEmptyTrash(false);
                    void emptyTrash(plugin.id);
                  } else {
                    setConfirmEmptyTrash(true);
                  }
                }}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg border border-current text-[11px] font-black cursor-pointer touch-manipulation ${
                  confirmEmptyTrash
                    ? 'bg-[#C82829] text-white border-[#1E1D1B]'
                    : 'fill-coral hover:brightness-95'
                }`}
              >
                {confirmEmptyTrash
                  ? t('wall.trash.emptyAllConfirmBtn')
                  : t('wall.trash.emptyAllBtn')}
              </button>
            ) : undefined
          }
        >
          <div className="space-y-2">
            {trashedCards.length === 0 ? (
              <div className="py-8 px-2 text-center text-xs font-bold opacity-70">
                {t('wall.trash.empty')}
              </div>
            ) : (
              trashedCards.map((card) => {
                const isConfirmPurge = confirmPurgeId === card.id;
                return (
                  <div
                    key={card.id}
                    className="rounded-xl border-[1.5px] border-current/65 bg-[var(--bg-muted)] px-3 py-2 flex items-start justify-between gap-2 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-black truncate">{card.title}</div>
                      {card.summary && (
                        <p className="m-0 text-[11px] font-semibold opacity-75 truncate">
                          {card.summary}
                        </p>
                      )}
                      <div className="text-[10px] font-bold opacity-65 mt-0.5">
                        {formatDeletedRelativeTime(card.deletedAt, t)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmPurgeId(null);
                          void restoreCard(plugin.id, card.id);
                        }}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg border border-current fill-mint hover:brightness-95 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                      >
                        <RotateCcw className="w-3 h-3 shrink-0" />
                        {t('wall.trash.restoreBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isConfirmPurge) {
                            setConfirmPurgeId(null);
                            void permanentlyDeleteCard(plugin.id, card.id);
                          } else {
                            setConfirmPurgeId(card.id);
                          }
                        }}
                        className={`min-h-[36px] px-2.5 py-1 rounded-lg border border-current text-[11px] font-black cursor-pointer touch-manipulation ${
                          isConfirmPurge
                            ? 'bg-[#C82829] text-white border-[#1E1D1B]'
                            : 'fill-paper hover:bg-[var(--fill-coral)]'
                        }`}
                      >
                        {isConfirmPurge
                          ? t('wall.trash.purgeConfirmBtn')
                          : t('wall.trash.purgeBtn')}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </MobileBottomSheet>
      )}

      {/* Modular Unified Reference Library Panel (Desktop inline expand; Mobile summary bar + draggable bottom sheet) */}
      <ReferenceLibraryPanel
        references={references}
        linkedRefs={linkedRefs}
        desktopMode={desktopMode}
        canMountLocalDir={canMountLocalDir}
        refNotice={refNotice}
        expanded={mobileLayout ? false : refPanelExpanded}
        onToggleExpanded={() =>
          setRefPanelExpanded((v) => (mobileLayout ? true : !v))
        }
        togglingRefName={togglingRefName}
        deletingRefName={deletingRefName}
        unlinkingId={unlinkingId}
        reindexing={reindexing}
        streamingActive={streamingCardId !== null}
        onToggleSource={(ref) => void handleToggleSourceEnabled(ref)}
        onDeleteSource={(ref) => void handleDeleteReference(ref)}
        onUnlink={(link) => void handleUnlinkReference(link)}
        onRevealPath={(localPath) => void revealDesktopPath(localPath)}
        onReindex={() => void handleReindexLibrary()}
        onOpenExtract={() => openCreatorModal('ai-extract')}
        onAskAgentDigest={handleAskAgentToDigestRefs}
        onOpenVideoCompanion={(ref) => void handleOpenVideoCompanion(ref)}
        onOpenPdfReader={(ref) => void handleOpenPdfReader(ref)}
        onTriggerUpload={() => refFileInputRef.current?.click()}
        onOpenUrlImport={() => {
          setUrlPopoverOpen(true);
          setImportMenuOpen(false);
        }}
      />

      {mobileLayout && (
        <MobileBottomSheet
          open={refPanelExpanded}
          onClose={() => setRefPanelExpanded(false)}
          testId="wall-refs-sheet"
          initialSnap="tall"
          title={
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <Paperclip className="w-4 h-4 shrink-0" />
              <span className="truncate">{t('wall.refLibTitle')}</span>
            </span>
          }
        >
          <ReferenceLibraryPanel
            references={references}
            linkedRefs={linkedRefs}
            desktopMode={desktopMode}
            canMountLocalDir={canMountLocalDir}
            refNotice={refNotice}
            expanded={true}
            onToggleExpanded={() => setRefPanelExpanded(false)}
            togglingRefName={togglingRefName}
            deletingRefName={deletingRefName}
            unlinkingId={unlinkingId}
            reindexing={reindexing}
            streamingActive={streamingCardId !== null}
            onToggleSource={(ref) => void handleToggleSourceEnabled(ref)}
            onDeleteSource={(ref) => void handleDeleteReference(ref)}
            onUnlink={(link) => void handleUnlinkReference(link)}
            onRevealPath={(localPath) => void revealDesktopPath(localPath)}
            onReindex={() => void handleReindexLibrary()}
            onOpenExtract={() => {
              setRefPanelExpanded(false);
              openCreatorModal('ai-extract');
            }}
            onAskAgentDigest={() => {
              setRefPanelExpanded(false);
              handleAskAgentToDigestRefs();
            }}
            onOpenVideoCompanion={(ref) => {
              setRefPanelExpanded(false);
              void handleOpenVideoCompanion(ref);
            }}
            onOpenPdfReader={(ref) => {
              setRefPanelExpanded(false);
              void handleOpenPdfReader(ref);
            }}
            onTriggerUpload={() => refFileInputRef.current?.click()}
            onOpenUrlImport={() => {
              setRefPanelExpanded(false);
              setUrlPopoverOpen(true);
              setImportMenuOpen(false);
            }}
          />
        </MobileBottomSheet>
      )}

      {/* Spacious Centered Card Creator Modal (Zero Column Cramping) */}
      <CardCreatorModal
        open={createOpen}
        initialTab={createTab}
        plugin={plugin}
        references={references}
        desktopMode={desktopMode}
        linkingLocal={linkingLocal}
        uploadingRef={uploadingRef}
        onClose={() => setCreateOpen(false)}
        onPickFiles={handleDesktopPickFiles}
        onPickFolder={handleDesktopPickFolder}
        onMountLocalPaths={mountLocalPaths}
        onTriggerUpload={() => refFileInputRef.current?.click()}
        onCardCreated={(cardId) => onSelectCard(cardId)}
        onExtractedSuccess={(notice, firstCardId) => {
          setRefNotice(notice);
          if (firstCardId) {
            onSelectCard(firstCardId);
          }
        }}
      />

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
              onClick={() => openCreatorModal(references.length > 0 ? 'ai-extract' : 'manual')}
              className="ink-btn fill-mint px-3 py-1.5 text-xs font-black cursor-pointer"
            >
              {t('wall.createFirstCard')}
            </button>
          </div>
        ) : (
          <div
            className={`grid gap-2.5 grid-flow-dense ${
              mobileLayout
                ? 'grid-cols-2 auto-rows-[132px]'
                : 'grid-cols-2 @[380px]:grid-cols-3 auto-rows-[148px]'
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

      {/* Slide-in Drop-to-Trash Bar while dragging any card */}
      {Boolean(draggingCardId) && !mobileLayout && (
        <CardTrashDropZone draggingCardPinned={draggingCardPinned} />
      )}
    </div>
  );
}

export default BentoCardWall;
