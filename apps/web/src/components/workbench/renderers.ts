import type { FC } from 'react';
import type {
  CardRenderKind,
  KnowledgeCard,
  KnowledgePluginWithCards,
} from '@learning-os/shared';
import { BookOpen, Layers, Sparkles, Video, type LucideIcon } from 'lucide-react';
import { InteractiveHtmlSandbox } from './InteractiveHtmlSandbox';
import { MarkdownCardSurface } from './MarkdownCardSurface';
import { VideoCompanionSurface } from './VideoCompanionSurface';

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
  quiz: MarkdownCardSurface,
};

const cardRendererMetaMap: Record<string, CardRendererMeta> = {
  markdown: {
    kind: 'markdown',
    label: '精读卡片',
    shortLabel: '精读',
    badgeFill: 'fill-sky',
    icon: BookOpen,
  },
  'interactive-html': {
    kind: 'interactive-html',
    label: '互动卡片',
    shortLabel: '互动卡',
    badgeFill: 'fill-mint',
    icon: Layers,
  },
  'video-companion': {
    kind: 'video-companion',
    label: '网课伴看',
    shortLabel: '视频',
    badgeFill: 'fill-lilac',
    icon: Video,
  },
  quiz: {
    kind: 'quiz',
    label: '速测卡',
    shortLabel: '速测',
    badgeFill: 'fill-coral',
    icon: Sparkles,
  },
};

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

export function getCardRendererMeta(kind: string): CardRendererMeta {
  return cardRendererMetaMap[kind] ?? cardRendererMetaMap.markdown;
}

export function listRegisteredCardRenderers(): CardRendererMeta[] {
  return Object.values(cardRendererMetaMap);
}
