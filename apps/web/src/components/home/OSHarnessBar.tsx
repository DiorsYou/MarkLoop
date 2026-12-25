import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  CornerDownLeft,
  FilePlus2,
  FolderPlus,
  Gauge,
  HardDrive,
  Loader2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  isDesktopApp,
  pickDesktopFiles,
  pickDesktopFolder,
} from '../../lib/desktop';
import { useOSStore } from '../../store/useOSStore';
import { SketchMarkdown } from '../common/SketchMarkdown';
import { PluginIcon } from '../icons/PluginIcons';

const STARTER_INTENTS: Array<{ label: string; prompt: string }> = [
  {
    label: '把便签做成互动小工具',
    prompt:
      '请查看我桌面的便签内容，选一条适合动手练习的主题，帮我生成一张互动 HTML 小工具卡片，并把对应便签挂接到这个新入口上。',
  },
  {
    label: '新建学科知识库 + 计划',
    prompt:
      '我想开启一个新学科学习库：请帮我创建一个结构清晰的知识插件，先生成 2 张精读卡片并排入 2 条今日 10 分钟学习计划。',
  },
  {
    label: '整理今日学习计划',
    prompt:
      '请浏览我当前所有的知识库与学习进度，帮我整理出今天最高效的 3 条 10 分钟学习任务，并把关键复习要点记成一张桌面便签。',
  },
];

type ReasoningEffort = 'low' | 'medium' | 'high';

const EFFORT_CYCLE: ReasoningEffort[] = ['low', 'medium', 'high'];
const EFFORT_LABEL: Record<ReasoningEffort, string> = {
  low: '思考: 轻',
  medium: '思考: 中',
  high: '思考: 深',
};
const EFFORT_FILL: Record<ReasoningEffort, string> = {
  low: 'bg-[var(--bg-surface)]',
  medium: 'fill-sky',
  high: 'fill-lilac',
};

