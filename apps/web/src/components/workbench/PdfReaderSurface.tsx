import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  CardHighlight,
  HighlightStyle,
  InkRegionContext,
  InkStroke,
  InkToolKind,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FileText,
  Highlighter,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
} from 'pdfjs-dist';
import * as api from '../../lib/api';
import { getReferenceRawUrl, listPluginReferences } from '../../lib/api';
import { isDesktopApp, revealDesktopPath } from '../../lib/desktop';
import {
  captureAnnotatedRegionDataUrl,
  extractInkRegionContext,
} from '../../lib/inkEngine';
import {
  RenderingCancelledException,
  Util,
  extractPdfOutline,
  loadPdfDocument,
  pdfWorkerUrl,
  type PDFDocumentProxy,
  type PdfOutlineItem,
  type RenderTask,
} from '../../lib/pdfLoader';
import { useOSStore } from '../../store/useOSStore';
import {
  InkAnnotationOverlay,
  InkDockControl,
  findScrollAncestor,
  useInkToolSession,
  type InkPageActionHandle,
  type InkToolSession,
} from './InkAnnotationOverlay';
import {
  HighlightInspectorPopover,
  SelectionHighlightBubble,
  type FloatingBubbleCoords,
  type HighlightColor,
} from './SelectionHighlightBubble';
import { useWorkbenchI18n } from './workbenchI18n';

export interface PdfReaderSurfaceProps {
  plugin: KnowledgePluginWithCards;
  card: KnowledgeCard;
  onSelectionChange?: (selectedText: string) => void;
  onOpenAgentMobile?: () => void;
}

interface PdfTextLine {
  id: string;
  text: string;
  leftPct: number;
  topPct: number;
  fontSizeRatio: number;
  angleRad: number;
}

const PDF_RESIZE_RASTER_DEBOUNCE_MS = 160;

function openPdfLoadingTask(url: string): PDFDocumentLoadingTask {
  if (url.startsWith('blob:') || url.startsWith('data:')) {
    if (GlobalWorkerOptions.workerSrc !== pdfWorkerUrl) {
      GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    }
    return getDocument({
      url,
      disableRange: true,
      disableStream: true,
      disableAutoFetch: false,
      useSystemFonts: true,
      isEvalSupported: false,
    });
  }
  return loadPdfDocument(url);
}

interface PdfPageEntry {
  strokes: InkStroke[];
  canvasEl: HTMLCanvasElement | null;
  containerEl: HTMLElement | null;
  updatedAt: string;
}

const HIGHLIGHT_FILL_MAP: Record<HighlightColor, string> = {
  yellow: 'hl-yellow',
  mint: 'hl-mint',
  coral: 'hl-coral',
  sky: 'hl-sky',
};

const EMPTY_HIGHLIGHTS: CardHighlight[] = [];
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 2.2;
const ZOOM_STEP = 0.15;
const OUTLINE_VISIBLE_LIMIT = 18;

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function computeAnchoredBubbleCoords(
  targetRect: DOMRect,
  hostRect: DOMRect
): FloatingBubbleCoords {
  const relTop = targetRect.top - hostRect.top;
  const relBottom = targetRect.bottom - hostRect.top;
  const centerX = (targetRect.left + targetRect.right) / 2 - hostRect.left;
  const marginX = Math.min(165, Math.max(80, hostRect.width / 2 - 8));
  const clampedLeft = Math.min(
    Math.max(marginX, centerX),
    Math.max(marginX, hostRect.width - marginX)
  );
  if (relTop > 96) {
    return { top: relTop - 8, left: clampedLeft, placement: 'above' };
  }
  return { top: relBottom + 8, left: clampedLeft, placement: 'below' };
}

/**
 * Groups PDF.js text items into crisp horizontal visual lines rendered as <p> blocks
 * so both mouse selection and extractInkRegionContext spatial matching work cleanly.
 */
function buildPdfTextLines(
  rawItems: unknown[],
  viewportTransform: number[],
  viewportWidth: number,
  viewportHeight: number
): PdfTextLine[] {
  interface RawPiece {
    str: string;
    x: number;
    y: number;
    fontSize: number;
    angle: number;
  }

  const pieces: RawPiece[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { str?: unknown; transform?: unknown };
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    if (!Array.isArray(item.transform) || item.transform.length < 6) continue;

    const tx = Util.transform(viewportTransform, item.transform as number[]);
    const fontSize = Math.max(6, Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]));
    const angle = Math.atan2(tx[1], tx[0]);
    pieces.push({
      str: item.str,
      x: tx[4],
      y: tx[5] - fontSize,
      fontSize,
      angle,
    });
  }

  if (pieces.length === 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return [];
  }

  const lines: PdfTextLine[] = [];
  let currGroup: RawPiece[] = [];

  const flushGroup = () => {
    if (currGroup.length === 0) return;
    const text = currGroup
      .map((p) => p.str)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) {
      currGroup = [];
      return;
    }
    const first = currGroup[0];
    let minX = first.x;
    let minY = first.y;
    let avgFont = 0;
    for (const p of currGroup) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      avgFont += p.fontSize;
    }
    avgFont /= currGroup.length;
    lines.push({
      id: `ln-${lines.length}`,
      text,
      leftPct: clamp((minX / viewportWidth) * 100, 0, 99),
      topPct: clamp((minY / viewportHeight) * 100, 0, 99),
      fontSizeRatio: clamp(avgFont / viewportWidth, 0.005, 0.14),
      angleRad: Math.abs(first.angle) > 0.05 ? first.angle : 0,
    });
    currGroup = [];
  };

  for (const piece of pieces) {
    if (currGroup.length === 0) {
      currGroup.push(piece);
      continue;
    }
    const anchor = currGroup[currGroup.length - 1];
    const sameBaseline =
      Math.abs(piece.y - anchor.y) <= Math.max(4, anchor.fontSize * 0.55) &&
      Math.abs(piece.angle - anchor.angle) < 0.08;
    if (sameBaseline) {
      currGroup.push(piece);
    } else {
      flushGroup();
      currGroup.push(piece);
    }
  }
  flushGroup();

  return lines;
}

