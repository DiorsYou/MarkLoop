import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import type {
  AccentToken,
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

function getMediaSourceBadge(ref: ReferenceFileItem): { label: string; fill: string } | null {
  const rawName = (ref.ext || ref.name || ref.filename || '').toLowerCase();
  const dotIdx = rawName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? rawName.slice(dotIdx) : '';
  if (IMAGE_EXTS.has(ext)) {
    return { label: '[图片]', fill: 'fill-mint' };
  }
  if (AUDIO_EXTS.has(ext)) {
    return { label: '[音频]', fill: 'fill-lilac' };
  }
  if (VIDEO_EXTS.has(ext)) {
    return { label: '[视频]', fill: 'fill-coral' };
  }
  return null;
}

function notifyRefsChanged(pluginId: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('learningos:refs-changed', { detail: { pluginId } })
  );
}

function getWebSourceBadge(ref: ReferenceFileItem): { label: string; fill: string } | null {
  if (ref.sourceKind === 'github') {
    return { label: '[GitHub]', fill: 'fill-lilac' };
  }
  if (ref.sourceKind === 'llms-txt') {
    return { label: '[llms.txt]', fill: 'fill-mint' };
  }
  if (ref.sourceKind === 'webpage' || ref.source === 'web') {
    return { label: '[网页]', fill: 'fill-sky' };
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
  filename: string
): { title: string; summary: string } {
  const fallbackTitle = filename.replace(/\.(html?|HTML?)$/, '').trim() || 'HTML 互动卡片';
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
      (h1Text && h1Text !== title ? h1Text : `导入自 ${filename} 的 HTML 互动卡片（打卡进度自动保存）`);
    return {
      title: title.slice(0, 80),
      summary: summary.slice(0, 140),
    };
  } catch {
    const titleMatch = htmlText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || fallbackTitle;
    return {
      title: title.slice(0, 80),
      summary: `导入自 ${filename} 的 HTML 互动卡片（打卡进度自动保存）`,
    };
  }
}