function getPathLeaf(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

export function OSHarnessBar() {
  const osCommandState = useOSStore((s) => s.osCommandState);
  const settings = useOSStore((s) => s.settings);
  const runOSCommand = useOSStore((s) => s.runOSCommand);
  const abortOSCommand = useOSStore((s) => s.abortOSCommand);
  const clearOSCommand = useOSStore((s) => s.clearOSCommand);
  const openPlugin = useOSStore((s) => s.openPlugin);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);

  const primaryModelName = settings?.primary.model?.trim() || '';

  const [input, setInput] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('medium');
  const [localPaths, setLocalPaths] = useState<string[]>([]);
  const [isComposing, setIsComposing] = useState(false);

  const cycleEffort = () => {
    setReasoningEffort((prev) => {
      const idx = EFFORT_CYCLE.indexOf(prev);
      return EFFORT_CYCLE[(idx + 1) % EFFORT_CYCLE.length];
    });
  };

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const desktopMode = isDesktopApp();
  const isRunning = osCommandState.running;

  // Global Ctrl+K / Cmd+K shortcut to focus OS Harness Command Bar, Esc to abort running command
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        textareaRef.current?.focus();
      } else if (e.key === 'Escape' && useOSStore.getState().osCommandState.running) {
        e.preventDefault();
        useOSStore.getState().abortOSCommand('stop');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const appendLocalPaths = (paths: string[]) => {
    if (paths.length === 0) return;
    setLocalPaths((prev) => {
      const existing = new Set(prev.map((p) => p.toLowerCase()));
      const fresh = paths.filter((p) => p.trim() && !existing.has(p.trim().toLowerCase()));
      return [...prev, ...fresh.map((p) => p.trim())];
    });
  };

  const handlePickFiles = async () => {
    const picked = await pickDesktopFiles();
    appendLocalPaths(picked);
  };

  const handlePickFolder = async () => {
    const picked = await pickDesktopFolder();
    if (picked) appendLocalPaths([picked]);
  };

  const handleExecute = async (overrideMessage?: string) => {
    const text = (overrideMessage ?? input).trim();
    if (!text) return;
    const attached = localPaths.length > 0 ? [...localPaths] : undefined;
    if (!overrideMessage) {
      setInput('');
      setLocalPaths([]);
    }
    await runOSCommand({
      message: text,
      mode: 'auto',
      reasoningEffort,
      localPaths: attached,
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isComposing || e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (input.trim()) {
        void handleExecute();
      }
    } else if (e.key === 'Escape') {
      if (isRunning) {
        e.preventDefault();
        abortOSCommand('stop');
      } else if (osCommandState.open) {
        e.preventDefault();
        clearOSCommand();
      }
    }
  };

  const hasDraft = input.trim().length > 0;

  return (
    <section className="shrink-0 flex flex-col gap-2">
      {/* Main Freeform OS Harness Command Strip */}
      <div className="ink-box fill-cream p-2.5 flex flex-col gap-2">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          <div className="flex items-center gap-1.5 shrink-0">
            <PluginIcon kind="spark" className="w-8 h-8 shrink-0" />
            <div className="leading-none">
              <span className="block text-xs font-black tracking-tight">AI 指令台</span>
              <span className="hidden md:block text-[10px] font-extrabold text-[var(--ink-soft)] mt-0.5">
                跨库整理与生成
              </span>
            </div>
          </div>

          {/* Never-disabled Command Input */}
          <div className="relative flex-1 min-w-[200px]">
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={() => setIsComposing(false)}
              placeholder={
                isRunning
                  ? 'AI 正在执行中… 直接输入并按 Enter 可中途补充或调整方向（Esc 停止）'
                  : '告诉 AI 你想做什么：新建知识库、整理卡片、把便签做成小工具、安排今日计划…'
              }
              className="ink-input w-full resize-none px-3 py-1.5 pr-14 text-sm leading-snug max-h-24 ink-scroll"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none hidden sm:inline-flex items-center rounded border border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10px] font-black text-[var(--ink-soft)] absolute right-2 top-1/2 -translate-y-1/2"
            >
              Ctrl+K
            </span>
          </div>

          {/* Controls: Effort Pill + Desktop Attach + Execute / Stop / Steer */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={cycleEffort}
              title={`当前模型：${primaryModelName || '未配置'} · 点击切换思考强度（轻 / 中 / 深）`}
              className={`ink-btn px-2 py-1.5 text-[11px] ${EFFORT_FILL[reasoningEffort]}`}
            >
              <Gauge className="w-3.5 h-3.5" />
              <span>{EFFORT_LABEL[reasoningEffort]}</span>
            </button>

            {desktopMode && (
              <>
                <button
                  type="button"
                  onClick={() => void handlePickFiles()}
                  title="零拷贝挂载本地文件交给 AI 读取"
                  className="ink-btn bg-[var(--bg-surface)] p-1.5"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handlePickFolder()}
                  title="零拷贝挂载本地大书文件夹交给 AI"
                  className="ink-btn bg-[var(--bg-surface)] p-1.5"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              </>
            )}

            {isRunning && (
              <button
                type="button"
                onClick={() => abortOSCommand('stop')}
                className="ink-btn fill-coral px-2.5 py-1.5 text-xs"
                title="立即停止当前执行 (Esc)"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>停止 (Esc)</span>
              </button>
            )}

            {(!isRunning || hasDraft) && (
              <button
                type="button"
                disabled={!hasDraft}
                onClick={() => void handleExecute()}
                className={`ink-btn px-3 py-1.5 text-xs ${
                  isRunning ? 'fill-coral' : 'fill-sky'
                }`}
              >
                {isRunning ? (
                  <>
                    <CornerDownLeft className="w-3.5 h-3.5" />
                    <span>插话改向</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>指挥 AI</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Starter Intent Chips + Attached Local Path Chips */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {STARTER_INTENTS.map((intent) => (
              <button
                key={intent.label}
                type="button"
                onClick={() => {
                  setInput(intent.prompt);
                  textareaRef.current?.focus();
                }}
                className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-extrabold hover:bg-[var(--fill-sky)] transition-colors"
              >
                {intent.label}
              </button>
            ))}
          </div>

          {localPaths.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {localPaths.map((p) => (
                <span
                  key={p}
                  title={p}
                  className="inline-flex items-center gap-1 rounded-md border-[1.5px] border-[var(--ink)] fill-mint px-1.5 py-0.5 text-[10.5px] font-black"
                >
                  <HardDrive className="w-3 h-3" />
                  <span className="max-w-[140px] truncate">{getPathLeaf(p)}</span>
                  <button
                    type="button"
                    onClick={() => setLocalPaths((prev) => prev.filter((x) => x !== p))}
                    aria-label={`移除 ${p}`}
                    className="hover:text-[var(--em-red)]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live Expandable Harness Execution Panel */}
      <AnimatePresence>
        {osCommandState.open && (
          <motion.div
            key="os-harness-panel"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="ink-box bg-[var(--bg-surface)] p-3 space-y-2 max-h-[260px] flex flex-col"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="text-xs font-black truncate">
                  {isRunning ? '正在执行：' : '执行结果：'}
                  <span className="font-bold text-[var(--ink-soft)] ml-1">
                    {osCommandState.prompt}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setXrayOpen(true)}
                  className="ink-btn fill-sky px-2 py-0.5 text-[11px]"
                >
                  <Activity className="w-3 h-3" />
                  <span>X-Ray 轨迹</span>
                </button>
                {!isRunning && (
                  <button
                    type="button"
                    onClick={clearOSCommand}
                    aria-label="收起执行面板"
                    className="ink-btn p-1"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Live Tool Activity Pills */}
            {osCommandState.toolActivities.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {osCommandState.toolActivities.map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => setXrayOpen(true)}
                    title="点击打开 X-Ray 查看工具参数与返回明细"
                    className={`inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black transition-transform hover:-translate-y-0.5 ${
                      act.status === 'running'
                        ? 'fill-cream'
                        : act.status === 'ok'
                          ? 'fill-mint'
                          : 'fill-coral'
                    }`}
                  >
                    {act.status === 'running' ? (
                      <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                    ) : act.status === 'ok' ? (
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                    ) : (
                      <AlertCircle className="w-3 h-3 shrink-0" />
                    )}
                    <span className="max-w-[260px] truncate">{act.summary}</span>
                  </button>
                ))}
              </div>
            )}

            {/* 1-Click Jump Buttons for Newly Created Plugins / Cards / Bound Stickies */}
            {osCommandState.createdTargets.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {osCommandState.createdTargets.map((target, idx) => (
                  <button
                    key={`${target.kind}-${target.pluginId ?? ''}-${target.cardId ?? ''}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (target.pluginId) {
                        void openPlugin(target.pluginId, target.cardId);
                      }
                    }}
                    className="ink-btn fill-cream px-2.5 py-1 text-xs"
                  >
                    <span>立即进入：{target.label}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            )}

            {/* Error or Streamed AI Reply */}
            {osCommandState.error ? (
              <div className="rounded-lg border-[1.5px] border-[var(--ink)] fill-coral px-2.5 py-1.5 text-xs font-black">
                {osCommandState.error}
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto ink-scroll rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-paper)] px-3.5 py-2.5 shadow-[2px_2px_0_var(--shadow-ink)]">
                {osCommandState.reply ? (
                  <SketchMarkdown content={osCommandState.reply} compact />
                ) : (
                  <span className="text-xs font-bold text-[var(--ink-muted)]">
                    正在处理请求并调用工具…
                  </span>
                )}
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

export default OSHarnessBar;
