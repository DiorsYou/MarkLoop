import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import type { AppLocale } from '@learning-os/shared';
import { tOs, useOsI18n } from '../../lib/i18n';

export interface SketchMarkdownProps {
  content: string;
  compact?: boolean;
  className?: string;
}

const CITATION_RE = /\[(\d{1,2})\s*[:：]\s*([^\]]{1,90})\]/g;
const HIGHLIGHT_MARKER_RE = /(?<![=!])==(?!=)/g;

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function renderCitationsInText(
  text: string,
  keyPrefix: string,
  locale: AppLocale,
): React.ReactNode {
  CITATION_RE.lastIndex = 0;
  let match = CITATION_RE.exec(text);
  if (!match) return text;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let partIdx = 0;

  while (match) {
    const start = match.index;
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }

    const citationNum = match[1];
    const citationSource = match[2].trim();
    nodes.push(
      <span
        key={`${keyPrefix}-cit-${partIdx}`}
        title={tOs(locale, 'markdown.sourceTooltip', { num: citationNum, source: citationSource })}
        className="inline-flex items-center gap-0.5 align-baseline mx-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-1.5 py-0 text-[11px] font-black leading-tight text-[var(--ink)]"
      >
        <span>[{citationNum}]</span>
        <span className="max-w-[180px] truncate">{citationSource}</span>
      </span>,
    );

    cursor = start + match[0].length;
    partIdx += 1;
    match = CITATION_RE.exec(text);
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

function InlineCode({ children }: { children?: React.ReactNode }) {
  return (
    <code className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[0.86em] font-bold text-[var(--ink)] break-words">
      {children}
    </code>
  );
}

function SketchCodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const { t } = useOsI18n();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  return (
    <div className="my-2 rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-muted)] shadow-[2.5px_2.5px_0_var(--shadow-ink)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] fill-cream px-2.5 py-1">
        <span className="font-mono text-[10.5px] font-black uppercase tracking-wide text-[var(--ink)]">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-black text-[var(--ink)] hover:bg-[var(--fill-mint)] transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3" />
              <span>{t('common.copied')}</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>{t('common.copy')}</span>
            </>
          )}
        </button>
      </div>
      <pre className="m-0 overflow-x-auto ink-scroll px-3 py-2 text-[12px] leading-[1.6] font-mono text-[var(--ink)]">
        <code className="font-mono">{code}</code>
      </pre>
    </div>
  );
}

type InlineToken =
  | { kind: 'marker' }
  | { kind: 'text'; value: string }
  | { kind: 'node'; node: React.ReactNode };

function isProtectedCodeElement(node: React.ReactElement): boolean {
  return (
    node.type === 'code' ||
    node.type === 'pre' ||
    node.type === InlineCode ||
    node.type === SketchCodeBlock
  );
}

/**
 * Pairs `==...==` highlight markers across sibling inline nodes within a block
 * (e.g. `==键盘 `r` 的旋转环==` split across [string, InlineCode, string])
 * and renders `[n: source]` citations, while never descending into code/pre nodes.
 */
