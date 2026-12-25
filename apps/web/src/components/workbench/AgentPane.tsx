import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentChatRequest,
  AppLocale,
  KnowledgeCard,
  KnowledgePluginWithCards,
  LearningSkillDefinition,
} from '@learning-os/shared';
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
import { SketchMarkdown } from '../common/SketchMarkdown';
import {
  tWorkbench,
  useWorkbenchI18n,
  type WorkbenchMessageKey,
} from './workbenchI18n';

interface AgentPaneProps {
  plugin: KnowledgePluginWithCards;
  activeCard: KnowledgeCard;
  compareCard: KnowledgeCard | null;
  isDropTarget?: boolean;
  compactHeader?: boolean;
}

const REASONING_EFFORT_CYCLE: Array<{
  id: 'low' | 'medium' | 'high';
  labelKey: WorkbenchMessageKey;
  hintKey: WorkbenchMessageKey;
  fill: string;
}> = [
  {
    id: 'low',
    labelKey: 'agent.effort.low.label',
    hintKey: 'agent.effort.low.hint',
    fill: 'fill-paper',
  },
  {
    id: 'medium',
    labelKey: 'agent.effort.medium.label',
    hintKey: 'agent.effort.medium.hint',
    fill: 'fill-cream',
  },
  {
    id: 'high',
    labelKey: 'agent.effort.high.label',
    hintKey: 'agent.effort.high.hint',
    fill: 'fill-lilac',
  },
];

const MODE_OPTIONS: Array<{
  id: 'explain' | 'socratic' | 'quiz';
  labelKey: WorkbenchMessageKey;
  hintKey: WorkbenchMessageKey;
  activeClass: string;
}> = [
  {
    id: 'explain',
    labelKey: 'agent.mode.explain.label',
    hintKey: 'agent.mode.explain.hint',
    activeClass: 'fill-sky',
  },
  {
    id: 'socratic',
    labelKey: 'agent.mode.socratic.label',
    hintKey: 'agent.mode.socratic.hint',
    activeClass: 'fill-mint',
  },
  {
    id: 'quiz',
    labelKey: 'agent.mode.quiz.label',
    hintKey: 'agent.mode.quiz.hint',
    activeClass: 'fill-cream',
  },
];

const SKILL_CATEGORY_META: Record<
  LearningSkillDefinition['category'],
  { labelKey: WorkbenchMessageKey; fill: string }
> = {
  create: { labelKey: 'agent.skillCat.create', fill: 'fill-mint' },
  drill: { labelKey: 'agent.skillCat.drill', fill: 'fill-cream' },
  analyze: { labelKey: 'agent.skillCat.analyze', fill: 'fill-lilac' },
  session: { labelKey: 'agent.skillCat.session', fill: 'fill-paper' },
};

const TOOL_LABEL_KEY_MAP: Record<string, WorkbenchMessageKey> = {
  search_library: 'agent.tool.search_library',
  propose_custom_tool: 'agent.tool.propose_custom_tool',
  inspect_reference_file: 'agent.tool.inspect_reference_file',
  list_reference_files: 'agent.tool.list_reference_files',
  create_card: 'agent.tool.create_card',
  update_card: 'agent.tool.update_card',
  patch_card_html: 'agent.tool.patch_card_html',
  control_workspace_ui: 'agent.tool.control_workspace_ui',
  update_ui_preferences: 'agent.tool.update_ui_preferences',
  inspect_app_diagnostics: 'agent.tool.inspect_app_diagnostics',
  create_plan_item: 'agent.tool.create_plan_item',
  pin_sticky_note: 'agent.tool.pin_sticky_note',
  read_card: 'agent.tool.read_card',
  list_plugin_cards: 'agent.tool.list_plugin_cards',
  append_video_note: 'agent.tool.append_video_note',
  vision_bridge: 'agent.tool.vision_bridge',
};

function formatToolLabel(name: string, locale: AppLocale): string {
  const mappedKey = TOOL_LABEL_KEY_MAP[name];
  if (mappedKey) return tWorkbench(locale, mappedKey);
  if (name.startsWith('mcp__')) {
    const parts = name.split('__').filter(Boolean);
    const toolName =
      parts.length >= 3 ? parts.slice(2).join('__') : parts[1] || name;
    return `MCP · ${toolName}`;
  }
  return name;
}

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

