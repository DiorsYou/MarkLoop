import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AppLocale,
  CardHighlight,
  HighlightStyle,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlignCenter,
  ChevronDown,
  ChevronUp,
  Highlighter,
  MessageSquare,
  X,
} from 'lucide-react';
import { useOSStore } from '../../store/useOSStore';
import { InkAnnotationOverlay } from './InkAnnotationOverlay';
import {
  HighlightInspectorPopover,
  SelectionHighlightBubble,
  type FloatingBubbleCoords,
  type HighlightColor,
} from './SelectionHighlightBubble';
import { tWorkbench, useWorkbenchI18n } from './workbenchI18n';

export interface MarkdownCardSurfaceProps {
  plugin: KnowledgePluginWithCards;
  card: KnowledgeCard;
  onSelectionChange?: (selectedText: string) => void;
  onOpenAgentMobile?: () => void;
}

type HighlightList = CardHighlight[];

interface HighlightsContextValue {
  highlights: HighlightList;
  locale: AppLocale;
  onHighlightClick: (highlight: CardHighlight, el: HTMLElement) => void;
}

const EMPTY_HIGHLIGHTS: HighlightList = [];
const NOOP_HIGHLIGHT_CLICK = () => {};
const HighlightsContext = createContext<HighlightsContextValue>({
  highlights: EMPTY_HIGHLIGHTS,
  locale: 'zh-CN',
  onHighlightClick: NOOP_HIGHLIGHT_CLICK,
});

const HIGHLIGHT_FILL_MAP: Record<HighlightColor, string> = {
  yellow: 'hl-yellow',
  mint: 'hl-mint',
  coral: 'hl-coral',
  sky: 'hl-sky',
};

const UNDERLINE_COLOR_MAP: Record<HighlightColor, string> = {
  yellow: 'decoration-[#D97706]',
  mint: 'decoration-[#059669]',
  coral: 'decoration-[#DC2626]',
  sky: 'decoration-[#2563EB]',
};

function getHighlightMarkClass(h: CardHighlight): string {
  const style: HighlightStyle = h.style ?? 'highlight';
  if (style === 'underline') {
    return `bg-transparent text-inherit underline decoration-2 underline-offset-4 ${UNDERLINE_COLOR_MAP[h.color]} font-black cursor-pointer hover:opacity-80`;
  }
  if (style === 'wavy') {
    return `bg-transparent text-inherit underline decoration-wavy decoration-2 underline-offset-4 ${UNDERLINE_COLOR_MAP[h.color]} font-black cursor-pointer hover:opacity-80`;
  }
  return `${HIGHLIGHT_FILL_MAP[h.color]} px-0.5 rounded-sm font-black cursor-pointer hover:brightness-95`;
}

function getHighlightsSignature(highlights: HighlightList): string {
  if (highlights.length === 0) return '';
  return highlights
    .map(
      (h) =>
        `${h.id}:${h.color}:${h.style ?? 'highlight'}:${h.note ?? ''}:${h.text}`
    )
    .join('\u001f');
}

function highlightSavedText(
  text: string,
  ctx: HighlightsContextValue
): ReactNode {
  const { highlights, locale, onHighlightClick } = ctx;
  if (!text || highlights.length === 0) return text;

  const sorted = [...highlights]
    .filter((h) => h.text.trim().length > 0)
    .sort((a, b) => b.text.length - a.text.length);

  if (sorted.length === 0) return text;

  const segments: ReactNode[] = [];
  let cursor = 0;
  let keyIdx = 0;

  while (cursor < text.length) {
    let bestStart = -1;
    let bestHighlight: CardHighlight | null = null;

    for (const h of sorted) {
      const found = text.indexOf(h.text, cursor);
      if (
        found !== -1 &&
        (bestStart === -1 ||
          found < bestStart ||
          (found === bestStart &&
            h.text.length > (bestHighlight?.text.length ?? 0)))
      ) {
        bestStart = found;
        bestHighlight = h;
      }
    }

    if (bestStart === -1 || !bestHighlight) {
      segments.push(text.slice(cursor));
      break;
    }

    if (bestStart > cursor) {
      segments.push(text.slice(cursor, bestStart));
    }

    const matchEnd = bestStart + bestHighlight.text.length;
    const matched = bestHighlight;
    segments.push(
      <mark
        key={`hl-${matched.id}-${keyIdx++}`}
        onClick={(e) => {
          e.stopPropagation();
          onHighlightClick(matched, e.currentTarget);
        }}
        title={
          matched.note
            ? tWorkbench(locale, 'markdown.hasNoteTooltip', {
                note: matched.note,
              })
            : undefined
        }
        className={getHighlightMarkClass(matched)}
      >
        {text.slice(bestStart, matchEnd)}
        {matched.note && (
          <span
            aria-hidden="true"
            className="inline-block w-1.5 h-1.5 rounded-full bg-[#C82829] ml-0.5 align-super"
          />
        )}
      </mark>
    );
    cursor = matchEnd;
  }

  return segments.length === 1 ? segments[0] : segments;
}

