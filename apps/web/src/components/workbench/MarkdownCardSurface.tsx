import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { KnowledgeCard, KnowledgePluginWithCards } from '@learning-os/shared';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Highlighter, X } from 'lucide-react';
import { useOSStore } from '../../store/useOSStore';
import { useWorkbenchI18n, type WorkbenchMessageKey } from './workbenchI18n';

export interface MarkdownCardSurfaceProps {
  plugin: KnowledgePluginWithCards;
  card: KnowledgeCard;
  onSelectionChange?: (selectedText: string) => void;
}

type HighlightItem = NonNullable<KnowledgeCard['highlights']>[number];
type HighlightList = NonNullable<KnowledgeCard['highlights']>;
type HighlightColor = 'yellow' | 'mint' | 'coral' | 'sky';

const EMPTY_HIGHLIGHTS: HighlightList = [];
const HighlightsContext = createContext<HighlightList>(EMPTY_HIGHLIGHTS);

const HIGHLIGHT_PENS: Array<{
  color: HighlightColor;
  labelKey: WorkbenchMessageKey;
  dot: string;
  btnFill: string;
}> = [
  { color: 'yellow', labelKey: 'markdown.pen.yellow', dot: '🟡', btnFill: 'fill-cream' },
  { color: 'mint', labelKey: 'markdown.pen.mint', dot: '🟢', btnFill: 'fill-mint' },
  { color: 'coral', labelKey: 'markdown.pen.coral', dot: '🟠', btnFill: 'fill-coral' },
  { color: 'sky', labelKey: 'markdown.pen.sky', dot: '🔵', btnFill: 'fill-sky' },
];

const HIGHLIGHT_CLASS_MAP: Record<HighlightColor, string> = {
  yellow: 'hl-yellow',
  mint: 'hl-mint',
  coral: 'hl-coral',
  sky: 'hl-sky',
};

function getHighlightsSignature(highlights: HighlightList): string {
  if (highlights.length === 0) return '';
  return highlights.map((h) => `${h.id}:${h.color}:${h.text}`).join('\u001f');
}

function highlightSavedText(text: string, highlights: HighlightList): ReactNode {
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
    let bestHighlight: HighlightItem | null = null;

    for (const h of sorted) {
      const found = text.indexOf(h.text, cursor);
      if (
        found !== -1 &&
        (bestStart === -1 ||
          found < bestStart ||
          (found === bestStart && h.text.length > (bestHighlight?.text.length ?? 0)))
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
    segments.push(
      <mark
        key={`hl-${bestHighlight.id}-${keyIdx++}`}
        className={`${HIGHLIGHT_CLASS_MAP[bestHighlight.color]} px-0.5 rounded-sm font-black`}
      >
        {text.slice(bestStart, matchEnd)}
      </mark>
    );
    cursor = matchEnd;
  }

  return segments.length === 1 ? segments[0] : segments;
}

function highlightTextString(text: string, highlights: HighlightList): ReactNode {
  if (!text) return text;
  const inlineRegex = /==([^=\n]{1,160})==/g;
  if (!inlineRegex.test(text)) {
    return highlightSavedText(text, highlights);
  }
  inlineRegex.lastIndex = 0;
  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null = inlineRegex.exec(text);
  let keyIdx = 0;

  while (match !== null) {
    if (match.index > lastIdx) {
      parts.push(highlightSavedText(text.slice(lastIdx, match.index), highlights));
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
    parts.push(highlightSavedText(text.slice(lastIdx), highlights));
  }
  return parts;
}

function applyHighlights(node: ReactNode, highlights: HighlightList): ReactNode {
  return Children.map(node, (child) => {
    if (typeof child === 'string') {
      return highlightTextString(child, highlights);
    }
    if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === 'code' || child.type === 'pre') {
        return child;
      }
      if (child.props.children !== undefined) {
        return cloneElement(child, {
          children: applyHighlights(child.props.children, highlights),
        });
      }
    }
    return child;
  });
}

// Static module-level Markdown element renderers reading highlights from context.
// Keeping component identities constant guarantees React never unmounts/remounts
// <p>/<li> DOM nodes and never wipes active text selection.
function MdH1({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <h1 className="text-lg sm:text-xl font-black tracking-tight mt-3 mb-2 border-b-2 border-current pb-1">
      {applyHighlights(children, highlights)}
    </h1>
  );
}

function MdH2({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <h2 className="text-base sm:text-lg font-black tracking-tight mt-4 mb-1.5 flex items-center gap-1.5">
      <span className="inline-block w-2 h-4 rounded-sm border-[1.5px] border-current fill-cream shrink-0" />
      <span>{applyHighlights(children, highlights)}</span>
    </h2>
  );
}

function MdH3({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <h3 className="text-sm sm:text-[15px] font-black mt-3 mb-1">
      {applyHighlights(children, highlights)}
    </h3>
  );
}