function renderInlineChildren(
  children: React.ReactNode,
  keyPrefix = 'sk',
  locale: AppLocale = 'zh-CN',
): React.ReactNode {
  const flatChildren = React.Children.toArray(children);
  const tokens: InlineToken[] = [];

  for (let i = 0; i < flatChildren.length; i += 1) {
    const child = flatChildren[i];
    if (typeof child === 'string') {
      HIGHLIGHT_MARKER_RE.lastIndex = 0;
      let cursor = 0;
      let m = HIGHLIGHT_MARKER_RE.exec(child);
      if (!m) {
        if (child.length > 0) tokens.push({ kind: 'text', value: child });
      } else {
        while (m) {
          if (m.index > cursor) {
            tokens.push({ kind: 'text', value: child.slice(cursor, m.index) });
          }
          tokens.push({ kind: 'marker' });
          cursor = m.index + 2;
          m = HIGHLIGHT_MARKER_RE.exec(child);
        }
        if (cursor < child.length) {
          tokens.push({ kind: 'text', value: child.slice(cursor) });
        }
      }
    } else if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      if (isProtectedCodeElement(child) || child.props.children === undefined) {
        tokens.push({ kind: 'node', node: child });
      } else {
        tokens.push({
          kind: 'node',
          node: React.cloneElement(
            child,
            undefined,
            renderInlineChildren(child.props.children, `${keyPrefix}-c${i}`, locale),
          ),
        });
      }
    } else if (child !== null && child !== undefined && typeof child !== 'boolean') {
      tokens.push({ kind: 'node', node: child });
    }
  }

  // Locate valid non-empty marker pairs sequentially
  const markerIndices: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i].kind === 'marker') {
      markerIndices.push(i);
    }
  }

  const pairMap = new Map<number, number>();
  let mPtr = 0;
  while (mPtr + 1 < markerIndices.length) {
    const openIdx = markerIndices[mPtr];
    const closeIdx = markerIndices[mPtr + 1];
    // Skip empty `====` pairs by treating both markers as literal text
    if (closeIdx > openIdx + 1) {
      pairMap.set(openIdx, closeIdx);
      mPtr += 2;
    } else {
      mPtr += 2;
    }
  }

  const renderToken = (tok: InlineToken, idx: number, scope: string): React.ReactNode => {
    if (tok.kind === 'marker') return '==';
    if (tok.kind === 'text') {
      return renderCitationsInText(tok.value, `${scope}-t${idx}`, locale);
    }
    return tok.node;
  };

  const result: React.ReactNode[] = [];
  let idx = 0;
  let markIdx = 0;

  while (idx < tokens.length) {
    const closeIdx = pairMap.get(idx);
    if (closeIdx !== undefined) {
      const innerNodes: React.ReactNode[] = [];
      for (let j = idx + 1; j < closeIdx; j += 1) {
        innerNodes.push(renderToken(tokens[j], j, `${keyPrefix}-m${markIdx}`));
      }
      result.push(
        <mark key={`${keyPrefix}-hl-${markIdx}`} className="hl-yellow">
          {innerNodes}
        </mark>,
      );
      markIdx += 1;
      idx = closeIdx + 1;
    } else {
      result.push(renderToken(tokens[idx], idx, keyPrefix));
      idx += 1;
    }
  }

  return result;
}

