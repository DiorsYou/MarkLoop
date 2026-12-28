import { useMemo } from 'react';
import type { AppLocale } from '@learning-os/shared';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  Paperclip,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Unlink,
  Wand2,
} from 'lucide-react';
import type { LinkedReferenceItem, ReferenceFileItem } from '../../lib/api';
import { tWorkbench, useWorkbenchI18n } from './workbenchI18n';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac']);
const VIDEO_EXTS = new Set(['.mp4', '.avi', '.mkv', '.mov', '.webm']);

function normalizePathKey(p?: string): string {
  return (p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function isVideoReference(ref: ReferenceFileItem): boolean {
  const rawName = (ref.ext || ref.name || ref.filename || '').toLowerCase();
  const dotIdx = rawName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? rawName.slice(dotIdx) : '';
  return VIDEO_EXTS.has(ext);
}

function isPdfReference(ref: ReferenceFileItem): boolean {
  const rawName = (ref.ext || ref.name || ref.filename || '').toLowerCase();
  return rawName === '.pdf' || rawName.endsWith('.pdf');
}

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

export interface ReferenceLibraryPanelProps {
  references: ReferenceFileItem[];
  linkedRefs: LinkedReferenceItem[];
  desktopMode: boolean;
  canMountLocalDir?: boolean;
  refNotice: string | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  togglingRefName: string | null;
  deletingRefName?: string | null;
  unlinkingId: string | null;
  reindexing: boolean;
  streamingActive: boolean;
  onToggleSource: (ref: ReferenceFileItem) => void;
  onDeleteSource?: (ref: ReferenceFileItem) => void;
  onUnlink: (link: LinkedReferenceItem) => void;
  onRevealPath: (localPath: string) => void;
  onReindex: () => void;
  onOpenExtract: () => void;
  onAskAgentDigest: () => void;
  onOpenVideoCompanion?: (ref: ReferenceFileItem) => void;
  onOpenPdfReader?: (ref: ReferenceFileItem) => void;
  onTriggerUpload?: () => void;
  onOpenUrlImport?: () => void;
}

export function ReferenceLibraryPanel({
  references,
  linkedRefs,
  desktopMode,
  canMountLocalDir = desktopMode,
  refNotice,
  expanded,
  onToggleExpanded,
  togglingRefName,
  deletingRefName = null,
  unlinkingId,
  reindexing,
  streamingActive,
  onToggleSource,
  onDeleteSource,
  onUnlink,
  onRevealPath,
  onReindex,
  onOpenExtract,
  onAskAgentDigest,
  onOpenVideoCompanion,
  onOpenPdfReader,
  onTriggerUpload,
  onOpenUrlImport,
}: ReferenceLibraryPanelProps) {
  const { locale, t } = useWorkbenchI18n();
  const showLocalReveal = desktopMode && canMountLocalDir;

  const enabledRefCount = useMemo(
    () => references.filter((r) => r.enabled !== false).length,
    [references]
  );

  // Separate directory mounts from individual file mounts and merge file mounts onto their
  // corresponding reference rows so no linked file is ever rendered twice.
  const { folderLinks, fileRows, orphanFileLinks } = useMemo(() => {
    const folders: LinkedReferenceItem[] = [];
    const fileLinks: LinkedReferenceItem[] = [];
    for (const link of linkedRefs) {
      if (link.kind === 'directory') {
        folders.push(link);
      } else {
        fileLinks.push(link);
      }
    }

    const byId = new Map<string, LinkedReferenceItem>();
    const byPath = new Map<string, LinkedReferenceItem>();
    const byLabel = new Map<string, LinkedReferenceItem>();
    for (const link of fileLinks) {
      byId.set(link.id, link);
      const norm = normalizePathKey(link.localPath);
      if (norm) byPath.set(norm, link);
      if (link.label) byLabel.set(link.label.toLowerCase(), link);
    }

    const matchedIds = new Set<string>();
    const rows = references.map((ref) => {
      const refName = ref.name || ref.filename;
      let matchedLink: LinkedReferenceItem | undefined;
      if (ref.linkId && byId.has(ref.linkId)) {
        matchedLink = byId.get(ref.linkId);
      } else {
        const normRefPath = normalizePathKey(ref.localPath);
        if (normRefPath && byPath.has(normRefPath)) {
          matchedLink = byPath.get(normRefPath);
        } else if (refName && byLabel.has(refName.toLowerCase())) {
          matchedLink = byLabel.get(refName.toLowerCase());
        }
      }
      if (matchedLink) {
        matchedIds.add(matchedLink.id);
      }
      return { ref, matchedLink };
    });

    const orphans = fileLinks.filter((l) => !matchedIds.has(l.id));
    return { folderLinks: folders, fileRows: rows, orphanFileLinks: orphans };
  }, [references, linkedRefs]);

  if (linkedRefs.length === 0 && references.length === 0 && !refNotice) {
    return null;
  }

  return (
    <div className="rounded-xl border-2 border-current fill-paper px-2.5 py-1.5 space-y-1.5 shrink-0 min-w-0 overflow-hidden shadow-[2px_2px_0_var(--shadow-ink)]">
      {/* Compact Single-Row Summary Bar (~38px collapsed, wraps cleanly when narrow) */}
      <div className="flex flex-wrap items-center justify-between gap-x-1.5 gap-y-1 min-h-[26px] min-w-0">
        <button
          type="button"
          onClick={onToggleExpanded}
          className="flex items-center gap-1.5 min-w-0 flex-1 basis-[130px] text-left cursor-pointer group overflow-hidden"
        >
          <FileText className="w-3.5 h-3.5 shrink-0" />
          <span className="text-[11px] font-black truncate group-hover:underline">
            {t('wall.refLibTitle')}
          </span>
          {references.length > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full border border-current text-[10px] font-black leading-none whitespace-nowrap shrink-0 ${
                enabledRefCount > 0 ? 'fill-mint' : 'fill-paper opacity-70'
              }`}
            >
              {t('wall.refLibActive', {
                enabled: enabledRefCount,
                total: references.length,
              })}
            </span>
          )}
        </button>

        <div className="flex flex-wrap items-center gap-1 shrink-0 ml-auto">
          {references.length > 0 && !expanded && (
            <button
              type="button"
              onClick={onOpenExtract}
              title={t('wall.refQuickExtractTitle')}
              className="px-1.5 py-0.5 rounded-md border border-current fill-lilac hover:brightness-95 text-[10px] font-black inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer"
            >
              <Wand2 className="w-2.5 h-2.5 shrink-0" />
              {t('wall.refQuickExtract')}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleExpanded}
            className="px-1.5 py-0.5 rounded-md border border-current/70 fill-paper hover:bg-[var(--fill-cream)] text-[10px] font-black inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer"
          >
            {expanded ? t('wall.refCollapse') : t('wall.refExpand')}
            {expanded ? (
              <ChevronUp className="w-3 h-3 shrink-0" />
            ) : (
              <ChevronDown className="w-3 h-3 shrink-0" />
            )}
          </button>
        </div>
      </div>

      {/* Inline Status Notice (visible even when collapsed) */}
      {refNotice && (
        <div className="text-[10.5px] font-bold em-blue truncate" title={refNotice}>
          {refNotice}
        </div>
      )}

      {/* Expanded Unified View: Optional Folder Chips + ONE Deduplicated Source Scrollbox + Footer */}
      {expanded && (
        <div className="space-y-1.5 pt-1 border-t border-dashed border-current/25">
          {/* Compact Folder Mount Chips ONLY for directory links when local mount is supported */}
          {canMountLocalDir && folderLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {folderLinks.map((folder) => (
                <div
                  key={folder.id}
                  title={folder.localPath}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border border-current fill-cream text-[10px] max-w-full"
                >
                  <FolderOpen className="w-3 h-3 shrink-0" />
                  <span className="font-black truncate max-w-[130px]">
                    {folder.label}
                  </span>
                  <span className="px-1 rounded border border-current/50 fill-mint text-[8.5px] font-black leading-tight shrink-0">
                    {t('wall.refFolderBadge')}
                  </span>
                  {showLocalReveal && (
                    <button
                      type="button"
                      onClick={() => onRevealPath(folder.localPath)}
                      title={t('wall.revealTitle')}
                      aria-label={t('wall.revealAria')}
                      className="p-0.5 rounded hover:bg-[var(--fill-sky)] cursor-pointer shrink-0"
                    >
                      <ExternalLink className="w-2.5 h-2.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={unlinkingId === folder.id}
                    onClick={() => onUnlink(folder)}
                    title={t('wall.unlinkTitle')}
                    aria-label={t('wall.unlink')}
                    className="p-0.5 rounded hover:bg-[var(--fill-coral)] cursor-pointer shrink-0 disabled:opacity-45"
                  >
                    <Unlink className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* ONE Unified Scrollbox for All Sources (Merged Checkboxes + Tags + Inline Reveal/Unlink) */}
          {(fileRows.length > 0 || orphanFileLinks.length > 0) && (
            <div className="flex flex-col gap-1 max-h-[210px] overflow-y-auto ink-scroll pr-0.5">
              {fileRows.map(({ ref, matchedLink }) => {
                const refName = ref.name || ref.filename;
                const isEnabled = ref.enabled !== false;
                const webBadge = getWebSourceBadge(ref, locale);
                const mediaBadge = getMediaSourceBadge(ref, locale);
                const isVideo = isVideoReference(ref);
                const isPdf = isPdfReference(ref);
                const revealTarget = matchedLink?.localPath || ref.localPath;

                return (
                  <div
                    key={ref.id}
                    title={ref.sourceUrl || revealTarget || refName}
                    className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border transition-colors text-[10.5px] ${
                      isEnabled
                        ? 'border-current/60 fill-paper font-black'
                        : 'border-dashed border-current/35 bg-[var(--bg-muted)] opacity-55 font-bold'
                    }`}
                  >
                    <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isEnabled}
                        disabled={togglingRefName === refName}
                        onChange={() => onToggleSource(ref)}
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
                    </label>

                    <div className="flex items-center gap-1 shrink-0">
                      {isPdf && onOpenPdfReader && (
                        <button
                          type="button"
                          onClick={() => onOpenPdfReader(ref)}
                          title={t('wall.pdfOpenReadTitle')}
                          className="px-1.5 py-[1.5px] rounded-md border border-current fill-coral hover:brightness-95 text-[9.5px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <BookOpen className="w-2.5 h-2.5 shrink-0" />
                          {t('wall.pdfOpenReadBtn')}
                        </button>
                      )}
                      {isVideo && onOpenVideoCompanion && (
                        <button
                          type="button"
                          onClick={() => onOpenVideoCompanion(ref)}
                          title={t('wall.videoOpenCompanionTitle')}
                          className="px-1.5 py-[1.5px] rounded-md border border-current fill-lilac hover:brightness-95 text-[9.5px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <Play className="w-2.5 h-2.5 fill-current shrink-0" />
                          {t('wall.videoOpenCompanionBtn')}
                        </button>
                      )}
                      {mediaBadge && (
                        <span
                          className={`px-1 py-[1px] rounded border border-current/55 text-[9px] font-black leading-none ${mediaBadge.fill}`}
                        >
                          {mediaBadge.label}
                        </span>
                      )}
                      {webBadge ? (
                        <span
                          className={`px-1 py-[1px] rounded border border-current/55 text-[9px] font-black leading-none ${webBadge.fill}`}
                        >
                          {webBadge.label}
                        </span>
                      ) : ref.source === 'linked' || matchedLink ? (
                        <span className="px-1 py-[1px] rounded border border-current/45 fill-cream text-[9px] font-black leading-none">
                          {t('wall.localBadge')}
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold opacity-65">
                          {formatFileSize(ref.sizeBytes || ref.size)}
                        </span>
                      )}

                      {showLocalReveal && revealTarget && (
                        <button
                          type="button"
                          onClick={() => onRevealPath(revealTarget)}
                          title={t('wall.revealTitle')}
                          aria-label={t('wall.revealAria')}
                          className="p-0.5 rounded border border-current/45 fill-paper hover:bg-[var(--fill-sky)] cursor-pointer"
                        >
                          <ExternalLink className="w-2.5 h-2.5" />
                        </button>
                      )}
                      {matchedLink && canMountLocalDir ? (
                        <button
                          type="button"
                          disabled={unlinkingId === matchedLink.id}
                          onClick={() => onUnlink(matchedLink)}
                          title={t('wall.unlinkTitle')}
                          aria-label={t('wall.unlink')}
                          className="p-0.5 rounded border border-current/45 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer disabled:opacity-45"
                        >
                          <Unlink className="w-2.5 h-2.5" />
                        </button>
                      ) : onDeleteSource ? (
                        <button
                          type="button"
                          disabled={deletingRefName === refName}
                          onClick={() => onDeleteSource(ref)}
                          title={t('wall.refDeleteTitle')}
                          aria-label={t('wall.refDeleteAria')}
                          className="p-0.5 rounded border border-current/45 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer disabled:opacity-45"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {/* Fallback rows if a file link is not yet represented in references */}
              {canMountLocalDir &&
                orphanFileLinks.map((link) => (
                <div
                  key={link.id}
                  title={link.localPath}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border border-current/60 fill-cream text-[10.5px]"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <HardDrive className="w-3 h-3 shrink-0" />
                    <span className="font-black truncate">{link.label}</span>
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="px-1 py-[1px] rounded border border-current/45 fill-mint text-[9px] font-black leading-none">
                      {t('wall.localBadge')}
                    </span>
                    {showLocalReveal && (
                      <button
                        type="button"
                        onClick={() => onRevealPath(link.localPath)}
                        title={t('wall.revealTitle')}
                        aria-label={t('wall.revealAria')}
                        className="p-0.5 rounded border border-current/45 fill-paper hover:bg-[var(--fill-sky)] cursor-pointer"
                      >
                        <ExternalLink className="w-2.5 h-2.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={unlinkingId === link.id}
                      onClick={() => onUnlink(link)}
                      title={t('wall.unlinkTitle')}
                      aria-label={t('wall.unlink')}
                      className="p-0.5 rounded border border-current/45 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer disabled:opacity-45"
                    >
                      <Unlink className="w-2.5 h-2.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Single Clean Footer Action Row */}
          {references.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {!canMountLocalDir && onTriggerUpload && (
                <button
                  type="button"
                  onClick={onTriggerUpload}
                  className="ink-btn fill-sky py-1 px-2 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Paperclip className="w-3 h-3 shrink-0" />
                  {t('wall.refQuickUpload')}
                </button>
              )}
              {!canMountLocalDir && onOpenUrlImport && (
                <button
                  type="button"
                  onClick={onOpenUrlImport}
                  className="ink-btn fill-paper py-1 px-2 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Globe className="w-3 h-3 shrink-0" />
                  {t('wall.refQuickUrl')}
                </button>
              )}
              <button
                type="button"
                disabled={reindexing}
                onClick={onReindex}
                title={t('wall.reindexTitle')}
                className="ink-btn fill-paper py-1 px-2 text-[10.5px] font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${reindexing ? 'animate-spin' : ''}`} />
                {reindexing ? t('wall.indexing') : t('wall.reindex')}
              </button>
              <button
                type="button"
                onClick={onOpenExtract}
                className="ink-btn fill-lilac flex-1 py-1 px-2 text-[11px] font-black inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Wand2 className="w-3 h-3 shrink-0" />
                {t('wall.extractBtn')}
              </button>
              <button
                type="button"
                disabled={streamingActive}
                onClick={onAskAgentDigest}
                title={t('wall.askAgentRefsTitle')}
                className="ink-btn fill-cream py-1 px-2 text-[11px] font-black inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3 h-3 shrink-0" />
                {streamingActive ? t('wall.readingRefs') : t('wall.askAgent')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ReferenceLibraryPanel;