function highlightTextString(
  text: string,
  ctx: HighlightsContextValue
): ReactNode {
  if (!text) return text;
  const inlineRegex = /==([^=\n]{1,160})==/g;
  if (!inlineRegex.test(text)) {
    return highlightSavedText(text, ctx);
  }
  inlineRegex.lastIndex = 0;
  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null = inlineRegex.exec(text);
  let keyIdx = 0;

  while (match !== null) {
    if (match.index > lastIdx) {
      parts.push(highlightSavedText(text.slice(lastIdx, match.index), ctx));
    }
    parts.push(
      <mark
        key={`inline-hl-${keyIdx++}`}
        className="hl-yellow px-0.5 rounded-sm font-black"
      >
        {match[1]}
      </mark>
    );
    lastIdx = match.index + match[0].length;
    match = inlineRegex.exec(text);
  }

  if (lastIdx < text.length) {
    parts.push(highlightSavedText(text.slice(lastIdx), ctx));
  }
  return parts;
}

function applyHighlights(
  node: ReactNode,
  ctx: HighlightsContextValue
): ReactNode {
  return Children.map(node, (child) => {
    if (typeof child === 'string') {
      return highlightTextString(child, ctx);
    }
    if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === 'code' || child.type === 'pre') {
        return child;
      }
      if (child.props.children !== undefined) {
        return cloneElement(child, {
          children: applyHighlights(child.props.children, ctx),
        });
      }
    }
    return child;
  });
}

// Static module-level Markdown renderers reading highlights from context so React never
// unmounts/remounts DOM nodes and never drops active text selection.
function MdH1({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <h1 className="text-lg sm:text-xl font-black tracking-tight mt-3 mb-2 border-b-2 border-current pb-1">
      {applyHighlights(children, ctx)}
    </h1>
  );
}

function MdH2({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <h2 className="text-base sm:text-lg font-black tracking-tight mt-4 mb-1.5 flex items-center gap-1.5">
      <span className="inline-block w-2 h-4 rounded-sm border-[1.5px] border-current fill-cream shrink-0" />
      <span>{applyHighlights(children, ctx)}</span>
    </h2>
  );
}

function MdH3({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <h3 className="text-sm sm:text-[15px] font-black mt-3 mb-1">
      {applyHighlights(children, ctx)}
    </h3>
  );
}

function MdP({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <p className="text-[14px] leading-[1.72] font-medium my-2">
      {applyHighlights(children, ctx)}
    </p>
  );
}

function MdUl({ children }: { children?: ReactNode }) {
  return (
    <ul className="list-disc pl-5 my-2 space-y-1 text-[14px] leading-[1.68] font-medium">
      {children}
    </ul>
  );
}

function MdOl({ children }: { children?: ReactNode }) {
  return (
    <ol className="list-decimal pl-5 my-2 space-y-1 text-[14px] leading-[1.68] font-medium">
      {children}
    </ol>
  );
}