interface PdfPageViewProps {
  pdfDoc: PDFDocumentProxy;
  cardId: string;
  pageNumber: number;
  shouldRender: boolean;
  displayWidth: number;
  rasterWidth: number;
  defaultAspectRatio: number;
  inkSession: InkToolSession;
  pageStrokeCount: number;
  onRegisterEl: (pageNumber: number, el: HTMLDivElement | null) => void;
  onPageActive: (pageNumber: number, handle: InkPageActionHandle) => void;
  onPageStrokesUpdate: (
    pageNumber: number,
    strokes: InkStroke[],
    dirtyForVision: boolean,
    canvasEl: HTMLCanvasElement | null,
    containerEl: HTMLElement | null
  ) => void;
}

const PdfPageView = memo(function PdfPageView({
  pdfDoc,
  cardId,
  pageNumber,
  shouldRender,
  displayWidth,
  rasterWidth,
  defaultAspectRatio,
  inkSession,
  pageStrokeCount,
  onRegisterEl,
  onPageActive,
  onPageStrokesUpdate,
}: PdfPageViewProps) {
  const { t } = useWorkbenchI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasRenderedRef = useRef(false);
  const textLoadedDocRef = useRef<PDFDocumentProxy | null>(null);
  const [aspectRatio, setAspectRatio] = useState<number>(defaultAspectRatio);
  const [textLines, setTextLines] = useState<PdfTextLine[]>([]);
  const [initialRendering, setInitialRendering] = useState(false);

  const safeDisplayWidth = Math.max(220, Math.round(displayWidth));
  const safeDisplayHeight = Math.max(
    260,
    Math.round(safeDisplayWidth / Math.max(0.3, aspectRatio))
  );
  const safeRasterWidth = Math.max(220, Math.round(rasterWidth));

  // Reset rendered bitmap flag whenever document/page identity changes
  useEffect(() => {
    hasRenderedRef.current = false;
    textLoadedDocRef.current = null;
  }, [pdfDoc, pageNumber]);

  // Double-buffered high-DPI PDF rasterization:
  // Renders into an offscreen canvas and atomically blits onto the visible canvas
  // so fast resize never blanks the page or flashes the white loading overlay.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!shouldRender) {
      hasRenderedRef.current = false;
      textLoadedDocRef.current = null;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      setTextLines([]);
      setInitialRendering(false);
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let offscreen: HTMLCanvasElement | null = null;

    if (!hasRenderedRef.current) {
      setInitialRendering(true);
    }

    void pdfDoc
      .getPage(pageNumber)
      .then(async (page) => {
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        if (baseVp.width > 0 && baseVp.height > 0) {
          const nextRatio = baseVp.width / baseVp.height;
          setAspectRatio((prev) =>
            Math.abs(prev - nextRatio) > 0.005 ? nextRatio : prev
          );
        }

        const cssScale = baseVp.width > 0 ? safeRasterWidth / baseVp.width : 1;
        const viewport = page.getViewport({ scale: cssScale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const targetW = Math.max(1, Math.floor(viewport.width * dpr));
        const targetH = Math.max(1, Math.floor(viewport.height * dpr));

        offscreen = document.createElement('canvas');
        offscreen.width = targetW;
        offscreen.height = targetH;
        const offCtx = offscreen.getContext('2d');
        if (!offCtx || cancelled) return;

        renderTask = page.render({
          canvasContext: offCtx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (cancelled) return;

        const targetCanvas = canvasRef.current;
        if (targetCanvas) {
          targetCanvas.width = targetW;
          targetCanvas.height = targetH;
          const targetCtx = targetCanvas.getContext('2d');
          if (targetCtx) {
            targetCtx.drawImage(offscreen, 0, 0);
          }
          hasRenderedRef.current = true;
        }

        // Release offscreen buffer immediately after atomic blit
        offscreen.width = 0;
        offscreen.height = 0;
        offscreen = null;
        setInitialRendering(false);

        // Extract scale-invariant text lines once per rendered page/doc
        if (textLoadedDocRef.current !== pdfDoc) {
          const textContent = await page.getTextContent();
          if (cancelled) return;
          const lines = buildPdfTextLines(
            textContent.items,
            viewport.transform,
            viewport.width,
            viewport.height
          );
          textLoadedDocRef.current = pdfDoc;
          setTextLines(lines);
        }
      })
      .catch((err) => {
        if (cancelled || err instanceof RenderingCancelledException) return;
        setInitialRendering(false);
      });

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // Ignore cancel error
        }
      }
      if (offscreen) {
        offscreen.width = 0;
        offscreen.height = 0;
        offscreen = null;
      }
    };
  }, [pdfDoc, pageNumber, safeRasterWidth, shouldRender]);

  const handleLocalPageActive = useCallback(
    (handle: InkPageActionHandle) => {
      onPageActive(pageNumber, handle);
    },
    [onPageActive, pageNumber]
  );

  const handleLocalStrokesUpdate = useCallback(
    (
      nextStrokes: InkStroke[],
      dirtyForVision: boolean,
      containerEl: HTMLElement | null
    ) => {
      onPageStrokesUpdate(
        pageNumber,
        nextStrokes,
        dirtyForVision,
        canvasRef.current,
        containerEl
      );
    },
    [onPageStrokesUpdate, pageNumber]
  );

  return (
    <div
      ref={(el) => onRegisterEl(pageNumber, el)}
      data-pdf-page={pageNumber}
      className="mx-auto flex flex-col items-center gap-1"
      style={{ width: safeDisplayWidth }}
    >
      {/* Page Number Header Strip */}
      <div
        data-ink-overlay="true"
        className="w-full flex items-center justify-between px-1 text-[10.5px] font-black opacity-75"
      >
        <span>{t('pdf.pageLabel', { page: pageNumber })}</span>
        {pageStrokeCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-full border border-current/60 fill-mint text-[9.5px] leading-none">
            {t('pdf.pageAnnotatedBadge', { count: pageStrokeCount })}
          </span>
        )}
      </div>

      {/* Exact Aspect-Ratio Page Container Wrapped in Lightweight Page-Scoped Ink Layer */}
      <div
        className="relative w-full rounded-xl border-2 border-current bg-white shadow-[3px_3px_0_var(--shadow-ink)] overflow-hidden"
        style={{ width: safeDisplayWidth, height: safeDisplayHeight }}
      >
        {shouldRender ? (
          <InkAnnotationOverlay
            targetKey={`pdf:${cardId}:p${pageNumber}`}
            anchorKind="page"
            anchorTargetId={`p-${pageNumber}`}
            sharedSession={inkSession}
            hideDock
            enableShortcuts={false}
            mediaElRef={canvasRef}
            onPageActive={handleLocalPageActive}
            onStrokesUpdate={handleLocalStrokesUpdate}
            className="w-full h-full"
          >
            {/* High-DPI Rendered PDF Canvas (CSS-scaled smoothly during resize drag) */}
            <canvas
              ref={canvasRef}
              style={{ width: '100%', height: 'auto' }}
              className="block w-full h-auto bg-white select-none"
            />

            {/* Aligned Transparent Selectable Text Layer (<p> lines for smooth selection + AI ink region context) */}
            {textLines.length > 0 && (
              <div
                className="absolute inset-0 z-10 overflow-hidden select-text"
                style={{ pointerEvents: inkSession.isDrawMode ? 'none' : 'auto' }}
              >
                {textLines.map((ln) => (
                  <p
                    key={ln.id}
                    className="m-0 p-0 absolute whitespace-pre leading-none text-transparent selection:bg-[#FFE77A]/55"
                    style={{
                      left: `${ln.leftPct}%`,
                      top: `${ln.topPct}%`,
                      fontSize: `${clamp(ln.fontSizeRatio * safeDisplayWidth, 6, 72)}px`,
                      transform:
                        ln.angleRad !== 0
                          ? `rotate(${ln.angleRad}rad)`
                          : undefined,
                      transformOrigin: '0% 0%',
                    }}
                  >
                    {ln.text}
                  </p>
                ))}
              </div>
            )}

            {initialRendering && (
              <div
                data-ink-overlay="true"
                className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-white/75"
              >
                <span className="px-2.5 py-1 rounded-xl border-[1.5px] border-current fill-cream text-xs font-black inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {t('pdf.renderingPage', { page: pageNumber })}
                </span>
              </div>
            )}
          </InkAnnotationOverlay>
        ) : (
          /* Lightweight Aspect-Ratio Placeholder When Off-Screen */
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[#FAF6EC] text-[var(--ink)] opacity-60">
            <FileText className="w-6 h-6" />
            <span className="text-xs font-black">
              {t('pdf.pageLabel', { page: pageNumber })}
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

export function PdfReaderSurface({
  plugin,
  card,
  onSelectionChange,
  onOpenAgentMobile,
}: PdfReaderSurfaceProps) {
  const { t } = useWorkbenchI18n();
  const desktopMode = useMemo(() => isDesktopApp(), []);

  const surfaceHostRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const pageInkMapRef = useRef<Map<number, PdfPageEntry>>(new Map());
  const pageHandlesRef = useRef<Map<number, InkPageActionHandle>>(new Map());
  const lastPageTimerRef = useRef<number | null>(null);
  const initialJumpDoneRef = useRef<string | null>(null);
  const activeInkPageRef = useRef<number>(1);

  const inkSession = useInkToolSession(false);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [totalPages, setTotalPages] = useState<number>(
    card.pdfMeta?.totalPages ?? 0
  );
  const [defaultAspectRatio, setDefaultAspectRatio] = useState<number>(
    612 / 792
  );
  const [outline, setOutline] = useState<PdfOutlineItem[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineFilter, setOutlineFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [currentPage, setCurrentPage] = useState<number>(
    Math.max(1, card.pdfMeta?.lastPage ?? 1)
  );
  const [pageInput, setPageInput] = useState<string>(
    String(Math.max(1, card.pdfMeta?.lastPage ?? 1))
  );
  const [visiblePages, setVisiblePages] = useState<Set<number>>(
    () => new Set([Math.max(1, card.pdfMeta?.lastPage ?? 1)])
  );

  const [zoomMode, setZoomMode] = useState<'fit' | 'manual'>('fit');
  const [manualScale, setManualScale] = useState<number>(1);
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [settledContainerWidth, setSettledContainerWidth] = useState<number>(640);
  const [viewportHeight, setViewportHeight] = useState<number>(520);
  const [localPdfPath, setLocalPdfPath] = useState<string | null>(null);
  const hasInitialMeasureRef = useRef(false);

  // Shared dock active page state + per-page stroke badges
  const [dockActionState, setDockActionState] = useState<{
    pageNumber: number;
    canUndo: boolean;
    canRedo: boolean;
    pageStrokeCount: number;
  }>({ pageNumber: 1, canUndo: false, canRedo: false, pageStrokeCount: 0 });
  const [pageStrokeCounts, setPageStrokeCounts] = useState<
    Record<number, number>
  >({});

  // Text selection & saved highlights tray
  const [selectedText, setSelectedText] = useState('');
  const [selectionCoords, setSelectionCoords] =
    useState<FloatingBubbleCoords | null>(null);
  const [preferredStyle, setPreferredStyle] =
    useState<HighlightStyle>('highlight');
  const [highlightsTrayOpen, setHighlightsTrayOpen] = useState(false);
  const [inspectingHighlight, setInspectingHighlight] = useState<{
    id: string;
    coords: FloatingBubbleCoords;
  } | null>(null);

  const updateCard = useOSStore((s) => s.updateCard);
  const addSticky = useOSStore((s) => s.addSticky);
  const setPendingAgentDraft = useOSStore((s) => s.setPendingAgentDraft);
  const setCardInkAwareness = useOSStore((s) => s.setCardInkAwareness);

  const sourceRefName = card.pdfMeta?.sourceRefName;

  const highlights = card.highlights ?? EMPTY_HIGHLIGHTS;
  const inspectedHighlightObj = useMemo(() => {
    if (!inspectingHighlight) return null;
    return highlights.find((h) => h.id === inspectingHighlight.id) ?? null;
  }, [highlights, inspectingHighlight]);

  const totalStrokeCount = useMemo(
    () =>
      Object.values(pageStrokeCounts).reduce((sum, count) => sum + count, 0),
    [pageStrokeCounts]
  );

  // Measure available width & scrollport height via rAF-coalesced ResizeObserver (no redundant window.resize)
  useEffect(() => {
    const host = surfaceHostRef.current;
    if (!host) return;
    const scrollParent = findScrollAncestor(host);
    let rafId: number | null = null;

    const measure = () => {
      const w = Math.max(220, host.clientWidth - 12);
      setContainerWidth((prev) => (Math.abs(prev - w) > 2 ? w : prev));
      if (!hasInitialMeasureRef.current) {
        hasInitialMeasureRef.current = true;
        setSettledContainerWidth(w);
      }
      const visH = scrollParent
        ? Math.max(240, scrollParent.clientHeight - 24)
        : Math.max(240, host.clientHeight);
      setViewportHeight((prev) => (prev === visH ? prev : visH));
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };

    measure();
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(host);
    if (scrollParent) ro.observe(scrollParent);
    return () => {
      ro.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  // Trailing-debounce container width for offscreen canvas re-rasterization (~160ms)
  useEffect(() => {
    if (settledContainerWidth === containerWidth) return;
    const timerId = window.setTimeout(() => {
      setSettledContainerWidth(containerWidth);
    }, PDF_RESIZE_RASTER_DEBOUNCE_MS);
    return () => window.clearTimeout(timerId);
  }, [containerWidth, settledContainerWidth]);

  // Resolve local disk path for Desktop "Open Source File" button
  useEffect(() => {
    let cancelled = false;
    setLocalPdfPath(null);
    if (!desktopMode || !sourceRefName) return;
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (cancelled) return;
        const match = res.files.find(
          (f) => (f.name || f.filename) === sourceRefName
        );
        if (match?.localPath) {
          setLocalPdfPath(match.localPath);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [desktopMode, plugin.id, sourceRefName]);

  // Load PDF document via local offline pdfjs-dist worker (HTTP Range or local blob: URL)
  useEffect(() => {
    pageInkMapRef.current.clear();
    pageHandlesRef.current.clear();
    setPageStrokeCounts({});
    setDockActionState({
      pageNumber: 1,
      canUndo: false,
      canRedo: false,
      pageStrokeCount: 0,
    });
    setOutline([]);
    setOutlineOpen(false);
    setOutlineFilter('');
    setSelectedText('');
    setSelectionCoords(null);
    setInspectingHighlight(null);
    initialJumpDoneRef.current = null;

    if (!sourceRefName) {
      setPdfDoc(null);
      setTotalPages(0);
      setLoading(false);
      setLoadError(null);
      return;
    }

    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let loadedDoc: PDFDocumentProxy | null = null;
    setLoading(true);
    setLoadError(null);

    const resolveMediaUrl = (
      api as {
        resolveReferenceMediaUrl?: (
          pId: string,
          refName: string
        ) => Promise<string>;
      }
    ).resolveReferenceMediaUrl;

    void Promise.resolve()
      .then(() =>
        resolveMediaUrl
          ? resolveMediaUrl(plugin.id, sourceRefName)
          : getReferenceRawUrl(plugin.id, sourceRefName)
      )
      .then((resolvedUrl) => {
        if (cancelled) return null;
        if (!resolvedUrl) {
          throw new Error(t('pdf.missingSource'));
        }
        loadingTask = openPdfLoadingTask(resolvedUrl);
        return loadingTask.promise;
      })
      .then(async (doc) => {
        if (!doc) return;
        if (cancelled) {
          void doc.destroy().catch(() => {});
          return;
        }
        loadedDoc = doc;
        const pagesCount = doc.numPages;
        setPdfDoc(doc);
        setTotalPages(pagesCount);

        const safeInitialPage = clamp(
          card.pdfMeta?.lastPage ?? 1,
          1,
          Math.max(1, pagesCount)
        );
        setCurrentPage(safeInitialPage);
        setPageInput(String(safeInitialPage));
        setVisiblePages(new Set([safeInitialPage]));
        activeInkPageRef.current = safeInitialPage;

        try {
          const p1 = await doc.getPage(1);
          if (!cancelled) {
            const vp = p1.getViewport({ scale: 1 });
            if (vp.width > 0 && vp.height > 0) {
              setDefaultAspectRatio(vp.width / vp.height);
            }
          }
        } catch {
          // Keep default Letter aspect ratio
        }

        const toc = await extractPdfOutline(doc);
        if (!cancelled) {
          setOutline(toc);
          setLoading(false);
        }

        // Persist totalPages once if missing/changed
        if (
          !cancelled &&
          sourceRefName &&
          card.pdfMeta?.totalPages !== pagesCount
        ) {
          void updateCard(plugin.id, card.id, {
            pdfMeta: {
              sourceRefName,
              totalPages: pagesCount,
              lastPage: safeInitialPage,
            },
          });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setPdfDoc(null);
        setLoading(false);
        setLoadError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy().catch(() => {});
      }
      if (loadedDoc) {
        void loadedDoc.destroy().catch(() => {});
      }
    };
    // Intentionally keyed on plugin.id, sourceRefName, card.id, reloadTick so lastPage saves never reload the PDF
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugin.id, sourceRefName, card.id, reloadTick]);

  // Jump once to persisted lastPage after pages mount
  useEffect(() => {
    if (!pdfDoc || totalPages <= 1) return;
    if (initialJumpDoneRef.current === card.id) return;
    initialJumpDoneRef.current = card.id;
    const targetPage = clamp(card.pdfMeta?.lastPage ?? 1, 1, totalPages);
    if (targetPage > 1) {
      window.requestAnimationFrame(() => {
        const el = pageElsRef.current.get(targetPage);
        el?.scrollIntoView({ behavior: 'auto', block: 'start' });
      });
    }
  }, [card.id, card.pdfMeta?.lastPage, pdfDoc, totalPages]);

  // Single IntersectionObserver driving lazy canvas rendering & active page tracking
  useEffect(() => {
    if (!pdfDoc || totalPages <= 0) return;
    const host = surfaceHostRef.current;
    if (!host) return;
    const scrollParent = findScrollAncestor(host);
    const ratios = new Map<number, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const pageAttr = entry.target.getAttribute('data-pdf-page');
          const pNum = pageAttr ? Number(pageAttr) : NaN;
          if (!Number.isFinite(pNum)) continue;
          if (entry.isIntersecting) {
            ratios.set(pNum, entry.intersectionRatio);
          } else {
            ratios.delete(pNum);
          }
          changed = true;
        }
        if (!changed) return;

        const nextVisible = new Set<number>(ratios.keys());
        if (nextVisible.size > 0) {
          setVisiblePages(nextVisible);
          let bestPage = activeInkPageRef.current;
          let bestRatio = -1;
          for (const [pNum, ratio] of ratios.entries()) {
            if (ratio > bestRatio) {
              bestRatio = ratio;
              bestPage = pNum;
            }
          }
          setCurrentPage(bestPage);
          setPageInput(String(bestPage));
        }
      },
      {
        root: scrollParent,
        rootMargin: '400px 0px',
        threshold: [0, 0.25, 0.6],
      }
    );

    for (const el of pageElsRef.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [pdfDoc, totalPages]);

  // Debounced persistence of lastPage when user scrolls/navigates
  useEffect(() => {
    if (!pdfDoc || !sourceRefName || totalPages <= 0) return;
    if (card.pdfMeta?.lastPage === currentPage) return;
    if (lastPageTimerRef.current !== null) {
      window.clearTimeout(lastPageTimerRef.current);
    }
    lastPageTimerRef.current = window.setTimeout(() => {
      lastPageTimerRef.current = null;
      void updateCard(plugin.id, card.id, {
        pdfMeta: {
          sourceRefName,
          totalPages,
          lastPage: currentPage,
        },
      });
    }, 1200);
    return () => {
      if (lastPageTimerRef.current !== null) {
        window.clearTimeout(lastPageTimerRef.current);
      }
    };
  }, [
    card.id,
    card.pdfMeta?.lastPage,
    currentPage,
    pdfDoc,
    plugin.id,
    sourceRefName,
    totalPages,
    updateCard,
  ]);

  // Close outline/inspector popover on Escape
  useEffect(() => {
    if (!outlineOpen && !inspectingHighlight) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOutlineOpen(false);
        setInspectingHighlight(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectingHighlight, outlineOpen]);

  const renderPages = useMemo(() => {
    const out = new Set<number>();
    const bases = visiblePages.size > 0 ? visiblePages : new Set([currentPage]);
    for (const p of bases) {
      for (let offset = -2; offset <= 2; offset += 1) {
        const candidate = p + offset;
        if (candidate >= 1 && candidate <= totalPages) {
          out.add(candidate);
        }
      }
    }
    return out;
  }, [currentPage, totalPages, visiblePages]);

  const registerPageEl = useCallback(
    (pageNumber: number, el: HTMLDivElement | null) => {
      if (el) {
        pageElsRef.current.set(pageNumber, el);
      } else {
        pageElsRef.current.delete(pageNumber);
      }
    },
    []
  );

  // Sync shared dock active-page Undo/Redo/Clear handles
  const handlePageActive = useCallback(
    (pageNumber: number, handle: InkPageActionHandle) => {
      activeInkPageRef.current = pageNumber;
      pageHandlesRef.current.set(pageNumber, handle);
      setDockActionState({
        pageNumber,
        canUndo: handle.canUndo,
        canRedo: handle.canRedo,
        pageStrokeCount: handle.strokeCount,
      });
    },
    []
  );

  // Aggregate multi-page PDF ink awareness + live high-DPI canvas snapshot for AI!
  const handlePageStrokesUpdate = useCallback(
    (
      pageNumber: number,
      strokes: InkStroke[],
      dirtyForVision: boolean,
      canvasEl: HTMLCanvasElement | null,
      containerEl: HTMLElement | null
    ) => {
      if (strokes.length === 0) {
        pageInkMapRef.current.delete(pageNumber);
      } else {
        let latest = '';
        for (const s of strokes) {
          if (s.createdAt && s.createdAt > latest) latest = s.createdAt;
        }
        pageInkMapRef.current.set(pageNumber, {
          strokes,
          canvasEl,
          containerEl,
          updatedAt: latest || new Date().toISOString(),
        });
      }

      setPageStrokeCounts((prev) => {
        if ((prev[pageNumber] ?? 0) === strokes.length) return prev;
        return { ...prev, [pageNumber]: strokes.length };
      });

      const entries = Array.from(pageInkMapRef.current.entries()).sort(
        (a, b) => a[0] - b[0]
      );
      if (entries.length === 0) {
        setCardInkAwareness(card.id, null);
        return;
      }

      const toolsSet = new Set<InkToolKind>();
      const colorsSet = new Set<string>();
      const allExcerpts: InkRegionContext['circledExcerpts'] = [];
      let totalCount = 0;
      let latestUpdatedAt = '';

      for (const [pNum, entry] of entries) {
        totalCount += entry.strokes.length;
        if (entry.updatedAt > latestUpdatedAt) {
          latestUpdatedAt = entry.updatedAt;
        }
        const pageCtx = extractInkRegionContext(entry.containerEl, entry.strokes);
        if (pageCtx) {
          for (const tool of pageCtx.toolsUsed) toolsSet.add(tool);
          for (const color of pageCtx.colorsUsed) colorsSet.add(color);
          for (const ex of pageCtx.circledExcerpts) {
            if (allExcerpts.length < 12) {
              allExcerpts.push({
                ...ex,
                text: `[P.${pNum}] ${ex.text}`,
              });
            }
          }
        }
      }

      const focusEntry =
        pageInkMapRef.current.get(pageNumber) ?? entries[entries.length - 1][1];
      const focusPageNum = pageInkMapRef.current.has(pageNumber)
        ? pageNumber
        : entries[entries.length - 1][0];
      const focusStrokes = focusEntry.strokes;

      const aggregatedContext: InkRegionContext = {
        strokeCount: totalCount,
        toolsUsed: Array.from(toolsSet),
        colorsUsed: Array.from(colorsSet),
        circledExcerpts: allExcerpts,
        updatedAt: latestUpdatedAt || new Date().toISOString(),
      };

      setCardInkAwareness(card.id, {
        context: aggregatedContext,
        captureSnapshot: () =>
          captureAnnotatedRegionDataUrl({
            mediaEl: focusEntry.canvasEl,
            containerEl: focusEntry.canvasEl ? undefined : focusEntry.containerEl,
            strokes: focusStrokes,
            title: `${card.title} (P.${focusPageNum})`,
          }),
        dirtyForVision,
      });
    },
    [card.id, card.title, setCardInkAwareness]
  );

  const scrollToPage = useCallback(
    (target: number) => {
      if (totalPages <= 0) return;
      const clamped = clamp(Math.floor(target), 1, totalPages);
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      setVisiblePages((prev) => {
        const next = new Set(prev);
        next.add(clamped);
        return next;
      });
      setOutlineOpen(false);
      window.requestAnimationFrame(() => {
        const el = pageElsRef.current.get(clamped);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    },
    [totalPages]
  );

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (Number.isFinite(parsed)) {
      scrollToPage(parsed);
    } else {
      setPageInput(String(currentPage));
    }
  };

  const clearSelectionPopup = useCallback(() => {
    setSelectedText('');
    setSelectionCoords(null);
    onSelectionChange?.('');
  }, [onSelectionChange]);

  const handleCaptureSelection = useCallback(() => {
    if (inkSession.isDrawMode) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      clearSelectionPopup();
      return;
    }
    const host = surfaceHostRef.current;
    if (
      host &&
      sel.anchorNode &&
      sel.focusNode &&
      host.contains(sel.anchorNode) &&
      host.contains(sel.focusNode)
    ) {
      const cleaned = sel.toString().replace(/\s+/g, ' ').trim();
      if (cleaned.length >= 2 && cleaned.length <= 240) {
        const range = sel.getRangeAt(0);
        const selRect = range.getBoundingClientRect();
        const hostRect = host.getBoundingClientRect();
        if (selRect.width > 0 || selRect.height > 0) {
          setInspectingHighlight(null);
          setSelectedText(cleaned);
          setSelectionCoords(computeAnchoredBubbleCoords(selRect, hostRect));
          onSelectionChange?.(cleaned);
          return;
        }
      }
    }
    clearSelectionPopup();
  }, [clearSelectionPopup, inkSession.isDrawMode, onSelectionChange]);

  const handleApplyHighlight = async (
    color: HighlightColor,
    style: HighlightStyle,
    note?: string
  ) => {
    const text = selectedText.trim();
    if (!text) return;
    const existing = highlights.find((h) => h.text === text);
    const nextItem: CardHighlight = {
      id:
        existing?.id ??
        `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      color,
      style,
      note: note ?? existing?.note,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    const nextHighlights = [
      ...highlights.filter((h) => h.text !== text),
      nextItem,
    ];
    clearSelectionPopup();
    window.getSelection()?.removeAllRanges();
    await updateCard(plugin.id, card.id, { highlights: nextHighlights });
  };

  const handleUpdateHighlight = async (
    highlightId: string,
    patch: Partial<Pick<CardHighlight, 'color' | 'style' | 'note'>>
  ) => {
    const nextHighlights = highlights.map((h) =>
      h.id === highlightId ? { ...h, ...patch } : h
    );
    await updateCard(plugin.id, card.id, { highlights: nextHighlights });
  };

  const handleRemoveHighlight = async (highlightId: string) => {
    if (inspectingHighlight?.id === highlightId) {
      setInspectingHighlight(null);
    }
    const nextHighlights = highlights.filter((h) => h.id !== highlightId);
    await updateCard(plugin.id, card.id, { highlights: nextHighlights });
  };

  const handleAskAiAboutQuote = (text: string, note?: string) => {
    const draft = note
      ? t('markdown.askAiPromptWithNote', { text, note })
      : t('markdown.askAiPrompt', { text });
    setPendingAgentDraft(draft);
    clearSelectionPopup();
    setInspectingHighlight(null);
    window.getSelection()?.removeAllRanges();
    onOpenAgentMobile?.();
  };

  const handlePinQuoteSticky = (text: string) => {
    void addSticky(card.title, text, card.accent, plugin.id, card.id);
  };

  const displayPageWidth = useMemo(() => {
    const fitW = clamp(containerWidth, 220, 880);
    if (zoomMode === 'fit') return fitW;
    return clamp(Math.round(fitW * manualScale), 220, 1480);
  }, [containerWidth, manualScale, zoomMode]);

  const rasterPageWidth = useMemo(() => {
    const fitW = clamp(settledContainerWidth, 220, 880);
    if (zoomMode === 'fit') return fitW;
    return clamp(Math.round(fitW * manualScale), 220, 1480);
  }, [settledContainerWidth, manualScale, zoomMode]);

  const effectiveZoomPct =
    zoomMode === 'fit' ? 100 : Math.round(manualScale * 100);

  const filteredOutline = useMemo(() => {
    const q = outlineFilter.trim().toLowerCase();
    if (!q) return outline;
    return outline.filter((item) => item.title.toLowerCase().includes(q));
  }, [outline, outlineFilter]);

  const visibleOutlineItems = filteredOutline.slice(0, OUTLINE_VISIBLE_LIMIT);
  const hiddenOutlineCount = Math.max(
    0,
    filteredOutline.length - visibleOutlineItems.length
  );

  const pageNumbers = useMemo(
    () => Array.from({ length: totalPages }, (_, idx) => idx + 1),
    [totalPages]
  );

  const activeDockHandle = pageHandlesRef.current.get(
    dockActionState.pageNumber
  );

  if (!sourceRefName) {
    return (
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="ink-box fill-cream p-5 max-w-md text-center space-y-2">
          <FileText className="w-8 h-8 mx-auto opacity-80" />
          <div className="text-sm font-black">{t('pdf.loadErrorTitle')}</div>
          <p className="text-xs font-bold opacity-80 leading-relaxed m-0">
            {t('pdf.missingSource')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={surfaceHostRef}
      onMouseUp={handleCaptureSelection}
      onTouchEnd={handleCaptureSelection}
      className="relative flex-1 min-w-0 max-w-full flex flex-col gap-2.5 pb-10"
    >
      {/* ONE Shared 4-Edge Magnetic Ink Dock for the Entire PDF Card */}
      <InkDockControl
        session={inkSession}
        viewportHeight={viewportHeight}
        canUndo={dockActionState.canUndo}
        canRedo={dockActionState.canRedo}
        strokeCount={dockActionState.pageStrokeCount}
        aiAwareCount={totalStrokeCount}
        onUndo={() => activeDockHandle?.undo()}
        onRedo={() => activeDockHandle?.redo()}
        onClear={() => activeDockHandle?.clear()}
      />

      {/* Slim Single-Row Top PDF Control Bar (Clean Flex-Wrap, Zero Horizontal Overflow) */}
      <div
        data-ink-overlay="true"
        className="relative z-20 min-w-0 max-w-full rounded-xl border-2 border-current fill-paper px-2.5 py-1.5 shadow-[2px_2px_0_var(--shadow-ink)] flex flex-wrap items-center justify-between gap-1.5"
      >
        {/* Left: Page Nav + Jump + Optional Outline Popover */}
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          <button
            type="button"
            disabled={currentPage <= 1 || totalPages === 0}
            onClick={() => scrollToPage(currentPage - 1)}
            title={t('pdf.prevPageTitle')}
            aria-label={t('pdf.prevPageTitle')}
            className="p-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-cream)] disabled:opacity-35 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <form
            onSubmit={handlePageInputSubmit}
            className="inline-flex items-center gap-1 text-xs font-black"
          >
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed) && parsed !== currentPage) {
                  scrollToPage(parsed);
                } else {
                  setPageInput(String(currentPage));
                }
              }}
              aria-label={t('pdf.pageJumpAria')}
              className="w-10 text-center rounded-md border-[1.5px] border-current fill-paper py-0.5 text-xs font-mono font-black focus:outline-none"
            />
            <span className="font-mono text-[11px] opacity-75">
              / {totalPages || '—'}
            </span>
          </form>

          <button
            type="button"
            disabled={currentPage >= totalPages || totalPages === 0}
            onClick={() => scrollToPage(currentPage + 1)}
            title={t('pdf.nextPageTitle')}
            aria-label={t('pdf.nextPageTitle')}
            className="p-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-cream)] disabled:opacity-35 cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          {outline.length > 0 && (
            <div className="relative ml-1">
              <button
                type="button"
                onClick={() => setOutlineOpen((v) => !v)}
                className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                  outlineOpen
                    ? 'fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'fill-paper hover:bg-[var(--fill-cream)]'
                }`}
              >
                <List className="w-3.5 h-3.5 shrink-0" />
                {t('pdf.outlineBtn')}
              </button>

              {/* Flat 1-Level Filterable Outline Popover (Zero Nested Scrollbox) */}
              {outlineOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-1.5 z-40 w-[290px] max-w-[calc(100vw-2rem)] rounded-xl border-2 border-current fill-paper shadow-[4px_4px_0_var(--shadow-ink)] p-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 pb-1 border-b border-dashed border-current/25">
                    <span className="text-[11px] font-black">
                      {t('pdf.outlineTitle')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOutlineOpen(false)}
                      className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {outline.length > OUTLINE_VISIBLE_LIMIT && (
                    <input
                      type="text"
                      value={outlineFilter}
                      onChange={(e) => setOutlineFilter(e.target.value)}
                      placeholder={t('pdf.outlineFilterPlaceholder')}
                      className="w-full rounded-lg border border-current/60 fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
                    />
                  )}

                  {visibleOutlineItems.length === 0 ? (
                    <div className="py-3 text-center text-[11px] font-bold opacity-70">
                      {t('pdf.outlineNoMatch')}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {visibleOutlineItems.map((item, idx) => (
                        <button
                          key={`${item.pageNumber}-${idx}`}
                          type="button"
                          onClick={() => scrollToPage(item.pageNumber)}
                          style={{
                            paddingLeft: `${8 + Math.min(item.level, 4) * 10}px`,
                          }}
                          className="w-full text-left pr-2 py-1 rounded-lg hover:bg-[var(--fill-cream)] flex items-center justify-between gap-2 text-[11px] font-bold cursor-pointer"
                        >
                          <span className="truncate">{item.title}</span>
                          <span className="font-mono text-[10px] font-black opacity-70 shrink-0">
                            P.{item.pageNumber}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {hiddenOutlineCount > 0 && (
                    <div className="pt-1 border-t border-dashed border-current/25 text-[10px] font-bold opacity-70 text-center">
                      {t('pdf.outlineMoreHint', { count: hiddenOutlineCount })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Zoom Controls + Saved Highlights Pill + Desktop Reveal */}
        <div className="flex flex-wrap items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => {
              setZoomMode('fit');
              setManualScale(1);
            }}
            title={t('pdf.zoomFitTitle')}
            className={`px-2 py-1 rounded-lg border border-current/60 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer ${
              zoomMode === 'fit' ? 'fill-sky' : 'fill-paper hover:bg-[var(--fill-cream)]'
            }`}
          >
            <Maximize2 className="w-3 h-3 shrink-0" />
            {t('pdf.zoomFit')}
          </button>

          <button
            type="button"
            onClick={() => {
              setZoomMode('manual');
              setManualScale((s) =>
                clamp(Math.round((s - ZOOM_STEP) * 100) / 100, MIN_ZOOM, MAX_ZOOM)
              );
            }}
            title={t('pdf.zoomOutTitle')}
            aria-label={t('pdf.zoomOutTitle')}
            className="p-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-cream)] cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>

          <span className="font-mono text-[11px] font-black min-w-[40px] text-center">
            {effectiveZoomPct}%
          </span>

          <button
            type="button"
            onClick={() => {
              setZoomMode('manual');
              setManualScale((s) =>
                clamp(Math.round((s + ZOOM_STEP) * 100) / 100, MIN_ZOOM, MAX_ZOOM)
              );
            }}
            title={t('pdf.zoomInTitle')}
            aria-label={t('pdf.zoomInTitle')}
            className="p-1 rounded-lg border border-current/55 fill-paper hover:bg-[var(--fill-cream)] cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          {highlights.length > 0 && (
            <button
              type="button"
              onClick={() => setHighlightsTrayOpen((v) => !v)}
              title={t('markdown.highlightsPillTitle')}
              className={`px-2 py-1 rounded-lg border border-current/60 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer ${
                highlightsTrayOpen ? 'fill-cream' : 'fill-paper'
              }`}
            >
              <Highlighter className="w-3 h-3 shrink-0" />
              {t('markdown.highlightsPill', { count: highlights.length })}
              {highlightsTrayOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}

          {desktopMode && localPdfPath && (
            <button
              type="button"
              onClick={() => void revealDesktopPath(localPdfPath)}
              title={t('pdf.openSourceFileTitle')}
              className="px-2 py-1 rounded-lg border border-current/60 fill-paper hover:bg-[var(--fill-cream)] text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
            >
              <ExternalLink className="w-3 h-3 shrink-0" />
              {t('pdf.openSourceFile')}
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Saved Highlights & Notes List */}
      {highlightsTrayOpen && highlights.length > 0 && (
        <div
          data-ink-overlay="true"
          className="rounded-xl border-[1.5px] border-current/70 fill-paper p-2 flex flex-wrap items-center gap-1.5"
        >
          {highlights.map((h) => (
            <div
              key={h.id}
              onClick={(e) => {
                e.stopPropagation();
                const host = surfaceHostRef.current;
                if (!host) return;
                setInspectingHighlight({
                  id: h.id,
                  coords: computeAnchoredBubbleCoords(
                    e.currentTarget.getBoundingClientRect(),
                    host.getBoundingClientRect()
                  ),
                });
              }}
              className={`${HIGHLIGHT_FILL_MAP[h.color]} inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-current/50 text-[11px] font-extrabold max-w-[240px] cursor-pointer`}
              title={
                h.note
                  ? t('markdown.hasNoteTooltip', { note: h.note })
                  : h.text
              }
            >
              <span className="truncate">{h.text}</span>
              {h.note && (
                <MessageSquare className="w-2.5 h-2.5 shrink-0 opacity-80" />
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleRemoveHighlight(h.id);
                }}
                aria-label={t('markdown.removeHighlight')}
                className="hover:opacity-100 opacity-65 cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Floating Selection Highlight / Note Bubble */}
      {selectedText && selectionCoords && (
        <SelectionHighlightBubble
          selectedText={selectedText}
          coords={selectionCoords}
          activeStyle={preferredStyle}
          onStyleChange={setPreferredStyle}
          onApplyHighlight={(color, style, note) =>
            void handleApplyHighlight(color, style, note)
          }
          onAskAi={(text) => handleAskAiAboutQuote(text)}
          onPinSticky={handlePinQuoteSticky}
          onClose={() => {
            clearSelectionPopup();
            window.getSelection()?.removeAllRanges();
          }}
        />
      )}

      {/* Clickable Highlight Inspector Popover */}
      {inspectedHighlightObj && inspectingHighlight && (
        <HighlightInspectorPopover
          highlight={inspectedHighlightObj}
          coords={inspectingHighlight.coords}
          onUpdate={(patch) =>
            void handleUpdateHighlight(inspectedHighlightObj.id, patch)
          }
          onDelete={() => void handleRemoveHighlight(inspectedHighlightObj.id)}
          onAskAi={(h) => handleAskAiAboutQuote(h.text, h.note)}
          onClose={() => setInspectingHighlight(null)}
        />
      )}

      {/* Loading / Error / Flat Vertical Page Stack (Owned by KnowledgeSurface Scroll Container!) */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs font-black opacity-80">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span>{t('pdf.loading')}</span>
        </div>
      ) : loadError ? (
        <div className="ink-box fill-coral p-4 text-center space-y-2 max-w-md mx-auto my-6">
          <div className="text-sm font-black">{t('pdf.loadErrorTitle')}</div>
          <div className="text-xs font-bold opacity-85 break-words">
            {loadError}
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((n) => n + 1)}
            className="ink-btn fill-paper px-3 py-1.5 text-xs font-black inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t('pdf.retry')}
          </button>
        </div>
      ) : pdfDoc ? (
        <div className="flex flex-col items-center gap-4 pt-1">
          {pageNumbers.map((pageNumber) => (
            <PdfPageView
              key={`${card.id}-p${pageNumber}`}
              pdfDoc={pdfDoc}
              cardId={card.id}
              pageNumber={pageNumber}
              shouldRender={renderPages.has(pageNumber)}
              displayWidth={displayPageWidth}
              rasterWidth={rasterPageWidth}
              defaultAspectRatio={defaultAspectRatio}
              inkSession={inkSession}
              pageStrokeCount={pageStrokeCounts[pageNumber] ?? 0}
              onRegisterEl={registerPageEl}
              onPageActive={handlePageActive}
              onPageStrokesUpdate={handlePageStrokesUpdate}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default PdfReaderSurface;