export function AgentPane({
  plugin,
  activeCard,
  compareCard,
  isDropTarget = false,
  compactHeader = false,
}: AgentPaneProps) {
  const { locale, t } = useWorkbenchI18n();
  const [mode, setMode] = useState<AgentChatRequest['mode']>('explain');
  const defaultReasoningEffort = useOSStore(
    (s) => s.preferences.defaultReasoningEffort
  );
  const [reasoningEffort, setReasoningEffort] = useState<'low' | 'medium' | 'high'>(
    () => useOSStore.getState().preferences.defaultReasoningEffort
  );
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

  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastDraftSeqRef = useRef<number>(0);

  const chatsByCard = useOSStore((s) => s.chatsByCard);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const streamingText = useOSStore((s) => s.streamingText);
  const widgetTelemetry = useOSStore((s) => s.widgetTelemetry);
  const settings = useOSStore((s) => s.settings);
  const stickies = useOSStore((s) => s.stickies);
  const skills = useOSStore((s) => s.skills);
  const activeToolActivities = useOSStore((s) => s.activeToolActivities);
  const pendingToolProposals = useOSStore((s) => s.pendingToolProposals);
  const pendingAgentDraft = useOSStore((s) => s.pendingAgentDraft);
  const setPendingAgentDraft = useOSStore((s) => s.setPendingAgentDraft);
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

  // Keep reasoningEffort aligned when user or AI updates preferences.defaultReasoningEffort
  useEffect(() => {
    setReasoningEffort(defaultReasoningEffort);
  }, [defaultReasoningEffort]);

  // Consume pendingAgentDraft (e.g. from InteractiveHtmlSandbox "让 AI 改进") only on the visible AgentPane
  useEffect(() => {
    if (!pendingAgentDraft) return;
    if (pendingAgentDraft.seq <= lastDraftSeqRef.current) return;
    const ta = textareaRef.current;
    if (!ta || ta.getClientRects().length === 0) return;

    lastDraftSeqRef.current = pendingAgentDraft.seq;
    const draftText = pendingAgentDraft.text;
    setInput(draftText);
    setCaretPos(draftText.length);
    setManualMenu(null);
    setDismissedTriggerKey(null);
    setPendingAgentDraft(null);
    window.requestAnimationFrame(() => {
      const target = textareaRef.current;
      if (target) {
        target.focus();
        target.setSelectionRange(draftText.length, draftText.length);
      }
    });
  }, [pendingAgentDraft, setPendingAgentDraft]);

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
    return settings?.primary?.model || t('agent.modelUnconfigured');
  }, [settings, t]);

  const handleFeedScroll = () => {
    const el = feedScrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom <= 72;
  };

  useEffect(() => {
    isNearBottomRef.current = true;
    const el = feedScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeCard.id]);

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    const el = feedScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    messages.length,
    streamingText,
    isStreamingHere,
    activeToolActivities.length,
    pendingToolProposals.length,
    proposalResults.length,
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
        sublabel: `#${card.tag || t('agent.defaultCardTag')}`,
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
          sublabel:
            r.source === 'linked'
              ? t('agent.refLinked')
              : t('agent.refUploaded'),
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
        label: st.title || t('agent.untitledSticky'),
        sublabel: st.text.slice(0, 24),
        stickyId: st.id,
      }));

    return {
      cardOptions,
      refOptions,
      stickyOptions,
      flat: [...cardOptions, ...refOptions, ...stickyOptions],
    };
  }, [plugin.cards, activeCard.id, pluginReferences, stickies, paletteQuery, t]);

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
    if (
      skill.preferredMode === 'explain' ||
      skill.preferredMode === 'socratic' ||
      skill.preferredMode === 'quiz'
    ) {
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
      effectiveMessage = t('agent.skillFallbackMsg', {
        command: resolvedSkill.command,
        name: resolvedSkill.name,
      });
    }

    if (!effectiveMessage) return;

    const effectiveMode =
      overrideMode ?? resolvedSkill?.preferredMode ?? mode;
    if (
      !overrideMode &&
      (resolvedSkill?.preferredMode === 'explain' ||
        resolvedSkill?.preferredMode === 'socratic' ||
        resolvedSkill?.preferredMode === 'quiz')
    ) {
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

    isNearBottomRef.current = true;
    void sendAgentMessage({
      message: effectiveMessage,
      mode: effectiveMode,
      compareCardId: compareCard?.id,
      skillCommand: skillCmd,
      mentionedRefNames: refsToSend,
      mentionedStickyIds: stickiesToSend,
      enabledRefNames: pluginReferences.length > 0 ? enabledRefNames : undefined,
      strictGrounding: strictGrounding || undefined,
      reasoningEffort,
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
        t('agent.quickPromptCompare1', {
          active: activeCard.title,
          compare: compareCard.title,
        }),
        t('agent.quickPromptCompare2'),
      ];
    }
    return [t('agent.quickPrompt1'), t('agent.quickPrompt2')];
  }, [activeCard.title, compareCard, t]);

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
        : t('agent.proposalApprovedFallback');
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
          output: t('agent.proposalRejectedFallback'),
        },
      ]);
    } finally {
      setActingProposalId(null);
    }
  };

  const currentEffortMeta =
    REASONING_EFFORT_CYCLE.find((item) => item.id === reasoningEffort) ??
    REASONING_EFFORT_CYCLE[1];

  const cycleReasoningEffort = () => {
    const idx = REASONING_EFFORT_CYCLE.findIndex((item) => item.id === reasoningEffort);
    const next = REASONING_EFFORT_CYCLE[(idx + 1) % REASONING_EFFORT_CYCLE.length];
    setReasoningEffort(next.id);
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
          title={t('agent.xrayTitle')}
          className="w-full text-left rounded-xl border-[1.5px] border-dashed border-current/65 bg-[var(--bg-muted)] hover:bg-[var(--fill-cream)] px-2 py-1.5 transition-colors cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between gap-1.5 text-[10px] font-black">
            <span className="inline-flex items-center gap-1">
              <Wrench className="w-3 h-3 shrink-0" />
              {live
                ? t('agent.toolsRunning', { count: activeToolActivities.length })
                : t('agent.toolsUsed', { count: activeToolActivities.length })}
            </span>
            <span className="underline opacity-75 shrink-0">
              {t('agent.openXray')}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {activeToolActivities.map((act) => {
              const label = formatToolLabel(act.name, locale);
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
                title={t('agent.telemetryTitle')}
              >
                <Activity className="w-2.5 h-2.5" />
                {t('agent.telemetryBadge')}
              </span>
            )}
            {messages.length > 0 && !isStreamingHere && (
              <button
                type="button"
                onClick={() => void clearCardChat(activeCard.id)}
                title={t('agent.clearChatTitle')}
                aria-label={t('agent.clearChatAria')}
                className="p-1 rounded-md border border-current/40 fill-paper hover:bg-[var(--fill-coral)] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3-Mode Compact Teaching Switcher */}
      <div className="px-2 py-1.5 border-b-[1.5px] border-current/25 flex items-center gap-1 shrink-0">
        {MODE_OPTIONS.map((opt) => {
          const active = mode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              title={t(opt.hintKey)}
              className={`flex-1 py-1 px-1 rounded-lg border-[1.5px] text-[11px] font-black leading-none transition-all cursor-pointer ${
                active
                  ? `border-current ${opt.activeClass} shadow-[2px_2px_0_var(--shadow-ink)] -translate-y-[1px]`
                  : 'border-current/30 fill-paper opacity-75 hover:opacity-100'
              }`}
            >
              {t(opt.labelKey)}
            </button>
          );
        })}
      </div>

      {/* Strict Source Grounding Strip */}
      <div className="px-2 py-1 border-b border-current/20 fill-paper flex items-center justify-between gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setStrictGrounding((v) => !v)}
          title={t('agent.strictGroundingTitle')}
          className={`px-2 py-0.5 rounded-full border-[1.5px] text-[10.5px] font-black inline-flex items-center gap-1 transition-all cursor-pointer ${
            strictGrounding
              ? 'border-current fill-mint shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
              : 'border-current/40 fill-paper opacity-80 hover:opacity-100'
          }`}
        >
          <ShieldCheck className="w-3 h-3 shrink-0" />
          {t('agent.strictGrounding')}
        </button>

        <span className="text-[10px] font-bold opacity-70 truncate">
          {pluginReferences.length > 0
            ? t('agent.sourcesActiveCount', {
                enabled: enabledRefNames.length,
                total: pluginReferences.length,
              })
            : t('agent.importSourcesHint')}
        </span>
      </div>

      {/* Staggered Manga Speech Bubble Conversation Feed */}
      <div
        ref={feedScrollRef}
        onScroll={handleFeedScroll}
        className="flex-1 overflow-y-auto ink-scroll px-2.5 py-2.5 space-y-2.5 min-h-0 min-w-0"
      >
        {messages.length === 0 && !isStreamingHere ? (
          <div className="space-y-2.5 min-w-0">
            <div className="bubble-agent p-2.5 text-xs leading-relaxed break-words">
              <div className="font-black mb-1">
                {t('agent.welcomeTitle', { persona: plugin.tutorPersona })}
              </div>
              <p className="font-medium opacity-90">
                {t('agent.welcomePrefix')}
                <span className="hl-yellow font-black px-0.5">
                  {t('agent.welcomeCardWrap', { title: activeCard.title })}
                </span>
                {t('agent.welcomeMid1')}
                <span className="font-mono font-black">/</span>
                {t('agent.welcomeMid2')}
                <span className="font-mono font-bold">/card</span>
                {t('agent.welcomeMid3')}
                <span className="font-mono font-bold">/feynman</span>
                {t('agent.welcomeMid4')}
                <span className="font-mono font-black">@</span>
                {t('agent.welcomeSuffix')}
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
                      <span className="truncate">
                        {t('agent.comparingCard', { title: msg.comparedCardTitle })}
                      </span>
                    </span>
                  )}
                  <div
                    className={`max-w-[95%] min-w-0 overflow-hidden break-words ${
                      isUser
                        ? 'bubble-user px-2.5 py-2 text-xs leading-relaxed font-bold'
                        : 'bubble-agent px-3 py-2.5'
                    }`}
                  >
                    {isUser ? (
                      <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                    ) : (
                      <SketchMarkdown content={msg.content} compact />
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
                        {t('agent.proposalBadge')}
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
                      <span className="text-[10px] font-black opacity-75">
                        {t('agent.proposalPaths')}
                      </span>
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
                      <div className="font-black">{t('agent.proposalWarnings')}</div>
                      {proposal.safetyWarnings.map((w, idx) => (
                        <div key={idx} className="leading-snug">
                          • {w}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-current/60 fill-mint text-[10px] font-black">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      {t('agent.proposalStaticOk')}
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
                        {codeOpen
                          ? t('agent.proposalHideCode')
                          : t('agent.proposalShowCode')}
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
                      {t('agent.proposalReject')}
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
                          {t('agent.proposalRunning')}
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          {t('agent.proposalApprove')}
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
                    {res.status === 'approved'
                      ? t('agent.proposalApprovedPrefix')
                      : t('agent.proposalRejectedPrefix')}
                    {res.name}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setProposalResults((prev) => prev.filter((item) => item.id !== res.id))
                    }
                    aria-label={t('agent.proposalDismissAria')}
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
            <div className="bubble-agent max-w-[95%] min-w-0 overflow-hidden px-3 py-2.5 break-words">
              {streamingText ? (
                <div className="min-w-0 w-full">
                  <SketchMarkdown content={streamingText} compact />
                  <span className="inline-block w-1.5 h-3.5 mt-1 align-middle bg-current animate-pulse" />
                </div>
              ) : (
                <span className="inline-flex items-center gap-1 font-black text-[11px]">
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce [animation-delay:120ms]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-current animate-bounce [animation-delay:240ms]" />
                  <span className="ml-1">{t('agent.thinking')}</span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* End of Feed */}
      </div>

      {/* Skill & Context Composer Dock (with Floating / Skills & @ Mentions Palettes) */}
      <div className="p-2 border-t-2 border-current bg-[var(--bg-muted)] shrink-0 relative">
        {/* Floating Slash Skills Palette */}
        {activePaletteKind === 'slash' && (
          <div className="absolute left-2 right-2 bottom-full mb-1.5 z-30 ink-box fill-paper overflow-hidden shadow-[4px_4px_0_var(--shadow-ink)]">
            <div className="px-2.5 py-1.5 border-b-[1.5px] border-current/25 fill-cream flex items-center justify-between text-[10px] font-black">
              <span className="inline-flex items-center gap-1">
                <Slash className="w-3 h-3" />
                {t('agent.slashHeader')}
              </span>
              <button
                type="button"
                onClick={closePalette}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                aria-label={t('agent.closeSlashAria')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="max-h-[220px] overflow-y-auto ink-scroll p-1 space-y-0.5">
              {filteredSkills.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[11px] font-bold opacity-70">
                  {t('agent.slashEmpty')}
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
                        {t(cat.labelKey)}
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
                {t('agent.mentionHeader')}
              </span>
              <button
                type="button"
                onClick={closePalette}
                className="p-0.5 rounded hover:bg-black/10 cursor-pointer"
                aria-label={t('agent.closeMentionAria')}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <div className="max-h-[240px] overflow-y-auto ink-scroll p-1 space-y-1.5">
              {mentionSections.flat.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[11px] font-bold opacity-70">
                  {t('agent.mentionEmpty')}
                </div>
              ) : (
                <>
                  {mentionSections.cardOptions.length > 0 && (
                    <div className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-black opacity-65 inline-flex items-center gap-1">
                        <BookOpen className="w-3 h-3" />
                        {t('agent.sectionCards')}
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
                        {t('agent.sectionRefs')}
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
                        {t('agent.sectionStickies')}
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
                  aria-label={t('agent.removeSkillAria')}
                  className="hover:opacity-100 opacity-75 cursor-pointer shrink-0"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            )}

            {compareCard && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-sky text-[10.5px] font-black max-w-[210px]">
                <Link2 className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">
                  {t('agent.chipCard', { title: compareCard.title })}
                </span>
                <button
                  type="button"
                  onClick={() => setCompareCard(null)}
                  aria-label={t('agent.removeCompareAria')}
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
                <span className="truncate">
                  {t('agent.chipRef', { name: refName })}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setMentionedRefNames((prev) => prev.filter((n) => n !== refName))
                  }
                  aria-label={t('agent.removeRefAria')}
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
                <span className="truncate">
                  {t('agent.chipSticky', { title: st.title })}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setMentionedStickyIds((prev) => prev.filter((id) => id !== st.id))
                  }
                  aria-label={t('agent.removeStickyAria')}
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
                ? t('agent.dockHintStreaming')
                : t('agent.dockHintIdle')}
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
                  ? t('agent.placeholderStreaming')
                  : activeSkill
                    ? t('agent.placeholderSkill', { name: activeSkill.name })
                    : t('agent.placeholderDefault')
              }
              className="w-full min-w-0 bg-transparent text-xs font-bold leading-snug resize-none focus:outline-none max-h-28"
            />
          </div>

          {/* Composer Footer: / Skills, @ Mentions & Reasoning Effort Cycle Pill + Stop / Steer / Send */}
          <div className="px-1.5 pb-1.5 pt-0.5 flex flex-wrap items-center justify-between gap-1">
            <div className="flex flex-wrap items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setManualMenu((curr) => (curr === 'slash' ? null : 'slash'));
                  textareaRef.current?.focus();
                }}
                title={t('agent.skillsBtnTitle')}
                className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer ${
                  activePaletteKind === 'slash' ? 'fill-cream' : 'fill-paper hover:bg-[var(--fill-cream)]'
                }`}
              >
                <Slash className="w-3 h-3" />
                {t('agent.skillsBtn')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualMenu((curr) => (curr === 'mention' ? null : 'mention'));
                  textareaRef.current?.focus();
                }}
                title={t('agent.mentionBtnTitle')}
                className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer ${
                  activePaletteKind === 'mention' ? 'fill-sky' : 'fill-paper hover:bg-[var(--fill-sky)]'
                }`}
              >
                <AtSign className="w-3 h-3" />
                {t('agent.mentionBtn')}
              </button>
              <button
                type="button"
                onClick={cycleReasoningEffort}
                title={t('agent.effortTooltip', {
                  hint: t(currentEffortMeta.hintKey),
                })}
                className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-0.5 cursor-pointer ${currentEffortMeta.fill}`}
              >
                {t('agent.effortPill', { label: t(currentEffortMeta.labelKey) })}
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {isStreamingHere ? (
                <>
                  <button
                    type="button"
                    onClick={() => abortAgentStream('stop')}
                    title={t('agent.stopTitle')}
                    className="px-2 py-1 rounded-lg border-2 border-[#1E1D1B] bg-[#C82829] text-white text-[11px] font-black inline-flex items-center gap-1 shadow-[2px_2px_0_var(--shadow-ink)] hover:brightness-110 cursor-pointer"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    {t('agent.stopBtn')}
                  </button>
                  {hasDraftToSend && (
                    <button
                      type="button"
                      onClick={() => handleSend()}
                      title={t('agent.steerTitle')}
                      className="ink-btn fill-coral px-2 py-1 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CornerDownLeft className="w-3 h-3" />
                      {t('agent.steerBtn')}
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSend()}
                  disabled={!hasDraftToSend}
                  aria-label={t('agent.sendAria')}
                  className="ink-btn fill-sky px-2.5 py-1 text-[11px] font-black inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  {t('agent.sendBtn')}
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
            <span className="text-xs font-black">{t('agent.dropTitle')}</span>
            <span className="text-[11px] font-bold opacity-80">
              {t('agent.dropDesc')}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentPane;
