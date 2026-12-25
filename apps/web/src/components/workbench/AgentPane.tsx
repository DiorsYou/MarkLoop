import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AgentChatRequest,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearningSkillDefinition,
} from '@learning-os/shared';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  AlertCircle,
  AtSign,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  CornerDownLeft,
  FileText,
  Link2,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  Slash,
  Sparkles,
  Square,
  StickyNote as StickyNoteIcon,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { listPluginReferences, type ReferenceFileItem } from '../../lib/api';
import { useOSStore } from '../../store/useOSStore';

interface AgentPaneProps {
  plugin: KnowledgePluginWithCards;
  activeCard: KnowledgeCard;
  compareCard: KnowledgeCard | null;
  isDropTarget?: boolean;
  compactHeader?: boolean;
}

const MODE_OPTIONS: Array<{
  id: AgentChatRequest['mode'];
  label: string;
  hint: string;
  activeClass: string;
}> = [
  { id: 'explain', label: '解释', hint: '直白拆解核心概念', activeClass: 'fill-sky' },
  { id: 'socratic', label: '启发', hint: '苏格拉底追问引导', activeClass: 'fill-mint' },
  { id: 'quiz', label: '出题', hint: '生成速测检验题', activeClass: 'fill-cream' },
  { id: 'reasoner', label: 'R1 深度', hint: '深度推理链剖析', activeClass: 'fill-lilac' },
];

const SKILL_CATEGORY_META: Record<
  LearningSkillDefinition['category'],
  { label: string; fill: string }
> = {
  create: { label: '创作', fill: 'fill-mint' },
  drill: { label: '演练', fill: 'fill-cream' },
  analyze: { label: '深研', fill: 'fill-lilac' },
  session: { label: '会话', fill: 'fill-paper' },
};

const TOOL_LABEL_MAP: Record<string, string> = {
  search_library: '跨库溯源检索',
  propose_custom_tool: '提议自定义工具',
  inspect_reference_file: '检索资料',
  list_reference_files: '查看资料库',
  create_card: '创建卡片',
  update_card: '更新卡片',
  create_plan_item: '排入计划',
  pin_sticky_note: '贴上手账便签',
  read_card: '精读卡片',
  list_plugin_cards: '浏览卡片墙',
  append_video_note: '追加视频重点',
};

type TriggerMatch = {
  kind: 'slash' | 'mention';
  start: number;
  end: number;
  query: string;
};

type MentionOption =
  | {
      kind: 'card';
      id: string;
      label: string;
      sublabel: string;
      card: KnowledgeCard;
    }
  | {
      kind: 'ref';
      id: string;
      label: string;
      sublabel: string;
      refName: string;
    }
  | {
      kind: 'sticky';
      id: string;
      label: string;
      sublabel: string;
      stickyId: string;
    };

function detectInputTrigger(text: string, caret: number): TriggerMatch | null {
  const before = text.slice(0, caret);
  const slashMatch = /(?:^|\s)(\/[^\s]*)$/.exec(before);
  if (slashMatch) {
    const token = slashMatch[1];
    return {
      kind: 'slash',
      start: caret - token.length,
      end: caret,
      query: token.slice(1),
    };
  }
  const atMatch = /(?:^|\s)(@[^\s]*)$/.exec(before);
  if (atMatch) {
    const token = atMatch[1];
    return {
      kind: 'mention',
      start: caret - token.length,
      end: caret,
      query: token.slice(1),
    };
  }
  return null;
}