const INTERACTIVE_HTML_STARTER = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: system-ui, sans-serif; background: #FAF6EC; color: #1E1D1B; margin: 0; padding: 14px; }
  .panel { border: 2px solid #1E1D1B; border-radius: 12px; padding: 14px; background: #FFFDF8; box-shadow: 3px 3px 0 #1E1D1B; }
  h3 { margin: 0 0 8px; font-weight: 900; }
  input[type=range] { width: 100%; margin: 10px 0; }
  .pill { display: inline-block; padding: 4px 10px; border: 2px solid #1E1D1B; border-radius: 999px; background: #D4F3E4; font-weight: 800; font-size: 13px; }
</style>
</head>
<body>
  <div class="panel">
    <h3>交互实验滑块</h3>
    <input id="slider" type="range" min="1" max="100" value="42" />
    <div>当前参数：<span id="val" class="pill">42</span></div>
  </div>
  <script>
    var s = document.getElementById('slider');
    var v = document.getElementById('val');
    function sync() {
      v.textContent = s.value;
      window.LearningBridge && window.LearningBridge.reportState({ value: Number(s.value), status: Number(s.value) > 70 ? 'high' : 'normal' });
    }
    s.addEventListener('input', sync);
    sync();
  </script>
</body>
</html>`;

const ACCENTS: Array<{ id: AccentToken; label: string }> = [
  { id: 'cream', label: '奶油' },
  { id: 'sky', label: '天蓝' },
  { id: 'mint', label: '薄荷' },
  { id: 'lilac', label: '丁香' },
  { id: 'coral', label: '珊瑚' },
  { id: 'paper', label: '手账白' },
];

const SPANS: Array<{ id: BentoSpan; label: string }> = [
  { id: 'square', label: '1×1 标准' },
  { id: 'wide', label: '2×1 横卡' },
  { id: 'tall', label: '1×2 竖卡' },
  { id: 'feature', label: '2×2 大卡' },
];

function getKindBadge(kind: CardRenderKind) {
  const meta = getCardRendererMeta(kind);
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

  const { label: kindLabel, Icon: KindIcon, badgeFill } = getKindBadge(card.renderKind);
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
                title={isPinned ? '取消钉住（解锁）' : '钉住此格（自动整理不动 · 防误删）'}
                aria-label={isPinned ? '取消钉住此卡片' : '钉住此卡片'}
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
                title={`切换格子尺寸（当前 ${footprint.label}）`}
                className="px-1 py-0.5 rounded border border-current/60 fill-paper font-mono text-[9px] font-black leading-none cursor-pointer"
              >
                {footprint.label}
              </button>
              {isPinned ? (
                <span
                  title="卡片已钉住，取消钉住后可删除"
                  aria-label="已锁定不可删除"
                  className="p-0.5 rounded border border-current/45 fill-paper opacity-75 inline-flex items-center justify-center"
                >
                  <Lock className="w-2.5 h-2.5" />
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onDeleteClick}
                  title={confirmDelete ? '再次点击确认删除该卡片' : '删除卡片'}
                  aria-label={confirmDelete ? '确认删除卡片' : '删除卡片'}
                  className={`rounded border border-current font-black leading-none inline-flex items-center gap-0.5 cursor-pointer ${
                    confirmDelete
                      ? 'px-1.5 py-0.5 bg-[#C82829] text-white border-[#1E1D1B] text-[9px]'
                      : 'p-0.5 fill-paper hover:bg-[var(--fill-coral)]'
                  }`}
                >
                  {confirmDelete ? <span>确认删?</span> : <Trash2 className="w-2.5 h-2.5" />}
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
                    title="已钉住"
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
                  title={isPinned ? '取消钉住（解锁）' : '钉住此格（自动整理不动 · 防误删）'}
                  aria-label={isPinned ? '取消钉住此卡片' : '钉住此卡片'}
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
                  title={`切换格子尺寸（当前 ${footprint.label}，点击循环 1×1 / 2×1 / 1×2 / 2×2）`}
                  className="px-1 py-0.5 rounded border border-current/60 fill-paper hover:bg-[var(--fill-cream)] font-mono text-[9px] font-black leading-none cursor-pointer"
                >
                  {footprint.label}
                </button>

                <button
                  type="button"
                  onClick={onRotateSpan}
                  title="轮换尺寸 (拖拽时按 R 键)"
                  aria-label="轮换卡片尺寸"
                  className="p-0.5 rounded border border-current/55 fill-paper hover:bg-[var(--fill-sky)] cursor-pointer"
                >
                  <RotateCw className="w-2.5 h-2.5" />
                </button>

                <button
                  type="button"
                  onClick={onCycleAccent}
                  title="切换卡片色卡"
                  aria-label="切换卡片色卡"
                  className={`w-3.5 h-3.5 rounded-full border-[1.5px] border-current fill-${card.accent} cursor-pointer`}
                />
              </div>

              {isPinned ? (
                <span
                  title="卡片已钉住，取消钉住后可删除"
                  aria-label="已锁定不可删除"
                  className="p-0.5 rounded border border-current/45 fill-paper opacity-75 inline-flex items-center justify-center shrink-0"
                >
                  <Lock className="w-2.5 h-2.5" />
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onDeleteClick}
                  title={confirmDelete ? '再次点击确认删除该卡片' : '删除卡片'}
                  aria-label={confirmDelete ? '确认删除卡片' : '删除卡片'}
                  className={`rounded border border-current font-black leading-none inline-flex items-center gap-0.5 cursor-pointer shrink-0 ${
                    confirmDelete
                      ? 'px-1.5 py-0.5 bg-[#C82829] text-white border-[#1E1D1B] text-[9px]'
                      : 'p-0.5 fill-paper hover:bg-[var(--fill-coral)]'
                  }`}
                >
                  {confirmDelete ? <span>确认删?</span> : <Trash2 className="w-2.5 h-2.5" />}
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
            #{card.tag || '笔记'}
          </span>
          {dueNow && (
            <span
              className="w-2 h-2 rounded-full border border-current fill-coral shrink-0"
              title="已到防遗忘复习时间（FSRS 遗忘曲线）"
            />
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isPinned && (
            <span className="px-1.5 py-0.5 rounded border border-current bg-[var(--ink)] text-[var(--bg-surface)] text-[9px] font-black leading-none inline-flex items-center gap-0.5">
              <Pin className="w-2 h-2" />
              已钉住
            </span>
          )}
          {isActive && (
            <span className="px-1.5 py-0.5 rounded border border-current fill-paper text-[9px] font-black leading-none">
              精读中
            </span>
          )}
          {isComparing && (
            <span className="px-1.5 py-0.5 rounded border border-current fill-lilac text-[9px] font-black leading-none">
              对比中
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
              title="一键送入 Agent 与当前卡片对比"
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
            松手换位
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
            {isPinned ? '已钉住' : '已钉住·不换位'}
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
  const [tag, setTag] = useState('新重点');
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

      setPackToast('网格已整理');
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
            ? `已零拷贝直连「${mountedLabels[0]}」`
            : `已零拷贝直连 ${mountedLabels.length} 项本地资料`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : '挂载本地路径失败，请检查路径是否存在';
      setRefNotice(`挂载失败：${msg}`);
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
      const meta = extractHtmlCardMetadata(htmlText, file.name);
      const created = await addCard(plugin.id, {
        title: meta.title,
        tag: '互动卡片',
        summary: meta.summary,
        renderKind: 'interactive-html',
        content: htmlText,
        accent: 'mint',
        bentoSpan: 'feature',
        estimatedMinutes: 15,
      });
      if (created) {
        onSelectCard(created.id);
        setRefNotice(`已导入 HTML 互动卡《${created.title}》，打卡进度自动保存`);
      }
    } catch (err) {
      setRefNotice(err instanceof Error ? `导入 HTML 失败：${err.message}` : '导入 HTML 互动卡失败');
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
      const meta = extractHtmlCardMetadata(htmlText, file.name);
      setRenderKind('interactive-html');
      setTitle(meta.title);
      setTag('互动卡片');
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
      setRefNotice(`已取消挂载「${link.label}」（本地磁盘原文件完好无损）`);
    } catch (err) {
      setRefNotice(err instanceof Error ? `取消挂载失败：${err.message}` : '取消挂载失败');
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
          ? `已上传「${uploaded[0].filename}」`
          : `已上传 ${uploaded.length} 份参考资料`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传参考资料失败';
      setRefNotice(`上传失败：${msg}`);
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
      setRefNotice(`已抓取离线快照「${newName || trimmed}」`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导入网址失败，请检查地址是否可访问';
      setRefNotice(`导入失败：${msg}`);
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
      setRefNotice(err instanceof Error ? `切换失败：${err.message}` : '切换资料状态失败');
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
        typeof res.sourceCount === 'number' ? `${res.sourceCount} 份资料` : '全库';
      const chunkText =
        typeof res.chunkCount === 'number' ? ` · ${res.chunkCount} 个检索切片` : '';
      setRefNotice(`已完成全库索引（${sourceText}${chunkText}）`);
    } catch (err) {
      setRefNotice(err instanceof Error ? `重建索引失败：${err.message}` : '重建索引失败');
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
      setExtractError('请先挂载本地文件/文件夹或上传参考资料，再让 AI 提炼卡片。');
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
        `AI 已提炼 ${createdCount} 张原生漫画卡${planCount > 0 ? ` + ${planCount} 条计划` : ''}${
          res.offlineMode ? '（离线提要模式）' : ''
        }`
      );
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : '提取新卡失败，请稍后重试');
    } finally {
      setExtracting(false);
    }
  };

  const handleAskAgentToDigestRefs = () => {
    if (references.length === 0 || streamingCardId !== null) return;
    const names = references
      .slice(0, 5)
      .map((r) => `「${r.name || r.filename}」`)
      .join('、');
    const moreHint = references.length > 5 ? ` 等共 ${references.length} 份资料` : '';
    void sendAgentMessage({
      message: `我为本插件准备了参考资料：${names}${moreHint}。请你先调用 list_reference_files，对大文档/电子书/HTML 先用 inspect_reference_file(mode="toc") 看目录大纲，再按需用 search 或 chunk 精读重点章节，帮我：1) 自动创建 2~3 张高质量 Bento 原生漫画 Markdown 知识卡片（用 ==荧光笔== 标出关键要点）；2) 把后续复习与实操任务添加到今日学习计划清单！`,
      mode: 'explain',
    });
    onOpenAgentMobile?.();
  };

  const handleKindChange = (nextKind: CardRenderKind) => {
    setRenderKind(nextKind);
    if (nextKind === 'interactive-html' && !content.trim()) {
      setContent(INTERACTIVE_HTML_STARTER);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const created = await addCard(plugin.id, {
        title: title.trim(),
        tag: tag.trim() || '新卡片',
        summary: summary.trim() || `${title.trim()} 核心笔记`,
        renderKind,
        accent,
        bentoSpan,
        estimatedMinutes: Math.max(1, Number(estimatedMinutes) || 5),
        content:
          content.trim() ||
          (renderKind === 'interactive-html'
            ? INTERACTIVE_HTML_STARTER
            : `## ${title.trim()}\n\n在这里记录你的关键拆解与思考…`),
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
                  {sortedCards.length} 卡
                </span>
                {packToast && (
                  <span className="px-1.5 py-0.5 rounded-full border border-current fill-mint text-[10px] font-black shrink-0">
                    {packToast}
                  </span>
                )}
              </div>
              <div className="text-[10px] font-bold opacity-70 truncate">
                {mobileLayout
                  ? '点选精读 · 点击格子尺寸调整布局'
                  : '拖拽换位/左页精读/Agent对比 · 拖拽按 R 轮换尺寸'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {sortedCards.length > 1 && (
              <button
                type="button"
                disabled={packing}
                onClick={() => void handleAutoPackGrid()}
                title="按 2×2 / 2×1 / 1×2 / 1×1 自动整理卡片网格排版"
                className="ink-btn fill-cream px-2 py-1.5 text-[11px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{packing ? '整理中…' : '自动整理'}</span>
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
                  收起
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" />
                  充实新卡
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
                title="调用 Windows 原生文件选择器，零拷贝挂载 PDF/EPUB/Word/Excel/HTML 等大文件"
                className="ink-btn fill-cream px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <HardDrive className="w-3 h-3 shrink-0" />
                {linkingLocal ? '挂载中…' : '选本地文件'}
              </button>
              <button
                type="button"
                disabled={linkingLocal}
                onClick={() => void handleDesktopPickFolder()}
                title="调用 Windows 原生目录选择器，零拷贝挂载整本电子书资料库（如 D:\Books）"
                className="ink-btn fill-sky px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderPlus className="w-3 h-3 shrink-0" />
                选本地文件夹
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
                title="零拷贝挂载本机大体积 PDF/EPUB 电子书或资料目录（如 D:\Books），不复制不上传"
                className={`ink-btn px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                  linkPopoverOpen ? 'fill-coral' : 'fill-cream'
                }`}
              >
                <HardDrive className="w-3 h-3 shrink-0" />
                挂载本地大书/目录
              </button>

              <button
                type="button"
                disabled={uploadingRef}
                onClick={() => refFileInputRef.current?.click()}
                title="上传 PDF / Word / Excel / EPUB / HTML / 图片 / 音频 / 视频等参考资料"
                className="ink-btn fill-sky px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <Paperclip className="w-3 h-3 shrink-0" />
                {uploadingRef ? '上传中…' : '上传资料'}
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
            title="抓取公开网页、llms.txt 文档或 GitHub 仓库保存为本地离线 Markdown 快照"
            className={`ink-btn px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
              urlPopoverOpen ? 'fill-coral' : 'fill-lilac'
            }`}
          >
            <Globe className="w-3 h-3 shrink-0" />
            导入网址 / GitHub
          </button>

          <button
            type="button"
            disabled={importingHtml}
            onClick={() => htmlCardInputRef.current?.click()}
            title="选择本地 .html/.htm 互动页面（如打卡清单、路线图），一键导入为互动卡片"
            className="ink-btn fill-mint px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <FileCode2 className="w-3 h-3 shrink-0" />
            {importingHtml ? '导入中…' : '导入 HTML 互动卡'}
          </button>
        </div>
      </div>

      {/* Inline "导入网址 / GitHub" Popover */}
      {urlPopoverOpen && (
        <form
          onSubmit={(e) => void handleImportUrlReference(e)}
          className="ink-box fill-lilac p-2.5 flex flex-col gap-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              抓取网页 / llms.txt / GitHub 仓库为离线资料
            </span>
            <button
              type="button"
              onClick={() => setUrlPopoverOpen(false)}
              aria-label="关闭网址导入面板"
              className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'auto', label: '自动识别' },
                { id: 'webpage', label: '网页' },
                { id: 'llms-txt', label: 'llms.txt' },
                { id: 'github', label: 'GitHub' },
              ] as Array<{ id: 'auto' | 'webpage' | 'llms-txt' | 'github'; label: string }>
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
              placeholder="https://github.com/owner/repo 或文档网址 / llms.txt"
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
                  抓取中…
                </>
              ) : (
                '抓取入库'
              )}
            </button>
          </div>
        </form>
      )}

      {/* Inline Browser-Mode "挂载本地大书/目录" Popover */}
      {linkPopoverOpen && (
        <form
          onSubmit={(e) => void handleLinkLocalReferenceSubmit(e)}
          className="ink-box fill-cream p-2.5 flex flex-col gap-2 shrink-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 shrink-0" />
              零拷贝直连本机电子书或文件夹
            </span>
            <button
              type="button"
              onClick={() => setLinkPopoverOpen(false)}
              aria-label="关闭挂载面板"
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
              placeholder="例如 D:\Books 或 D:\Books\handbook.pdf"
              className="flex-1 min-w-0 rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-mono font-bold focus:outline-none"
            />
            <button
              type="submit"
              disabled={linkingLocal || !localPathInput.trim()}
              className="ink-btn fill-mint px-3 py-1.5 text-xs font-black shrink-0 cursor-pointer"
            >
              {linkingLocal ? '挂载中…' : '立即挂载'}
            </button>
          </div>

          <div className="text-[10px] font-bold opacity-80 leading-snug">
            [本地直连·零拷贝] 仅记录本机路径，绝不复制大文件；取消挂载只删索引、不删磁盘原文件。
          </div>
        </form>
      )}

      {/* 2-Tab "+ 充实新卡" Panel (Tab 1: AI Reference Extraction | Tab 2: Manual Creation) */}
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
              AI 从参考资料提取新卡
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
              手动建卡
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
                  1. 勾选要提炼的参考资料 ({selectedRefNames.length}/{references.length})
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
                        添文件
                      </button>
                      <button
                        type="button"
                        disabled={linkingLocal}
                        onClick={() => void handleDesktopPickFolder()}
                        className="px-1.5 py-0.5 rounded-md border border-current fill-sky text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <FolderPlus className="w-2.5 h-2.5" />
                        添目录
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
                        上传
                      </button>
                      <button
                        type="button"
                        onClick={() => setLinkPopoverOpen((v) => !v)}
                        className="px-1.5 py-0.5 rounded-md border border-current fill-cream text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                      >
                        <HardDrive className="w-2.5 h-2.5" />
                        挂载路径
                      </button>
                    </>
                  )}
                </div>
              </div>

              {references.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-current/45 fill-cream p-3 text-center space-y-1.5">
                  <div className="text-xs font-black">当前插件还没有参考资料</div>
                  <p className="text-[11px] font-bold opacity-80">
                    {desktopMode
                      ? '点击上方「添文件」或「添目录」零拷贝挂载电子书、PDF、HTML 或笔记！'
                      : '点击上方「上传」或「挂载路径」导入 PDF/EPUB/Word/Excel/HTML 资料！'}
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
                          {ref.source === 'linked' ? '本地直连' : formatFileSize(ref.sizeBytes || ref.size)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-black block">
                  2. 想重点提炼什么？（可选）
                </label>
                <input
                  type="text"
                  value={extractFocusPrompt}
                  onChange={(e) => setExtractFocusPrompt(e.target.value)}
                  placeholder="例如：把第 1 阶段哈希表与双指针拆成 3 张精读卡"
                  className="w-full rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1.5 text-xs font-bold focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1">
                  <span className="font-black opacity-75">生成数量:</span>
                  {[2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setExtractMaxCards(n)}
                      className={`px-2 py-0.5 rounded-md border-[1.5px] border-current text-[11px] font-black cursor-pointer ${
                        extractMaxCards === n ? 'fill-cream' : 'fill-paper opacity-70'
                      }`}
                    >
                      {n} 张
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
                    {selectedRefNames.length === references.length ? '清空勾选' : '全选资料'}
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
                  取消
                </button>
                <button
                  type="submit"
                  disabled={extracting || references.length === 0}
                  className="ink-btn fill-lilac px-3 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {extracting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      正在读取资料并提炼漫画卡…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      AI 提取原生漫画卡片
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
                      { id: 'markdown', label: '精读 MD' },
                      { id: 'interactive-html', label: '互动卡 HTML' },
                      { id: 'video-companion', label: '网课伴看' },
                    ] as Array<{ id: CardRenderKind; label: string }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleKindChange(item.id)}
                      className={`px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[10px] font-black cursor-pointer ${
                        renderKind === item.id ? 'fill-sky' : 'fill-paper opacity-70'
                      }`}
                    >
                      {item.label}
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
                    导入 .html 文件
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="卡片标题（必填）"
                  className="col-span-2 sm:col-span-1 rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
                />
                <input
                  type="text"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                  placeholder="标签，如 核心概念"
                  className="col-span-2 sm:col-span-1 rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
                />
              </div>

              <input
                type="text"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="一句话摘要（显示在 Bento 卡片封面）"
                className="w-full rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
              />

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <div className="flex items-center gap-1">
                  <span className="font-black opacity-75">色卡:</span>
                  {ACCENTS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setAccent(a.id)}
                      title={a.label}
                      className={`w-5 h-5 rounded-full border-[1.5px] border-current fill-${a.id} cursor-pointer ${
                        accent === a.id ? 'ring-2 ring-current ring-offset-1' : 'opacity-75'
                      }`}
                    />
                  ))}
                </div>

                <select
                  value={bentoSpan}
                  onChange={(e) => setBentoSpan(e.target.value as BentoSpan)}
                  aria-label="卡片尺寸"
                  className="rounded-lg border-[1.5px] border-current fill-paper px-1.5 py-0.5 text-[11px] font-black"
                >
                  {SPANS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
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
                  <span>分</span>
                </label>
              </div>

              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={renderKind === 'interactive-html' ? 5 : 4}
                placeholder={
                  renderKind === 'interactive-html'
                    ? '输入自包含 HTML+CSS+JS，支持 localStorage 自动持久化与 window.LearningBridge?.reportState({ ... })'
                    : '输入 Markdown 精读正文（支持 ==荧光笔== 高亮、表格、代码块、重点列表）…'
                }
                className="w-full rounded-lg border-[1.5px] border-current fill-paper p-2 text-xs font-mono leading-relaxed resize-y focus:outline-none"
              />

              <div className="flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="ink-btn fill-paper px-2.5 py-1 text-xs font-bold cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting || !title.trim()}
                  className="ink-btn fill-mint px-3 py-1 text-xs font-black disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? '保存中…' : '创建并精读'}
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
                参考资料库
              </span>
              {references.length > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full border border-current text-[10px] font-black leading-none shrink-0 ${
                    enabledRefCount > 0 ? 'fill-mint' : 'fill-paper opacity-70'
                  }`}
                >
                  已启用 {enabledRefCount}/{references.length} 份
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {references.length > 0 && (
                <button
                  type="button"
                  disabled={reindexing}
                  onClick={() => void handleReindexLibrary()}
                  title="重建跨资料全文检索索引（SQLite FTS5 / BM25）"
                  className="px-1.5 py-0.5 rounded-md border border-current/70 fill-paper hover:bg-[var(--fill-sky)] text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${reindexing ? 'animate-spin' : ''}`} />
                  {reindexing ? '索引中…' : '重建全库索引'}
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
                      [本地直连·零拷贝]
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {desktopMode && (
                      <button
                        type="button"
                        onClick={() => void revealDesktopPath(link.localPath)}
                        title="在 Windows 资源管理器中定位此文件/目录"
                        aria-label="在资源管理器中显示"
                        className="p-1 rounded-md border border-current/60 fill-paper hover:bg-[var(--fill-sky)] cursor-pointer"
                      >
                        <ExternalLink className="w-2.5 h-2.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={unlinkingId === link.id}
                      onClick={() => void handleUnlinkReference(link)}
                      title="仅取消挂载记录，绝不会删除本地磁盘文件"
                      className="px-1.5 py-0.5 rounded-md border border-current/60 fill-paper hover:bg-[var(--fill-coral)] text-[10px] font-black inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                    >
                      <Unlink className="w-2.5 h-2.5" />
                      {unlinkingId === link.id ? '移除中…' : '取消挂载'}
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
                  const webBadge = getWebSourceBadge(ref);
                  const mediaBadge = getMediaSourceBadge(ref);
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
                            [本地]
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
                    +{references.length - 12} 份更多资料（均已纳入全库检索）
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
                  AI 提取原生新卡
                </button>
                <button
                  type="button"
                  disabled={streamingCardId !== null}
                  onClick={handleAskAgentToDigestRefs}
                  title="让右侧 Agent 自主调用工具阅读资料并拆解"
                  className="ink-btn fill-cream py-1.5 px-2.5 text-xs font-black inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  {streamingCardId !== null ? '研读中…' : '问 Agent'}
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
            <div className="text-sm font-black">还没有知识卡片</div>
            <button
              type="button"
              onClick={() => openCreatorPanel(references.length > 0 ? 'ai-extract' : 'manual')}
              className="ink-btn fill-mint px-3 py-1.5 text-xs font-black cursor-pointer"
            >
              ＋ 充实第一张知识卡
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