function buildComponents(compact: boolean, locale: AppLocale): Components {
  const textSize = compact ? 'text-[12.5px] leading-[1.68]' : 'text-[13px] leading-[1.72]';

  return {
    h1: ({ children }) => (
      <h1 className="mt-2.5 mb-1.5 first:mt-0 border-b-2 border-dashed border-[var(--ink-muted)] pb-1 text-[15px] font-black tracking-tight text-[var(--ink)]">
        {renderInlineChildren(children, 'h1', locale)}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="mt-2.5 mb-1.5 first:mt-0 border-b-2 border-dashed border-[var(--ink-muted)] pb-0.5 text-[14px] font-black tracking-tight text-[var(--ink)]">
        {renderInlineChildren(children, 'h2', locale)}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="mt-2 mb-1 first:mt-0 text-[13.5px] font-black tracking-tight text-[var(--ink)]">
        {renderInlineChildren(children, 'h3', locale)}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="mt-2 mb-1 first:mt-0 text-[13px] font-black text-[var(--ink)]">
        {renderInlineChildren(children, 'h4', locale)}
      </h4>
    ),
    p: ({ children }) => (
      <p className={`my-1.5 first:mt-0 last:mb-0 break-words font-medium text-[var(--ink)] ${textSize}`}>
        {renderInlineChildren(children, 'p', locale)}
      </p>
    ),
    strong: ({ children }) => (
      <strong className="font-black text-[var(--ink)]">
        {renderInlineChildren(children, 'strong', locale)}
      </strong>
    ),
    em: ({ children }) => (
      <em className="italic font-bold text-[var(--ink-soft)]">
        {renderInlineChildren(children, 'em', locale)}
      </em>
    ),
    ul: ({ children }) => (
      <ul className={`my-1.5 pl-5 list-disc space-y-1 marker:text-[var(--ink)] ${textSize}`}>
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className={`my-1.5 pl-5 list-decimal space-y-1 marker:font-black marker:text-[var(--ink)] ${textSize}`}>
        {children}
      </ol>
    ),
    li: ({ children }) => (
      <li className="break-words pl-0.5">{renderInlineChildren(children, 'li', locale)}</li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-2 rounded-xl border-2 border-[var(--ink)] border-l-[5px] fill-cream px-3 py-2 text-[12.5px] font-bold leading-relaxed text-[var(--ink)] shadow-[2px_2px_0_var(--shadow-ink)]">
        {renderInlineChildren(children, 'bq', locale)}
      </blockquote>
    ),
    hr: () => (
      <hr className="my-2.5 border-0 border-t-2 border-dashed border-[var(--ink-muted)]" />
    ),
    a: ({ href, children }) => (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="font-black underline decoration-2 underline-offset-2 text-[var(--em-blue)] hover:opacity-80 break-all"
      >
        {children}
      </a>
    ),
    pre: ({ children }) => {
      let language = 'code';
      let rawCode = '';
      const childArr = React.Children.toArray(children);
      const firstChild = childArr[0];
      if (
        React.isValidElement<{ className?: string; children?: React.ReactNode }>(firstChild)
      ) {
        const cls = firstChild.props.className ?? '';
        const langMatch = /language-([a-z0-9_+-]+)/i.exec(cls);
        if (langMatch?.[1]) {
          language = langMatch[1];
        }
        rawCode = extractPlainText(firstChild.props.children);
      } else {
        rawCode = extractPlainText(children);
      }
      rawCode = rawCode.replace(/\n$/, '');
      return <SketchCodeBlock language={language} code={rawCode} />;
    },
    code: InlineCode,
    table: ({ children }) => (
      <div className="my-2 max-w-full overflow-x-auto ink-scroll rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] shadow-[2.5px_2.5px_0_var(--shadow-ink)]">
        <table className="w-full min-w-max border-collapse text-left text-[12px]">
          {children}
        </table>
      </div>
    ),
    thead: ({ children }) => (
      <thead className="fill-cream border-b-2 border-[var(--ink)]">{children}</thead>
    ),
    th: ({ children }) => (
      <th className="whitespace-nowrap border-r border-[var(--ink)]/25 last:border-r-0 px-2.5 py-1.5 font-black text-[var(--ink)]">
        {renderInlineChildren(children, 'th', locale)}
      </th>
    ),
    td: ({ children }) => (
      <td className="align-top border-t border-[var(--ink)]/20 border-r border-[var(--ink)]/20 last:border-r-0 px-2.5 py-1.5 font-semibold text-[var(--ink)]">
        {renderInlineChildren(children, 'td', locale)}
      </td>
    ),
  };
}

const COMPONENTS_CACHE: Record<AppLocale, { normal: Components; compact: Components }> = {
  'zh-CN': {
    normal: buildComponents(false, 'zh-CN'),
    compact: buildComponents(true, 'zh-CN'),
  },
  en: {
    normal: buildComponents(false, 'en'),
    compact: buildComponents(true, 'en'),
  },
};

export function SketchMarkdown({
  content,
  compact = false,
  className = '',
}: SketchMarkdownProps) {
  const { locale } = useOsI18n();
  const components = compact
    ? COMPONENTS_CACHE[locale].compact
    : COMPONENTS_CACHE[locale].normal;

  return (
    <div className={`min-w-0 space-y-1.5 break-words ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default SketchMarkdown;