function MdP({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <p className="text-[14px] leading-[1.72] font-medium my-2">
      {applyHighlights(children, highlights)}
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
  const highlights = useContext(HighlightsContext);
  return <li className="pl-0.5">{applyHighlights(children, highlights)}</li>;
}

function MdStrong({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <strong className="font-black">
      {applyHighlights(children, highlights)}
    </strong>
  );
}

function MdBlockquote({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <blockquote className="my-2.5 pl-3 pr-2.5 py-2 border-l-4 border-current rounded-r-xl fill-cream text-[13.5px] font-bold">
      {applyHighlights(children, highlights)}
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
  const highlights = useContext(HighlightsContext);
  return (
    <th className="border-b-2 border-r border-current last:border-r-0 px-2.5 py-1.5 text-left font-black fill-cream">
      {applyHighlights(children, highlights)}
    </th>
  );
}

function MdTd({ children }: { children?: ReactNode }) {
  const highlights = useContext(HighlightsContext);
  return (
    <td className="border-b border-r border-current/35 last:border-r-0 px-2.5 py-1.5 font-medium">
      {applyHighlights(children, highlights)}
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
}

const MemoizedMarkdownBody = memo(
  function MemoizedMarkdownBody({
    content,
    emptyPlaceholder,
    highlights,
  }: MemoizedMarkdownBodyProps) {
    return (
      <HighlightsContext.Provider value={highlights}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MD_COMPONENTS}>
          {content || emptyPlaceholder}
        </ReactMarkdown>
      </HighlightsContext.Provider>
    );
  },
  (prev, next) =>
    prev.content === next.content &&
    prev.emptyPlaceholder === next.emptyPlaceholder &&
    prev.highlightsKey === next.highlightsKey
);

export function MarkdownCardSurface({
  plugin,
  card,
  onSelectionChange,
}: MarkdownCardSurfaceProps) {
  const { t } = useWorkbenchI18n();
  const markdownContainerRef = useRef<HTMLDivElement | null>(null);
  const [selectedText, setSelectedText] = useState('');
  const updateCard = useOSStore((s) => s.updateCard);

  useEffect(() => {
    setSelectedText('');
  }, [card.id]);

  const highlights = card.highlights ?? EMPTY_HIGHLIGHTS;
  const highlightsKey = useMemo(
    () => getHighlightsSignature(highlights),
    [highlights]
  );

  const updateSelected = (next: string) => {
    setSelectedText((prev) => (prev === next ? prev : next));
    onSelectionChange?.(next);
  };

  const handleCaptureSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) {
      updateSelected('');
      return;
    }
    const container = markdownContainerRef.current;
    if (
      container &&
      sel.anchorNode &&
      sel.focusNode &&
      container.contains(sel.anchorNode) &&
      container.contains(sel.focusNode)
    ) {
      const cleaned = sel.toString().replace(/\s+/g, ' ').trim();
      if (cleaned.length >= 2 && cleaned.length <= 240) {
        updateSelected(cleaned);
        return;
      }
    }
    updateSelected('');
  };

  const handleAddHighlight = async (color: HighlightColor) => {
    const text = selectedText.trim();
    if (!text) return;
    const exists = highlights.some((h) => h.text === text && h.color === color);
    if (exists) {
      updateSelected('');
      window.getSelection()?.removeAllRanges();
      return;
    }
    const nextHighlights = [
      ...highlights.filter((h) => h.text !== text),
      {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        text,
        color,
      },
    ];
    updateSelected('');
    window.getSelection()?.removeAllRanges();
    await updateCard(plugin.id, card.id, { highlights: nextHighlights });
  };

  const handleRemoveHighlight = async (highlightId: string) => {
    const nextHighlights = highlights.filter((h) => h.id !== highlightId);
    await updateCard(plugin.id, card.id, { highlights: nextHighlights });
  };

  return (
    <div className="flex flex-col gap-2.5 flex-1">
      {/* Highlighter Pen Toolbar */}
      <div className="sticky top-0 z-10 rounded-xl border-2 border-current fill-paper px-2.5 py-1.5 shadow-[2px_2px_0_var(--shadow-ink)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Highlighter className="w-3.5 h-3.5 shrink-0" />
          {selectedText ? (
            <span className="text-xs font-black truncate max-w-[220px]">
              {t('markdown.selectedText', { text: selectedText })}
            </span>
          ) : (
            <span className="text-[11px] font-bold opacity-70 truncate">
              {t('markdown.selectHint')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {HIGHLIGHT_PENS.map((pen) => {
            const penLabel = t(pen.labelKey);
            return (
              <button
                key={pen.color}
                type="button"
                disabled={!selectedText}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleAddHighlight(pen.color)}
                className={`px-2 py-0.5 rounded-lg border-[1.5px] border-current text-[11px] font-black transition-all ${
                  pen.btnFill
                } ${
                  selectedText
                    ? 'cursor-pointer hover:-translate-y-[1px] shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                    : 'opacity-45 cursor-not-allowed'
                }`}
                title={
                  selectedText
                    ? t('markdown.highlightTitle', { color: penLabel })
                    : t('markdown.selectFirstTitle')
                }
              >
                {pen.dot} {penLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Saved Highlights Quick Strip */}
      {highlights.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-black opacity-70">
            {t('markdown.savedHighlights', { count: highlights.length })}
          </span>
          {highlights.map((h) => (
            <span
              key={h.id}
              className={`${HIGHLIGHT_CLASS_MAP[h.color]} inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current/40 text-[11px] font-extrabold max-w-[220px]`}
            >
              <span className="truncate">{h.text}</span>
              <button
                type="button"
                onClick={() => void handleRemoveHighlight(h.id)}
                aria-label={t('markdown.removeHighlight')}
                className="hover:opacity-100 opacity-70 cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Memoized Markdown Content Body */}
      <div
        ref={markdownContainerRef}
        onMouseUp={handleCaptureSelection}
        onKeyUp={handleCaptureSelection}
        onTouchEnd={handleCaptureSelection}
        className="pb-6 select-text"
      >
        <MemoizedMarkdownBody
          content={card.content}
          emptyPlaceholder={t('markdown.emptyContent')}
          highlights={highlights}
          highlightsKey={highlightsKey}
        />
      </div>
    </div>
  );
}

export default MarkdownCardSurface;