function MdLi({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return <li className="pl-0.5">{applyHighlights(children, ctx)}</li>;
}

function MdStrong({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <strong className="font-black">{applyHighlights(children, ctx)}</strong>
  );
}

function MdBlockquote({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <blockquote className="my-2.5 pl-3 pr-2.5 py-2 border-l-4 border-current rounded-r-xl fill-cream text-[13.5px] font-bold">
      {applyHighlights(children, ctx)}
    </blockquote>
  );
}

function MdCode({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & { children?: ReactNode }) {
  const isBlock = Boolean(className);
  if (isBlock) {
    return (
      <code className={`${className ?? ''} text-xs font-mono`} {...props}>
        {children}
      </code>
    );
  }
  return (
    <code
      className="px-1.5 py-0.5 rounded-md border border-current/40 bg-[var(--bg-muted)] font-mono text-[12.5px] font-bold"
      {...props}
    >
      {children}
    </code>
  );
}

function MdPre({ children }: { children?: ReactNode }) {
  return (
    <pre className="my-2.5 p-3 rounded-xl border-2 border-current bg-[var(--bg-muted)] overflow-x-auto text-xs leading-relaxed font-mono shadow-[2px_2px_0_var(--shadow-ink)]">
      {children}
    </pre>
  );
}

function MdTable({ children }: { children?: ReactNode }) {
  return (
    <div className="my-2.5 overflow-x-auto rounded-xl border-2 border-current">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  );
}

function MdTh({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <th className="border-b-2 border-r border-current last:border-r-0 px-2.5 py-1.5 text-left font-black fill-cream">
      {applyHighlights(children, ctx)}
    </th>
  );
}

function MdTd({ children }: { children?: ReactNode }) {
  const ctx = useContext(HighlightsContext);
  return (
    <td className="border-b border-r border-current/35 last:border-r-0 px-2.5 py-1.5 font-medium">
      {applyHighlights(children, ctx)}
    </td>
  );
}

function MdHr() {
  return <hr className="my-3 border-t-2 border-dashed border-current/40" />;
}

const MD_COMPONENTS: Components = {
  h1: MdH1,
  h2: MdH2,
  h3: MdH3,
  p: MdP,
  ul: MdUl,
  ol: MdOl,
  li: MdLi,
  strong: MdStrong,
  blockquote: MdBlockquote,
  code: MdCode,
  pre: MdPre,
  table: MdTable,
  th: MdTh,
  td: MdTd,
  hr: MdHr,
};

const REMARK_PLUGINS = [remarkGfm];

interface MemoizedMarkdownBodyProps {
  content: string;
  emptyPlaceholder: string;
  highlights: HighlightList;
  highlightsKey: string;
  locale: AppLocale;
  onHighlightClick: (highlight: CardHighlight, el: HTMLElement) => void;
}

const MemoizedMarkdownBody = memo(
  function MemoizedMarkdownBody({
    content,
    emptyPlaceholder,
    highlights,
    locale,
    onHighlightClick,
  }: MemoizedMarkdownBodyProps) {
    const ctxValue = useMemo<HighlightsContextValue>(
      () => ({ highlights, locale, onHighlightClick }),
      [highlights, locale, onHighlightClick]
    );
    return (
      <HighlightsContext.Provider value={ctxValue}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MD_COMPONENTS}>
          {content || emptyPlaceholder}
        </ReactMarkdown>
      </HighlightsContext.Provider>
    );
  },
  (prev, next) =>
    prev.content === next.content &&
    prev.emptyPlaceholder === next.emptyPlaceholder &&
    prev.highlightsKey === next.highlightsKey &&
    prev.locale === next.locale &&
    prev.onHighlightClick === next.onHighlightClick
);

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

export function MarkdownCardSurface({
  plugin,
  card,
  onSelectionChange,
  onOpenAgentMobile,
}: MarkdownCardSurfaceProps) {
  const { locale, t } = useWorkbenchI18n();
  const surfaceHostRef = useRef<HTMLDivElement | null>(null);
  const markdownContainerRef = useRef<HTMLDivElement | null>(null);

  const [selectedText, setSelectedText] = useState('');
  const [selectionCoords, setSelectionCoords] =
    useState<FloatingBubbleCoords | null>(null);
  const [preferredStyle, setPreferredStyle] =
    useState<HighlightStyle>('highlight');
  const [inspectingHighlight, setInspectingHighlight] = useState<{
    id: string;
    coords: FloatingBubbleCoords;
  } | null>(null);
  const [highlightsTrayOpen, setHighlightsTrayOpen] = useState(false);
  const [fixedWidth, setFixedWidth] = useState(false);

  const updateCard = useOSStore((s) => s.updateCard);
  const addSticky = useOSStore((s) => s.addSticky);
  const setPendingAgentDraft = useOSStore((s) => s.setPendingAgentDraft);

  useEffect(() => {
    setSelectedText('');
    setSelectionCoords(null);
    setInspectingHighlight(null);
    setHighlightsTrayOpen(false);
  }, [card.id]);

  const highlights = card.highlights ?? EMPTY_HIGHLIGHTS;
  const highlightsKey = useMemo(
    () => getHighlightsSignature(highlights),
    [highlights]
  );

  const inspectedHighlightObj = useMemo(() => {
    if (!inspectingHighlight) return null;
    return highlights.find((h) => h.id === inspectingHighlight.id) ?? null;
  }, [highlights, inspectingHighlight]);

  const clearSelectionPopup = useCallback(() => {
    setSelectedText('');
    setSelectionCoords(null);
    onSelectionChange?.('');
  }, [onSelectionChange]);

  // Dismiss inspector popover on outside click or Escape
  useEffect(() => {
    if (!inspectingHighlight) return;
    const onDocClick = () => setInspectingHighlight(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInspectingHighlight(null);
      }
    };
    window.addEventListener('click', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [inspectingHighlight]);

  const handleCaptureSelection = useCallback(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      clearSelectionPopup();
      return;
    }
    const container = markdownContainerRef.current;
    const host = surfaceHostRef.current;
    if (
      container &&
      host &&
      sel.anchorNode &&
      sel.focusNode &&
      container.contains(sel.anchorNode) &&
      container.contains(sel.focusNode)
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
  }, [clearSelectionPopup, onSelectionChange]);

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

  const handleHighlightMarkClick = useCallback(
    (highlight: CardHighlight, el: HTMLElement) => {
      const host = surfaceHostRef.current;
      if (!host) return;
      clearSelectionPopup();
      const coords = computeAnchoredBubbleCoords(
        el.getBoundingClientRect(),
        host.getBoundingClientRect()
      );
      setInspectingHighlight({ id: highlight.id, coords });
    },
    [clearSelectionPopup]
  );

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

  return (
    <InkAnnotationOverlay
      targetKey={`card:${card.id}`}
      awarenessCardId={card.id}
      anchorKind="card"
      captureTitle={card.title}
      captureExcerptText={card.content}
      className={`flex flex-col w-full ${fixedWidth ? 'max-w-[680px] mx-auto' : ''}`}
    >
      <div
        ref={surfaceHostRef}
        className="relative flex-1 flex flex-col w-full"
      >
        {/* Minimal Non-Sticky Utility Corner Strip (Zero Obstruction to Reading!) */}
        <div
          data-ink-overlay="true"
          className="flex items-center justify-end gap-1.5 mb-1"
        >
          {highlights.length > 0 && (
            <button
              type="button"
              onClick={() => setHighlightsTrayOpen((v) => !v)}
              title={t('markdown.highlightsPillTitle')}
              className={`px-2 py-0.5 rounded-full border border-current/55 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer transition-colors ${
                highlightsTrayOpen
                  ? 'fill-cream'
                  : 'fill-paper opacity-75 hover:opacity-100'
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
          <button
            type="button"
            onClick={() => setFixedWidth((v) => !v)}
            title={t('markdown.fixedWidthTitle')}
            className={`px-2 py-0.5 rounded-full border border-current/55 text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer transition-colors ${
              fixedWidth
                ? 'fill-sky'
                : 'fill-paper opacity-70 hover:opacity-100'
            }`}
          >
            <AlignCenter className="w-3 h-3 shrink-0" />
            {t('markdown.fixedWidth')}
          </button>
        </div>

        {/* Collapsible Saved Highlights & Notes List (Collapsed by Default) */}
        {highlightsTrayOpen && highlights.length > 0 && (
          <div
            data-ink-overlay="true"
            className="mb-2 rounded-xl border-[1.5px] border-current/70 fill-paper p-2 flex flex-wrap items-center gap-1.5"
          >
            {highlights.map((h) => (
              <div
                key={h.id}
                onClick={(e) => {
                  e.stopPropagation();
                  handleHighlightMarkClick(h, e.currentTarget);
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

        {/* Floating Selection Action Bubble (Appears Only While Text Is Selected) */}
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

        {/* Clickable Saved Highlight / Margin Note Inspector Popover */}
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

        {/* Clean Unobstructed Markdown Content Body */}
        <div
          ref={markdownContainerRef}
          onMouseUp={handleCaptureSelection}
          onKeyUp={handleCaptureSelection}
          onTouchEnd={handleCaptureSelection}
          className="pb-10 select-text"
        >
          <MemoizedMarkdownBody
            content={card.content}
            emptyPlaceholder={t('markdown.emptyContent')}
            highlights={highlights}
            highlightsKey={highlightsKey}
            locale={locale}
            onHighlightClick={handleHighlightMarkClick}
          />
        </div>
      </div>
    </InkAnnotationOverlay>
  );
}

export default MarkdownCardSurface;
