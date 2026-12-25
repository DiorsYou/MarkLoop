import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

export interface SketchMarkdownProps {
  content: string;
  compact?: boolean;
  className?: string;
}

const INLINE_TOKEN_RE = /==([^=\n]+?)==|\[(\d{1,2})\s*[:：]\s*([^\]]{1,90})\]/g;

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function renderStyledText(text: string, keyPrefix: string): React.ReactNode {
  INLINE_TOKEN_RE.lastIndex = 0;
  let match = INLINE_TOKEN_RE.exec(text);
  if (!match) return text;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let partIdx = 0;

  while (match) {
    const start = match.index;
    if (start > cursor) {
      nodes.push(text.slice(cursor, start));
    }

    if (match[1] !== undefined) {
      nodes.push(
        <mark key={`${keyPrefix}-hl-${partIdx}`} className="hl-yellow">
          {match[1]}
        </mark>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const citationNum = match[2];
      const citationSource = match[3].trim();
      nodes.push(
        <span
          key={`${keyPrefix}-cit-${partIdx}`}
          title={`来源引用 [${citationNum}]: ${citationSource}`}
          className="inline-flex items-center gap-0.5 align-baseline mx-0.5 rounded-md border-[1.5px] border-[var(--ink)] fill-sky px-1.5 py-0 text-[11px] font-black leading-tight text-[var(--ink)]"
        >
          <span>[{citationNum}]</span>
          <span className="max-w-[180px] truncate">{citationSource}</span>
        </span>,
      );
    }

    cursor = start + match[0].length;
    partIdx += 1;
    match = INLINE_TOKEN_RE.exec(text);
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

function decorateInlineChildren(
  children: React.ReactNode,
  keyPrefix = 'sk',
): React.ReactNode {
  return React.Children.map(children, (child, idx) => {
    if (typeof child === 'string') {
      return renderStyledText(child, `${keyPrefix}-${idx}`);
    }
    if (
      React.isValidElement<{ children?: React.ReactNode }>(child) &&
      child.type !== 'code' &&
      child.type !== 'pre'
    ) {
      if (child.props.children === undefined) return child;
      return React.cloneElement(
        child,
        undefined,
        decorateInlineChildren(child.props.children, `${keyPrefix}-${idx}`),
      );
    }
    return child;
  });
}

function SketchCodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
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
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>复制</span>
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

function buildComponents(compact: boolean): Components {
  const textSize = compact ? 'text-[12.5px] leading-[1.68]' : 'text-[13px] leading-[1.72]';

  return {
    h1: ({ children }) => (
      <h1 className="mt-2.5 mb-1.5 first:mt-0 border-b-2 border-dashed border-[var(--ink-muted)] pb-1 text-[15px] font-black tracking-tight text-[var(--ink)]">
        {decorateInlineChildren(children, 'h1')}
      </h1>
    ),
    h2: ({ children }) => (
      <h2 className="mt-2.5 mb-1.5 first:mt-0 border-b-2 border-dashed border-[var(--ink-muted)] pb-0.5 text-[14px] font-black tracking-tight text-[var(--ink)]">
        {decorateInlineChildren(children, 'h2')}
      </h2>
    ),
    h3: ({ children }) => (
      <h3 className="mt-2 mb-1 first:mt-0 text-[13.5px] font-black tracking-tight text-[var(--ink)]">
        {decorateInlineChildren(children, 'h3')}
      </h3>
    ),
    h4: ({ children }) => (
      <h4 className="mt-2 mb-1 first:mt-0 text-[13px] font-black text-[var(--ink)]">
        {decorateInlineChildren(children, 'h4')}
      </h4>
    ),
    p: ({ children }) => (
      <p className={`my-1.5 first:mt-0 last:mb-0 break-words font-medium text-[var(--ink)] ${textSize}`}>
        {decorateInlineChildren(children, 'p')}
      </p>
    ),
    strong: ({ children }) => (
      <strong className="font-black text-[var(--ink)]">
        {decorateInlineChildren(children, 'strong')}
      </strong>
    ),
    em: ({ children }) => (
      <em className="italic font-bold text-[var(--ink-soft)]">
        {decorateInlineChildren(children, 'em')}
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
      <li className="break-words pl-0.5">{decorateInlineChildren(children, 'li')}</li>
    ),
    blockquote: ({ children }) => (
      <blockquote className="my-2 rounded-xl border-2 border-[var(--ink)] border-l-[5px] fill-cream px-3 py-2 text-[12.5px] font-bold leading-relaxed text-[var(--ink)] shadow-[2px_2px_0_var(--shadow-ink)]">
        {decorateInlineChildren(children, 'bq')}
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
    code: ({ children }) => (
      <code className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[0.86em] font-bold text-[var(--ink)] break-words">
        {children}
      </code>
    ),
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
        {decorateInlineChildren(children, 'th')}
      </th>
    ),
    td: ({ children }) => (
      <td className="align-top border-t border-[var(--ink)]/20 border-r border-[var(--ink)]/20 last:border-r-0 px-2.5 py-1.5 font-semibold text-[var(--ink)]">
        {decorateInlineChildren(children, 'td')}
      </td>
    ),
  };
}

const NORMAL_COMPONENTS = buildComponents(false);
const COMPACT_COMPONENTS = buildComponents(true);

export function SketchMarkdown({
  content,
  compact = false,
  className = '',
}: SketchMarkdownProps) {
  return (
    <div className={`min-w-0 space-y-1.5 break-words ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={compact ? COMPACT_COMPONENTS : NORMAL_COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export default SketchMarkdown;