function renderCitationString(text: string): ReactNode {
  if (!text) return text;
  const citeRegex = /\[(\d{1,2})\s*:\s*([^\]\n]{1,100})\]/g;
  if (!citeRegex.test(text)) return text;
  citeRegex.lastIndex = 0;

  const parts: ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null = citeRegex.exec(text);
  let keyIdx = 0;

  while (match !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const num = match[1];
    const sourceLoc = match[2].trim();
    parts.push(
      <span
        key={`cite-${keyIdx++}`}
        title={`资料库溯源 ${match[0]}`}
        className="inline-flex items-baseline gap-0.5 mx-0.5 px-1.5 py-[1px] rounded-md border border-current/60 fill-sky text-[10.5px] font-black leading-snug align-baseline"
      >
        <span className="font-mono">[{num}]</span>
        <span className="max-w-[180px] truncate">{sourceLoc}</span>
      </span>
    );
    lastIdx = match.index + match[0].length;
    match = citeRegex.exec(text);
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

function renderWithCitations(node: ReactNode): ReactNode {
  return Children.map(node, (child) => {
    if (typeof child === 'string') {
      return renderCitationString(child);
    }
    if (isValidElement<{ children?: ReactNode }>(child)) {
      if (child.type === 'code' || child.type === 'pre') {
        return child;
      }
      if (child.props.children !== undefined) {
        return cloneElement(child, {
          children: renderWithCitations(child.props.children),
        });
      }
    }
    return child;
  });
}

const AGENT_MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="text-[13.5px] font-black tracking-tight mt-2 mb-1 border-b border-current/40 pb-0.5">
      {renderWithCitations(children)}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-[13px] font-black tracking-tight mt-2 mb-1">
      {renderWithCitations(children)}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-xs font-black mt-1.5 mb-0.5">
      {renderWithCitations(children)}
    </h3>
  ),
  p: ({ children }) => (
    <p className="m-0 leading-[1.65] break-words">{renderWithCitations(children)}</p>
  ),
  ul: ({ children }) => (
    <ul className="pl-4 my-1 list-disc space-y-1 leading-[1.6]">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="pl-4 my-1 list-decimal space-y-1 leading-[1.6]">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="break-words">{renderWithCitations(children)}</li>
  ),
  strong: ({ children }) => (
    <strong className="font-black">{renderWithCitations(children)}</strong>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-1.5 pl-2.5 pr-2 py-1 border-l-[3px] border-current rounded-r-lg fill-cream font-bold">
      {renderWithCitations(children)}
    </blockquote>
  ),
  code: ({ className, children, ...props }) => {
    const isBlock = Boolean(className);
    if (isBlock) {
      return (
        <code className={`${className ?? ''} text-[11px] font-mono`} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code
        className="px-1 py-0.5 rounded border border-current/35 bg-[var(--bg-muted)] font-mono text-[11px] font-bold break-all"
        {...props}
      >
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-1.5 w-full max-w-full overflow-x-auto ink-scroll rounded-lg border-[1.5px] border-current bg-[var(--bg-muted)] p-2 font-mono text-[11px] leading-relaxed">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-2 w-full max-w-full overflow-x-auto ink-scroll rounded-lg border-[1.5px] border-current fill-paper">
      <table className="w-full min-w-max border-collapse text-[11.5px] leading-snug">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => <thead className="fill-cream">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b-[1.5px] border-r border-current last:border-r-0 px-2 py-1.5 text-left font-black whitespace-nowrap">
      {renderWithCitations(children)}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-r border-current/30 last:border-r-0 px-2 py-1.5 font-medium align-top max-w-[240px] break-words">
      {renderWithCitations(children)}
    </td>
  ),
  hr: () => <hr className="my-2 border-t border-dashed border-current/40" />,
};

export function AgentPane({
  plugin,
  activeCard,
  compareCard,
  isDropTarget = false,
  compactHeader = false,
}: AgentPaneProps) {
  const [mode, setMode] = useState<AgentChatRequest['mode']>('explain');
  const [input, setInput] = useState('');
  const [caretPos, setCaretPos] = useState(0);
  const [manualMenu, setManualMenu] = useState<'slash' | 'mention' | null>(null);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const [activeSkill, setActiveSkill] = useState<LearningSkillDefinition | null>(null);
  const [mentionedRefNames, setMentionedRefNames] = useState<string[]>([]);
  const [mentionedStickyIds, setMentionedStickyIds] = useState<string[]>([]);
  const [pluginReferences, setPluginReferences] = useState<ReferenceFileItem[]>([]);
  const [toolActivityCardId, setToolActivityCardId] = useState<string | null>(null);
  const [strictGrounding, setStrictGrounding] = useState<boolean>(false);
  const strictInitializedRef = useRef(false);
  const [expandedProposalIds, setExpandedProposalIds] = useState<Record<string, boolean>>({});
  const [actingProposalId, setActingProposalId] = useState<string | null>(null);
  const [proposalResults, setProposalResults] = useState<
    Array<{ id: string; name: string; status: 'approved' | 'rejected'; output: string }>
  >([]);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const chatsByCard = useOSStore((s) => s.chatsByCard);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const streamingText = useOSStore((s) => s.streamingText);
  const widgetTelemetry = useOSStore((s) => s.widgetTelemetry);
  const settings = useOSStore((s) => s.settings);
  const stickies = useOSStore((s) => s.stickies);
  const skills = useOSStore((s) => s.skills);
  const activeToolActivities = useOSStore((s) => s.activeToolActivities);
  const pendingToolProposals = useOSStore((s) => s.pendingToolProposals);
  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const abortAgentStream = useOSStore((s) => s.abortAgentStream);
  const approveToolProposal = useOSStore((s) => s.approveToolProposal);
  const rejectToolProposal = useOSStore((s) => s.rejectToolProposal);
  const setCompareCard = useOSStore((s) => s.setCompareCard);
  const clearCardChat = useOSStore((s) => s.clearCardChat);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);

  const messages = chatsByCard[activeCard.id] ?? [];
  const isStreamingHere = streamingCardId === activeCard.id;
  const hasTelemetry = Boolean(widgetTelemetry[activeCard.id]);

  useEffect(() => {
    if (streamingCardId) {
      setToolActivityCardId(streamingCardId);
    }
  }, [streamingCardId]);

  useEffect(() => {
    if (!strictInitializedRef.current && settings) {
      strictInitializedRef.current = true;
      setStrictGrounding(Boolean(settings.strictSourceGrounding));
    }
  }, [settings]);

  // Load plugin reference files for @ mention menu & multi-source grounding sync
  const refreshReferences = () => {
    void listPluginReferences(plugin.id)
      .then((res) => {
        setPluginReferences(res.files);
        const valid = new Set(res.files.map((f) => f.name || f.filename));
        setMentionedRefNames((prev) => prev.filter((name) => valid.has(name)));
      })
      .catch(() => setPluginReferences([]));
  };

  useEffect(() => {
    let cancelled = false;
    setMentionedRefNames([]);
    void listPluginReferences(plugin.id)
      .then((res) => {
        if (!cancelled) setPluginReferences(res.files);
      })
      .catch(() => {
        if (!cancelled) setPluginReferences([]);
      });

    const handleRefsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ pluginId?: string }>).detail;
      if (!detail?.pluginId || detail.pluginId === plugin.id) {
        void listPluginReferences(plugin.id)
          .then((res) => {
            if (!cancelled) {
              setPluginReferences(res.files);
              const valid = new Set(res.files.map((f) => f.name || f.filename));
              setMentionedRefNames((prev) => prev.filter((name) => valid.has(name)));
            }
          })
          .catch(() => {});
      }
    };
    window.addEventListener('learningos:refs-changed', handleRefsChanged);
    return () => {
      cancelled = true;
      window.removeEventListener('learningos:refs-changed', handleRefsChanged);
    };
  }, [plugin.id]);

  const enabledRefNames = useMemo(
    () =>
      pluginReferences
        .filter((r) => r.enabled !== false)
        .map((r) => r.name || r.filename),
    [pluginReferences]
  );

  const activeModelLabel = useMemo(() => {
    if (mode === 'reasoner') {
      return settings?.reasoner.model || 'deepseek-reasoner';
    }
    return settings?.primary.model || 'deepseek-chat';
  }, [mode, settings]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [
    messages.length,
    streamingText,
    isStreamingHere,
    activeToolActivities.length,
    pendingToolProposals.length,
    proposalResults.length,
    activeCard.id,
  ]);

  // Global Esc to abort active stream cleanly (when popover is closed)
  const detectedTrigger = useMemo(
    () => detectInputTrigger(input, caretPos),
    [input, caretPos]
  );

  const triggerKey = detectedTrigger
    ? `${detectedTrigger.kind}:${detectedTrigger.start}`
    : null;

  const activePaletteKind: 'slash' | 'mention' | null = manualMenu
    ? manualMenu
    : detectedTrigger && triggerKey !== dismissedTriggerKey
      ? detectedTrigger.kind
      : null;

  const paletteQuery = manualMenu
    ? ''
    : (detectedTrigger?.query ?? '').trim().toLowerCase();

  useEffect(() => {
    setHighlightIdx(0);
  }, [activePaletteKind, paletteQuery]);

  useEffect(() => {
    if (activePaletteKind === 'mention') {
      refreshReferences();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePaletteKind]);

  useEffect(() => {
    if (!isStreamingHere) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (activePaletteKind) return; // Let textarea close popover first
      e.preventDefault();
      abortAgentStream('stop');
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [isStreamingHere, activePaletteKind, abortAgentStream]);

  // Filtered Slash Skills
  const filteredSkills = useMemo(() => {
    if (!paletteQuery) return skills;
    return skills.filter((s) => {
      const hay = `${s.command} ${s.name} ${s.description} ${s.category}`.toLowerCase();
      return hay.includes(paletteQuery);
    });
  }, [skills, paletteQuery]);

  // Filtered @ Mention Options grouped into 3 sections (Cards / References / Stickies)
  const mentionSections = useMemo(() => {
    const q = paletteQuery;

    const cardOptions: MentionOption[] = plugin.cards
      .filter((c) => c.id !== activeCard.id)
      .filter((c) => {
        if (!q) return true;
        return `${c.title} ${c.tag} ${c.summary}`.toLowerCase().includes(q);
      })
      .slice(0, 8)
      .map((card) => ({
        kind: 'card',
        id: `card:${card.id}`,
        label: card.title,
        sublabel: `#${card.tag || '卡片'}`,
        card,
      }));

    const refOptions: MentionOption[] = pluginReferences
      .filter((r) => {
        if (!q) return true;
        return `${r.name} ${r.filename}`.toLowerCase().includes(q);
      })
      .slice(0, 8)
      .map((r) => {
        const refName = r.name || r.filename;
        return {
          kind: 'ref',
          id: `ref:${refName}`,
          label: refName,
          sublabel: r.source === 'linked' ? '本地直连' : '已上传',
          refName,
        };
      });

    const stickyOptions: MentionOption[] = stickies
      .filter((st) => {
        if (!q) return true;
        return `${st.title} ${st.text}`.toLowerCase().includes(q);
      })
      .slice(0, 6)
      .map((st) => ({
        kind: 'sticky',
        id: `sticky:${st.id}`,
        label: st.title || '无标题便签',
        sublabel: st.text.slice(0, 24),
        stickyId: st.id,
      }));

    return {
      cardOptions,
      refOptions,
      stickyOptions,
      flat: [...cardOptions, ...refOptions, ...stickyOptions],
    };
  }, [plugin.cards, activeCard.id, pluginReferences, stickies, paletteQuery]);

  const closePalette = () => {
    setManualMenu(null);
    if (triggerKey) {
      setDismissedTriggerKey(triggerKey);
    }
  };

  const stripTriggerFromInput = () => {
    if (!detectedTrigger) return;
    const before = input.slice(0, detectedTrigger.start);
    const after = input.slice(detectedTrigger.end);
    const nextText = `${before}${after}`;
    setInput(nextText);
    setCaretPos(before.length);
    window.requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(before.length, before.length);
      }
    });
  };

  const handleSelectSkill = (skill: LearningSkillDefinition) => {
    stripTriggerFromInput();
    setManualMenu(null);
    setDismissedTriggerKey(null);

    if (skill.localAction === 'clear_chat') {
      setActiveSkill(null);
      setMentionedRefNames([]);
      setMentionedStickyIds([]);
      void clearCardChat(activeCard.id);
      textareaRef.current?.focus();
      return;
    }

    setActiveSkill(skill);
    if (skill.preferredMode) {
      setMode(skill.preferredMode);
    }
    textareaRef.current?.focus();
  };

  const handleSelectMention = (opt: MentionOption) => {
    stripTriggerFromInput();
    setManualMenu(null);
    setDismissedTriggerKey(null);

    if (opt.kind === 'card') {
      setCompareCard(opt.card.id);
    } else if (opt.kind === 'ref') {
      setMentionedRefNames((prev) =>
        prev.includes(opt.refName) ? prev : [...prev, opt.refName]
      );
    } else if (opt.kind === 'sticky') {
      setMentionedStickyIds((prev) =>
        prev.includes(opt.stickyId) ? prev : [...prev, opt.stickyId]
      );
    }
    textareaRef.current?.focus();
  };

  const handleSend = (
    overrideMessage?: string,
    overrideMode?: AgentChatRequest['mode']
  ) => {
    const rawText = (overrideMessage ?? input).trim();

    // Direct typed `/clear` shortcut
    if (!overrideMessage && rawText === '/clear') {
      setInput('');
      setActiveSkill(null);
      setMentionedRefNames([]);
      setMentionedStickyIds([]);
      setManualMenu(null);
      void clearCardChat(activeCard.id);
      return;
    }

    // Auto-recognize inline typed `/cmd rest` if no skill chip is pinned yet
    let resolvedSkill = activeSkill;
    let effectiveMessage = rawText;
    if (!overrideMessage && !resolvedSkill && rawText.startsWith('/')) {
      const cmdMatch = /^(\/[^\s]+)(?:\s+([\s\S]*))?$/.exec(rawText);
      if (cmdMatch) {
        const matched = skills.find(
          (s) => s.command.toLowerCase() === cmdMatch[1].toLowerCase()
        );
        if (matched) {
          if (matched.localAction === 'clear_chat') {
            setInput('');
            void clearCardChat(activeCard.id);
            return;
          }
          resolvedSkill = matched;
          effectiveMessage = (cmdMatch[2] ?? '').trim();
        }
      }
    }

    if (!effectiveMessage && resolvedSkill) {
      effectiveMessage = `${resolvedSkill.command} ${resolvedSkill.name}：请针对当前精读卡片执行该学习技能。`;
    }

    if (!effectiveMessage) return;

    const effectiveMode =
      overrideMode ?? resolvedSkill?.preferredMode ?? mode;
    if (resolvedSkill?.preferredMode && !overrideMode) {
      setMode(resolvedSkill.preferredMode);
    }

    const refsToSend =
      mentionedRefNames.length > 0 ? [...mentionedRefNames] : undefined;
    const stickiesToSend =
      mentionedStickyIds.length > 0 ? [...mentionedStickyIds] : undefined;
    const skillCmd = resolvedSkill?.command;

    if (!overrideMessage) {
      setInput('');
      setCaretPos(0);
      setActiveSkill(null);
      setMentionedRefNames([]);
      setMentionedStickyIds([]);
      setManualMenu(null);
      setDismissedTriggerKey(null);
    }

    void sendAgentMessage({
      message: effectiveMessage,
      mode: effectiveMode,
      compareCardId: compareCard?.id,
      skillCommand: skillCmd,
      mentionedRefNames: refsToSend,
      mentionedStickyIds: stickiesToSend,
      enabledRefNames: pluginReferences.length > 0 ? enabledRefNames : undefined,
      strictGrounding: strictGrounding || undefined,
    });
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;

    // Handle active / or @ popover navigation first
    if (activePaletteKind) {
      const listLen =
        activePaletteKind === 'slash'
          ? filteredSkills.length
          : mentionSections.flat.length;

      if (e.key === 'Escape') {
        e.preventDefault();
        closePalette();
        return;
      }
      if (listLen > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setHighlightIdx((idx) => (idx + 1) % listLen);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setHighlightIdx((idx) => (idx - 1 + listLen) % listLen);
          return;
        }
        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
          e.preventDefault();
          const safeIdx = Math.min(highlightIdx, listLen - 1);
          if (activePaletteKind === 'slash') {
            handleSelectSkill(filteredSkills[safeIdx]);
          } else {
            handleSelectMention(mentionSections.flat[safeIdx]);
          }
          return;
        }
      }
    }

    if (e.key === 'Escape' && isStreamingHere) {
      e.preventDefault();
      abortAgentStream('stop');
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const quickPrompts = useMemo(() => {
    if (compareCard) {
      return [
        `对比《${activeCard.title}》与《${compareCard.title}》的核心差异`,
        '这两张卡在实际场景里怎么组合使用？',
      ];
    }
    return [
      '用最通俗的例子讲透这张卡核心',
      '针对这张卡出 2 道容易踩坑的检验题',
    ];
  }, [activeCard.title, compareCard]);

  const resolvedMentionedStickies = useMemo(
    () =>
      mentionedStickyIds
        .map((id) => stickies.find((st) => st.id === id))
        .filter((st): st is NonNullable<typeof st> => Boolean(st)),
    [mentionedStickyIds, stickies]
  );

  const hasContextChips =
    Boolean(activeSkill) ||
    Boolean(compareCard) ||
    mentionedRefNames.length > 0 ||
    resolvedMentionedStickies.length > 0;

  const handleApproveProposal = async (proposalId: string, toolName: string) => {
    if (actingProposalId) return;
    setActingProposalId(proposalId);
    try {
      const res = await approveToolProposal(proposalId, { runSample: true });
      const formattedOutput = res?.runResult
        ? typeof res.runResult.output === 'string'
          ? res.runResult.output
          : typeof res.runResult.stdout === 'string'
            ? res.runResult.stdout
            : JSON.stringify(res.runResult, null, 2)
        : '工具已批准并加入本地工具库。';
      setProposalResults((prev) => [
        ...prev.slice(-3),
        {
          id: `${proposalId}-${Date.now()}`,
          name: res?.tool?.name || toolName,
          status: 'approved',
          output: formattedOutput.slice(0, 1200),
        },
      ]);
    } finally {
      setActingProposalId(null);
    }
  };

  const handleRejectProposal = async (proposalId: string, toolName: string) => {
    if (actingProposalId) return;
    setActingProposalId(proposalId);
    try {
      await rejectToolProposal(proposalId);
      setProposalResults((prev) => [
        ...prev.slice(-3),
        {
          id: `${proposalId}-${Date.now()}`,
          name: toolName,
          status: 'rejected',
          output: '已拒绝此自定义工具提议，未执行且未保存。',
        },
      ]);
    } finally {
      setActingProposalId(null);
    }
  };

  const hasDraftToSend = input.trim().length > 0 || activeSkill !== null;

  const renderToolActivityStrip = (live: boolean) => {
    if (activeToolActivities.length === 0) return null;
    if (!live && toolActivityCardId !== activeCard.id) return null;
    return (
      <div className="w-full min-w-0">
        <button
          type="button"
          onClick={() => setXrayOpen(true)}
          title="点击打开 X-Ray 面板查看完整工具调用参数与上下文预算"
          className="w-full text-left rounded-xl border-[1.5px] border-dashed border-current/65 bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)] px-2 py-1.5 transition-colors cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between gap-1.5 text-[10px] font-black">
            <span className="inline-flex items-center gap-1">
              <Wrench className="w-3 h-3 shrink-0" />
              {live
                ? `Agent 工具执行中 (${activeToolActivities.length})`
                : `本轮已调用 ${activeToolActivities.length} 个工具`}
            </span>
            <span className="underline opacity-75 shrink-0">查看 X-Ray</span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {activeToolActivities.map((act) => {
              const label = TOOL_LABEL_MAP[act.name] ?? act.name;
              const pillFill =
                act.status === 'running'
                  ? 'fill-cream'
                  : act.status === 'ok'
                    ? 'fill-mint'
                    : 'fill-coral';
              return (
                <span
                  key={act.id}
                  title={`${act.name}: ${act.summary}`}
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current/65 text-[10px] font-extrabold max-w-full ${pillFill}`}
                >
                  {act.status === 'running' ? (
                    <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                  ) : act.status === 'ok' ? (
                    <CheckCircle2 className="w-2.5 h-2.5 em-green shrink-0" />
                  ) : (
                    <AlertCircle className="w-2.5 h-2.5 em-red shrink-0" />
                  )}
                  <span className="font-black shrink-0">{label}</span>
                  {act.summary && (
                    <span className="truncate opacity-80 max-w-[140px]">
                      {act.summary}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        </button>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full min-h-0 min-w-0 relative fill-paper">
      {/* Compact Persona & Live Connection Header */}
      {!compactHeader && (
        <div className="px-2.5 py-2 border-b-2 border-current flex items-center justify-between gap-1.5 bg-[var(--bg-muted)] shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="text-xs font-black truncate">{plugin.tutorPersona}</span>
            </div>
            <div className="text-[10px] font-bold opacity-70 truncate">
              {activeModelLabel}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {hasTelemetry && (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full border-[1.5px] border-current fill-mint text-[10px] font-black shrink-0"
                title="Agent 已同步左侧交互沙盒的实时状态"
              >
                <Activity className="w-2.5 h-2.5" />
                沙盒连线
              </span>
            )}
            {messages.length > 0 && !isStreamingHere && (
              <button
                type="button"
                onClick={() => void clearCardChat(activeCard.id)}
                title="清空本卡片对话记录 (/clear)"
                aria-label="清空本卡片对话记录"
                className="p-1 rounded-md border border-current/40 fill-paper hover:bg-[var(--fill-coral)] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4-Mode Compact Switcher */}
      <div className="px-2 py-1.5 border-b-[1.5px] border-current/25 flex items-center gap-1 shrink-0">
        {MODE_OPTIONS.map((opt) => {
          const active = mode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              title={opt.hint}
              className={`flex-1 py-1 px-1 rounded-lg border-[1.5px] text-[11px] font-black leading-none transition-all cursor-pointer ${
                active
                  ? `border-current ${opt.activeClass} shadow-[2px_2px_0_var(--shadow-ink)] -translate-y-[1px]`
                  : 'border-current/30 fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Strict Source Grounding Strip */}
      <div className="px-2 py-1 border-b border-current/20 fill-paper flex items-center justify-between gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setStrictGrounding((v) => !v)}
          title="严格溯源模式：仅基于已启用参考资料回答并附 [n: 来源 · 位置] 引用标记"
          className={`px-2 py-0.5 rounded-full border-[1.5px] text-[10.5px] font-black inline-flex items-center gap-1 transition-all cursor-pointer ${
            strictGrounding
              ? 'border-current fill-mint shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
              : 'border-current/40 fill-paper opacity-80 hover:opacity-100'
          }`}
        >
          <ShieldCheck className="w-3 h-3 shrink-0" />
          仅据资料库作答
        </button>

        <span className="text-[10px] font-bold opacity-70 truncate">
          {pluginReferences.length > 0
            ? `已启用资料 ${enabledRefNames.length}/${pluginReferences.length}`
            : '可在右侧导入资料'}
        </span>
      </div>

      {/* Staggered Manga Speech Bubble Conversation Feed */}
      <div className="flex-1 overflow-y-auto ink-scroll px-2.5 py-2.5 space-y-2.5 min-h-0 min-w-0">
        {messages.length === 0 && !isStreamingHere ? (
          <div className="space-y-2.5 min-w-0">
            <div className="bubble-agent p-2.5 text-xs leading-relaxed break-words">
              <div className="font-black mb-1">
                你好！我是你的{plugin.tutorPersona}
              </div>
              <p className="font-medium opacity-90">
                当前正在精读 <span className="hl-yellow font-black px-0.5">《{activeCard.title}》</span>。
                输入 <span className="font-mono font-black">/</span> 唤出学习技能（如 <span className="font-mono font-bold">/card</span>、<span className="font-mono font-bold">/feynman</span>），输入 <span className="font-mono font-black">@</span> 引用卡片、大书资料或便签！
              </p>
            </div>

            <div className="flex flex-col gap-1.5 pt-0.5">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleSend(prompt)}
                  className="text-left px-2.5 py-1.5 rounded-xl border-[1.5px] border-dashed border-current/60 fill-paper hover:bg-[var(--fill-cream)] text-[11px] font-extrabold leading-snug transition-colors cursor-pointer"
                >
                  ✦ {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isUser = msg.role === 'user';
            const isLastMessage = idx === messages.length - 1;
            return (
              <div key={msg.id} className="space-y-1.5 w-full min-w-0">
                <div
                  className={`flex flex-col w-full min-w-0 ${
                    isUser ? 'items-end' : 'items-start'
                  }`}
                >
                  {msg.comparedCardTitle && (
                    <span className="mb-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current/50 fill-lilac text-[10px] font-black max-w-full">
                      <Link2 className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">联动《{msg.comparedCardTitle}》</span>
                    </span>
                  )}
                  <div
                    className={`max-w-[95%] min-w-0 overflow-hidden px-2.5 py-2 text-xs leading-relaxed break-words ${
                      isUser ? 'bubble-user font-bold' : 'bubble-agent'
                    }`}
                  >
                    {isUser ? (
                      <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                    ) : (
                      <div className="space-y-1.5 min-w-0 w-full">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={AGENT_MARKDOWN_COMPONENTS}
                        >
                          {msg.content}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>
                  {!isUser && msg.modelUsed && (
                    <span className="mt-0.5 px-1 text-[9px] font-bold opacity-55">
                      {msg.modelUsed}
                    </span>
                  )}
                </div>

                {/* Compact Completed Tool Summary Strip on Latest Assistant Turn */}
                {isLastMessage &&
                  !isUser &&
                  !isStreamingHere &&
                  renderToolActivityStrip(false)}
              </div>
            );
          })
        )}

        {/* Tier-2 Custom Tool Approval Cards */}
        {pendingToolProposals.length > 0 && (
          <div className="space-y-2 w-full min-w-0">
            {pendingToolProposals.map((proposal) => {
              const codeOpen = Boolean(expandedProposalIds[proposal.proposalId]);
              const isActing = actingProposalId === proposal.proposalId;
              const hasWarnings = proposal.safetyWarnings.length > 0;
              return (
                <div
                  key={proposal.proposalId}
                  className="rounded-xl border-2 border-current fill-cream p-2.5 space-y-2 shadow-[2.5px_2.5px_0_var(--shadow-ink)]"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-current fill-coral text-[10px] font-black mb-1">
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                        需人工确认 · 自定义 Python 工具
                      </span>
                      <div className="font-mono text-xs font-black break-all">
                        {proposal.name}
                      </div>
                    </div>
                  </div>

                  <p className="text-[11.5px] font-bold leading-snug m-0">
                    {proposal.description}
                  </p>

                  {proposal.allowedPaths && proposal.allowedPaths.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] font-black opacity-75">声明路径:</span>
                      {proposal.allowedPaths.map((p) => (
                        <span
                          key={p}
                          className="px-1.5 py-0.5 rounded border border-current/50 fill-paper font-mono text-[10px] font-bold max-w-full truncate"
                          title={p}
                        >
                          {p}
                        </span>
                      ))}
                    </div>
                  )}

                  {hasWarnings ? (
                    <div className="rounded-lg border-[1.5px] border-current fill-coral p-2 space-y-0.5 text-[10.5px] font-extrabold">
                      <div className="font-black">安全检查提示：</div>
                      {proposal.safetyWarnings.map((w, idx) => (
                        <div key={idx} className="leading-snug">
                          • {w}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-current/60 fill-mint text-[10px] font-black">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      静态检查通过 · 隔离无密钥子进程运行（15 秒超时）
                    </div>
                  )}

                  <div className="rounded-lg border-[1.5px] border-current/70 fill-paper overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedProposalIds((prev) => ({
                          ...prev,
                          [proposal.proposalId]: !prev[proposal.proposalId],
                        }))
                      }
                      className="w-full px-2 py-1 flex items-center justify-between text-[11px] font-black hover:bg-[var(--bg-muted)] cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-1">
                        <Code2 className="w-3 h-3" />
                        {codeOpen ? '收起 Python 源码' : '展开查看完整 Python 源码'}
                      </span>
                      {codeOpen ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                    {codeOpen && (
                      <pre className="m-0 p-2 border-t border-current/30 bg-[var(--bg-muted)] text-[10.5px] font-mono leading-relaxed max-h-[200px] overflow-auto ink-scroll">
                        <code>{proposal.scriptCode}</code>
                      </pre>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={isActing}
                      onClick={() =>
                        void handleRejectProposal(proposal.proposalId, proposal.name)
                      }
                      className="ink-btn fill-paper px-2.5 py-1 text-[11px] font-black cursor-pointer"
                    >
                      拒绝
                    </button>
                    <button
                      type="button"
                      disabled={isActing}
                      onClick={() =>
                        void handleApproveProposal(proposal.proposalId, proposal.name)
                      }
                      className="ink-btn fill-mint px-2.5 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      {isActing ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          执行中…
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          批准运行并加入工具库
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Approved / Rejected Custom Tool Execution Results */}
        {proposalResults.length > 0 && (
          <div className="space-y-1.5 w-full min-w-0">
            {proposalResults.map((res) => (
              <div
                key={res.id}
                className={`rounded-xl border-[1.5px] border-current p-2 text-[11px] space-y-1 ${
                  res.status === 'approved' ? 'fill-mint' : 'fill-paper'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 font-black">
                  <span className="truncate font-mono">
                    {res.status === 'approved' ? '✓ 已批准运行：' : '已拒绝：'}
                    {res.name}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setProposalResults((prev) => prev.filter((item) => item.id !== res.id))
                    }
                    aria-label="关闭结果提示"
                    className="p-0.5 rounded hover:bg-black/10 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <pre className="m-0 p-1.5 rounded-lg border border-current/35 fill-paper font-mono text-[10.5px] whitespace-pre-wrap break-words max-h-[140px] overflow-y-auto ink-scroll">
                  {res.output}
                </pre>
              </div>
            ))}
          </div>
        )}

        {/* Live Tool Activity Pills + Live Streaming Bubble */}
        {isStreamingHere && (
          <div className="flex flex-col items-start gap-1.5 w-full min-w-0">
            {renderToolActivityStrip(true)}
            <div className="bubble-agent max-w-[95%] min-w-0 overflow-hidden px-2.5 py-2 text-xs leading-relaxed break-words">
              {streamingText ? (
                <div className="space-y-1.5 min-w-0 w-full">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={AGENT_MARKDOWN_COMPONENTS}
                  >
                    {streamingText}
                  </ReactMarkdown>
                  <span className="inline-block w-1.5 h-3.5 align-middle ml-0.5 bg-current animate-pulse" />
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 font-black text-[11px]">
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce [animation-delay:120ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce [animation-delay:240ms]" />
                  <span className="ml-1">
                    {mode === 'reasoner' ? 'R1 深度推演中…' : 'Agent 思考中…'}
                  </span>
                </span>
              )}
            </div>
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Skill & Context Composer Dock (with Floating / Skills & @ Mentions Palettes) */}
      <div className="p-2 border-t-2 border-current bg-[var(--bg-muted)] shrink-0 relative">
        {/* Floating Slash Skills Palette */}
        {activePaletteKind === 'slash' && (
          <div className="absolute left-2 right-2 bottom-full mb-1.5 z-30 ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]">
            <div className="px-2.5 py-1.5 border-b-[1.5px] border-current/25 fill-cream flex items-center justify-between text-[10px] font-black">
              <span className="inline-flex items-center gap-1">
                <Slash className="w-3 h-3" />
                学习技能指令（↑↓ 选择 · Enter/Tab 确认 · Esc 关闭）
              </span>
              <button
                type="button"
                onClick={closePalette}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                aria-label="关闭技能面板"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="max-h-[220px] overflow-y-auto ink-scroll p-1 space-y-0.5">
              {filteredSkills.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[11px] font-bold opacity-70">
                  没有匹配的学习技能
                </div>
              ) : (
                filteredSkills.map((skill, idx) => {
                  const cat = SKILL_CATEGORY_META[skill.category] ?? SKILL_CATEGORY_META.analyze;
                  const active = idx === highlightIdx;
                  return (
                    <button
                      key={skill.id}
                      type="button"
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectSkill(skill);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-lg border transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                        active
                          ? 'border-current fill-cream shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                          : 'border-transparent hover:bg-[var(--bg-muted)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-black">
                            {skill.command}
                          </span>
                          <span className="text-xs font-black truncate">{skill.name}</span>
                        </div>
                        <div className="text-[10.5px] font-medium opacity-75 truncate">
                          {skill.description}
                        </div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded border border-current/50 text-[9px] font-black shrink-0 ${cat.fill}`}
                      >
                        {cat.label}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Floating @ Context Mentions Palette (3 Sections: Cards / Refs / Stickies) */}
        {activePaletteKind === 'mention' && (
          <div className="absolute left-2 right-2 bottom-full mb-1.5 z-30 ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]">
            <div className="px-2.5 py-1.5 border-b-[1.5px] border-current/25 fill-sky flex items-center justify-between text-[10px] font-black">
              <span className="inline-flex items-center gap-1">
                <AtSign className="w-3 h-3" />
                引用上下文（卡片 / 参考资料 / 便签）
              </span>
              <button
                type="button"
                onClick={closePalette}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                aria-label="关闭引用面板"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="max-h-[240px] overflow-y-auto ink-scroll p-1 space-y-1.5">
              {mentionSections.flat.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[11px] font-bold opacity-70">
                  暂无可引用的匹配项
                </div>
              ) : (
                <>
                  {mentionSections.cardOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        本学科卡片
                      </div>
                      {mentionSections.cardOptions.map((opt) => {
                        const flatIdx = mentionSections.flat.indexOf(opt);
                        const active = flatIdx === highlightIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectMention(opt);
                            }}
                            className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              active
                                ? 'border-current fill-sky font-black'
                                : 'border-transparent hover:bg-[var(--bg-muted)] font-bold'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-[10px] opacity-70 shrink-0">
                              {opt.sublabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {mentionSections.refOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <FileText className="w-3 h-3" />
                        参考资料
                      </div>
                      {mentionSections.refOptions.map((opt) => {
                        const flatIdx = mentionSections.flat.indexOf(opt);
                        const active = flatIdx === highlightIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectMention(opt);
                            }}
                            className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              active
                                ? 'border-current fill-cream font-black'
                                : 'border-transparent hover:bg-[var(--bg-muted)] font-bold'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-[10px] opacity-70 shrink-0">
                              {opt.sublabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {mentionSections.stickyOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <StickyNoteIcon className="w-3 h-3" />
                        手账便签
                      </div>
                      {mentionSections.stickyOptions.map((opt) => {
                        const flatIdx = mentionSections.flat.indexOf(opt);
                        const active = flatIdx === highlightIdx;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onMouseEnter={() => setHighlightIdx(flatIdx)}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleSelectMention(opt);
                            }}
                            className={`w-full text-left px-2 py-1 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-pointer ${
                              active
                                ? 'border-current fill-mint font-black'
                                : 'border-transparent hover:bg-[var(--bg-muted)] font-bold'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="text-[10px] opacity-70 truncate max-w-[110px]">
                              {opt.sublabel}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {/* Active Context Chips Bar (Skill + @Card + @Refs + @Stickies) */}
        {hasContextChips && (
          <div className="flex flex-wrap items-center gap-1 mb-1.5">
            {activeSkill && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-lilac text-[10.5px] font-black max-w-full">
                <span className="font-mono">{activeSkill.command}</span>
                <span className="truncate">{activeSkill.name}</span>
                <button
                  type="button"
                  onClick={() => setActiveSkill(null)}
                  aria-label="移除技能"
                  className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            )}

            {compareCard && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-sky text-[10.5px] font-black max-w-[210px]">
                <Link2 className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">@卡片: {compareCard.title}</span>
                <button
                  type="button"
                  onClick={() => setCompareCard(null)}
                  aria-label="移除对比卡片"
                  className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            )}

            {mentionedRefNames.map((refName) => (
              <span
                key={refName}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-cream text-[10.5px] font-black max-w-[210px]"
              >
                <FileText className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">@资料: {refName}</span>
                <button
                  type="button"
                  onClick={() =>
                    setMentionedRefNames((prev) => prev.filter((n) => n !== refName))
                  }
                  aria-label="移除引用资料"
                  className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            ))}

            {resolvedMentionedStickies.map((st) => (
              <span
                key={st.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-mint text-[10.5px] font-black max-w-[190px]"
              >
                <StickyNoteIcon className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">@便签: {st.title}</span>
                <button
                  type="button"
                  onClick={() =>
                    setMentionedStickyIds((prev) => prev.filter((id) => id !== st.id))
                  }
                  aria-label="移除引用便签"
                  className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Signature Sketch Bottom "agent" Dock */}
        <div className="rounded-xl border-2 border-current fill-paper shadow-[2px_2px_0_var(--shadow-ink)] overflow-hidden">
          <div className="px-2 py-0.5 border-b border-current/25 flex items-center justify-between gap-1 bg-black/[0.03]">
            <span className="font-mono text-[10px] font-black tracking-wider uppercase">
              agent
            </span>
            <span className="text-[10px] font-bold opacity-65 truncate">
              {isStreamingHere
                ? 'Esc 停止 · Enter 插话改向'
                : 'Enter 发送 · Shift+Enter 换行'}
            </span>
          </div>

          <div className="p-1.5">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setCaretPos(e.target.selectionStart ?? e.target.value.length);
                setManualMenu(null);
                setDismissedTriggerKey(null);
              }}
              onClick={(e) =>
                setCaretPos(e.currentTarget.selectionStart ?? input.length)
              }
              onKeyUp={(e) =>
                setCaretPos(e.currentTarget.selectionStart ?? input.length)
              }
              onKeyDown={handleTextareaKeyDown}
              rows={2}
              placeholder={
                isStreamingHere
                  ? '生成中可直接插话，按 Enter 立即打断并改向…'
                  : activeSkill
                    ? `补充「${activeSkill.name}」要求，或直接按 Enter 执行…`
                    : '输入提问，/ 唤出技能，@ 引用卡片/资料/便签…'
              }
              className="w-full min-w-0 bg-transparent text-xs font-bold leading-snug resize-none focus:outline-none max-h-28"
            />
          </div>

          {/* Composer Footer: / Skills & @ Mentions Trigger Pills + Stop / Steer / Send */}
          <div className="px-1.5 pb-1.5 pt-0.5 flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setManualMenu((curr) => (curr === 'slash' ? null : 'slash'));
                  textareaRef.current?.focus();
                }}
                title="打开学习技能菜单 (/)"
                className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer ${
                  activePaletteKind === 'slash' ? 'fill-cream' : 'fill-paper hover:bg-[var(--fill-cream)]'
                }`}
              >
                <Slash className="w-3 h-3" />
                技能
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualMenu((curr) => (curr === 'mention' ? null : 'mention'));
                  textareaRef.current?.focus();
                }}
                title="引用本学科卡片、参考资料或手账便签 (@)"
                className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer ${
                  activePaletteKind === 'mention' ? 'fill-sky' : 'fill-paper hover:bg-[var(--fill-sky)]'
                }`}
              >
                <AtSign className="w-3 h-3" />
                引用
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {isStreamingHere ? (
                <>
                  <button
                    type="button"
                    onClick={() => abortAgentStream('stop')}
                    title="立即停止当前生成 (Esc)"
                    className="px-2 py-1 rounded-lg border-2 border-[#1E1D1B] bg-[#C82829] text-white text-[11px] font-black inline-flex items-center gap-1 shadow-[2px_2px_0_var(--shadow-ink)] hover:brightness-110 cursor-pointer"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    停止 (Esc)
                  </button>
                  {hasDraftToSend && (
                    <button
                      type="button"
                      onClick={() => handleSend()}
                      title="打断当前生成并按新方向继续 (Enter)"
                      className="ink-btn fill-coral px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CornerDownLeft className="w-3 h-3" />
                      插话改向
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!hasDraftToSend}
                  aria-label="发送给 Agent"
                  className="ink-btn fill-sky px-2.5 py-1 text-[11px] font-black inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  发送
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Drag-Over Compare Drop Overlay */}
      {isDropTarget && (
        <div
          style={{
            backgroundColor: 'color-mix(in srgb, var(--fill-lilac) 86%, transparent)',
          }}
          className="pointer-events-none absolute inset-1.5 z-20 rounded-xl border-[2.5px] border-dashed border-current backdrop-blur-[1px] flex flex-col items-center justify-center p-4 text-center"
        >
          <div className="ink-card fill-paper px-3 py-2 flex flex-col items-center gap-1">
            <Link2 className="w-5 h-5" />
            <span className="text-xs font-black">松手拖入 Agent</span>
            <span className="text-[11px] font-bold opacity-80">
              立即与当前卡片跨卡联动对比！
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentPane;
