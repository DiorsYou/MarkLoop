import { createElement, lazy, Suspense, type FC } from 'react';
import type {
  AppLocale,
  CardRenderKind,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import {
  BookOpen,
  FileText,
  Layers,
  Loader2,
  Sparkles,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { InteractiveHtmlSandbox } from './InteractiveHtmlSandbox';
import { MarkdownCardSurface } from './MarkdownCardSurface';
import { VideoCompanionSurface } from './VideoCompanionSurface';
import {
  tWorkbench,
  useWorkbenchI18n,
  type WorkbenchMessageKey,
} from './workbenchI18n';

const LazyPdfReaderSurface = lazy(() => import('./PdfReaderSurface'));

const PdfReaderLoadingFallback: FC = () => {
  const { t } = useWorkbenchI18n();
  return createElement(
    'div',
    {
      className:
        'py-16 flex flex-col items-center justify-center gap-2 text-xs font-black opacity-80',
    },
    createElement(Loader2, { className: 'w-6 h-6 animate-spin' }),
    createElement('span', null, t('pdf.loading'))
  );
};

const PdfReaderLazyWrapper: FC<CardRendererProps> = (props) =>
  createElement(
    Suspense,
    { fallback: createElement(PdfReaderLoadingFallback) },
    createElement(LazyPdfReaderSurface, props)
  );

export interface CardRendererProps {
  plugin: KnowledgePluginWithCards;
  card: KnowledgeCard;
  onOpenAgentMobile?: () => void;
  onSelectionChange?: (selectedText: string) => void;
}

export interface CardRendererMeta {
  kind: CardRenderKind | string;
  label: string;
  shortLabel: string;
  badgeFill: string;
  icon: LucideIcon;
}

interface InternalRendererMeta {
  kind: CardRenderKind | string;
  labelKey?: WorkbenchMessageKey;
  shortLabelKey?: WorkbenchMessageKey;
  label?: string;
  shortLabel?: string;
  badgeFill: string;
  icon: LucideIcon;
}

/**
 * Pluggable Card Renderer Registry (CardRenderKind -> React.FC<CardRendererProps>).
 * Future card types (e.g. CodeMirror lab, whiteboard, PDF viewer) can plug in via
 * registerCardRenderer(...) without modifying KnowledgeSurface.tsx.
 */
export const cardRendererRegistry: Record<CardRenderKind, FC<CardRendererProps>> &
  Record<string, FC<CardRendererProps>> = {
  markdown: MarkdownCardSurface,
  'interactive-html': InteractiveHtmlSandbox,
  'video-companion': VideoCompanionSurface,
  'pdf-reader': PdfReaderLazyWrapper,
  quiz: MarkdownCardSurface,
};

const cardRendererMetaMap: Record<string, InternalRendererMeta> = {
  markdown: {
    kind: 'markdown',
    labelKey: 'renderer.markdown.label',
    shortLabelKey: 'renderer.markdown.short',
    badgeFill: 'fill-sky',
    icon: BookOpen,
  },
  'interactive-html': {
    kind: 'interactive-html',
    labelKey: 'renderer.interactive.label',
    shortLabelKey: 'renderer.interactive.short',
    badgeFill: 'fill-mint',
    icon: Layers,
  },
  'video-companion': {
    kind: 'video-companion',
    labelKey: 'renderer.video.label',
    shortLabelKey: 'renderer.video.short',
    badgeFill: 'fill-lilac',
    icon: Video,
  },
  'pdf-reader': {
    kind: 'pdf-reader',
    labelKey: 'renderer.pdf.label',
    shortLabelKey: 'renderer.pdf.short',
    badgeFill: 'fill-coral',
    icon: FileText,
  },
  quiz: {
    kind: 'quiz',
    labelKey: 'renderer.quiz.label',
    shortLabelKey: 'renderer.quiz.short',
    badgeFill: 'fill-coral',
    icon: Sparkles,
  },
};

function resolveMeta(
  entry: InternalRendererMeta,
  locale: AppLocale
): CardRendererMeta {
  return {
    kind: entry.kind,
    label: entry.labelKey
      ? tWorkbench(locale, entry.labelKey)
      : (entry.label ?? entry.kind),
    shortLabel: entry.shortLabelKey
      ? tWorkbench(locale, entry.shortLabelKey)
      : (entry.shortLabel ?? entry.label ?? entry.kind),
    badgeFill: entry.badgeFill,
    icon: entry.icon,
  };
}

export function registerCardRenderer(
  kind: string,
  renderer: FC<CardRendererProps>,
  meta?: Partial<Omit<CardRendererMeta, 'kind'>>
): void {
  cardRendererRegistry[kind] = renderer;
  if (meta) {
    cardRendererMetaMap[kind] = {
      kind,
      label: meta.label ?? kind,
      shortLabel: meta.shortLabel ?? meta.label ?? kind,
      badgeFill: meta.badgeFill ?? 'fill-paper',
      icon: meta.icon ?? BookOpen,
    };
  }
}

export function getCardRenderer(kind: string): FC<CardRendererProps> {
  return cardRendererRegistry[kind] ?? cardRendererRegistry.markdown;
}

export function getCardRendererMeta(
  kind: string,
  locale: AppLocale = 'zh-CN'
): CardRendererMeta {
  const base = cardRendererMetaMap[kind] ?? cardRendererMetaMap.markdown;
  return resolveMeta(base, locale);
}

export function listRegisteredCardRenderers(
  locale: AppLocale = 'zh-CN'
): CardRendererMeta[] {
  return Object.values(cardRendererMetaMap).map((entry) =>
    resolveMeta(entry, locale)
  );
}
