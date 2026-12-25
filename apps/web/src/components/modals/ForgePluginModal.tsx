import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  FilePlus2,
  FolderPlus,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { ForgePluginRequest, PluginIconKind } from '@learning-os/shared';
import {
  isDesktopApp,
  pickDesktopFiles,
  pickDesktopFolder,
} from '../../lib/desktop';
import { useOSStore } from '../../store/useOSStore';
import { PluginIcon } from '../icons/PluginIcons';

const ICON_CHOICES: Array<{ kind: PluginIconKind; label: string }> = [
  { kind: 'spark', label: '灵感' },
  { kind: 'harness', label: '工程' },
  { kind: 'finance', label: '金融' },
  { kind: 'video', label: '网课' },
  { kind: 'english', label: '语言' },
  { kind: 'algo', label: '算法' },
  { kind: 'book', label: '通识' },
];

const QUICK_TOPICS: Array<{ topic: string; goal: string; icon: PluginIconKind }> = [
  {
    topic: '宏观金融与利率周期',
    goal: '看懂美债收益率、通胀传导与资产定价直觉',
    icon: 'finance',
  },
  {
    topic: 'Rust 所有权与异步运行时',
    goal: '用交互图示掌握借用检查器与 Tokio 任务调度',
    icon: 'algo',
  },
  {
    topic: '现代芯片微架构与缓存一致性',
    goal: '理解流水线、分支预测、L1/L2 Cache 与 GPU TensorCore',
    icon: 'harness',
  },
  {
    topic: '雅思口语高分地道表达',
    goal: '每天 15 分钟积累场景逻辑链与地道连接词',
    icon: 'english',
  },
];

const ACCEPT_EXTENSIONS =
  '.pdf,.epub,.docx,.xlsx,.xls,.csv,.html,.htm,.md,.txt,.srt,.vtt,.json';

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.html',
  '.htm',
  '.csv',
  '.srt',
  '.vtt',
  '.json',
]);

const MAX_INLINE_UPLOAD_BYTES = 15 * 1024 * 1024; // 15MB safety cap for JSON upload

interface AttachedUpload {
  id: string;
  name: string;
  size: number;
  contentText?: string;
  contentBase64?: string;
}

function getPathLeaf(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`读取文件「${file.name}」失败`));
    reader.readAsDataURL(file);
  });
}

type WebUrlKind = 'auto' | 'webpage' | 'llms-txt' | 'github';

interface AttachedWebUrl {
  url: string;
  kind: WebUrlKind;
}

function getWebUrlBadge(entry: AttachedWebUrl): string {
  if (entry.kind === 'github' || /github\.com\//i.test(entry.url)) return 'GitHub';
  if (entry.kind === 'llms-txt' || /llms(?:-full)?\.txt/i.test(entry.url)) return 'llms.txt';
  return '在线网页';
}

function getUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.hostname}${tail && tail !== '/' ? tail : ''}`;
  } catch {
    return url;
  }
}

export function ForgePluginModal() {
  const forgeOpen = useOSStore((s) => s.forgeOpen);
  const setForgeOpen = useOSStore((s) => s.setForgeOpen);
  const forgeNewPlugin = useOSStore((s) => s.forgeNewPlugin);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const desktopMode = isDesktopApp();

  const [localPaths, setLocalPaths] = useState<string[]>([]);
  const [uploadedFiles, setUploadedFiles] = useState<AttachedUpload[]>([]);
  const [webUrls, setWebUrls] = useState<AttachedWebUrl[]>([]);
  const [urlDraft, setUrlDraft] = useState('');
  const [urlKindDraft, setUrlKindDraft] = useState<WebUrlKind>('auto');
  const [manualPath, setManualPath] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  const [topic, setTopic] = useState('');
  const [goal, setGoal] = useState('');
  const [dailyMinutes, setDailyMinutes] = useState(15);
  const [icon, setIcon] = useState<PluginIconKind>('spark');

  const [submittingMode, setSubmittingMode] = useState<'ai-extract' | 'blank' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const totalRefs = localPaths.length + uploadedFiles.length + webUrls.length;
  const hasPendingDraftRef =
    urlDraft.trim().length > 0 || (!desktopMode && manualPath.trim().length > 0);
  const submitting = submittingMode !== null;
  const canSubmit =
    !submitting && (topic.trim().length > 0 || totalRefs > 0 || hasPendingDraftRef);

  useEffect(() => {
    if (!forgeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        setLocalError(null);
        setForgeOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [forgeOpen, submitting, setForgeOpen]);

  const resetForm = () => {
    setLocalPaths([]);
    setUploadedFiles([]);
    setWebUrls([]);
    setUrlDraft('');
    setUrlKindDraft('auto');
    setManualPath('');
    setTopic('');
    setGoal('');
    setLocalError(null);
  };

  const handleClose = () => {
    if (submitting) return;
    setLocalError(null);
    setForgeOpen(false);
  };

  const appendLocalPaths = (paths: string[]) => {
    if (paths.length === 0) return;
    setLocalError(null);
    setLocalPaths((prev) => {
      const existing = new Set(prev.map((p) => p.toLowerCase()));
      const additions = paths.filter((p) => p.trim() && !existing.has(p.trim().toLowerCase()));
      return [...prev, ...additions.map((p) => p.trim())];
    });
  };

  const handlePickDesktopFiles = async () => {
    const picked = await pickDesktopFiles();
    appendLocalPaths(picked);
  };

  const handlePickDesktopFolder = async () => {
    const picked = await pickDesktopFolder();
    if (picked) appendLocalPaths([picked]);
  };

  const handleAddManualPath = () => {
    const cleaned = manualPath.trim().replace(/^["']|["']$/g, '');
    if (!cleaned) return;
    appendLocalPaths([cleaned]);
    setManualPath('');
  };

  const handleAddWebUrl = () => {
    const raw = urlDraft.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const parsed = new URL(normalized);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setLocalError('仅支持 http:// 或 https:// 在线网址');
        return;
      }
    } catch {
      setLocalError('请输入合法的在线网址（例如 https://github.com/owner/repo）');
      return;
    }

    setLocalError(null);
    setWebUrls((prev) => {
      if (prev.some((entry) => entry.url.toLowerCase() === normalized.toLowerCase())) {
        return prev;
      }
      return [...prev, { url: normalized, kind: urlKindDraft }];
    });
    setUrlDraft('');
  };

  const ingestBrowserFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setLocalError(null);

    const nextItems: AttachedUpload[] = [];
    const oversized: string[] = [];

    for (const file of files) {
      if (file.size > MAX_INLINE_UPLOAD_BYTES) {
        oversized.push(`${file.name} (${formatBytes(file.size)})`);
        continue;
      }
      const ext = file.name.includes('.')
        ? `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`
        : '';
      try {
        if (TEXT_EXTENSIONS.has(ext)) {
          const contentText = await file.text();
          nextItems.push({
            id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
            name: file.name,
            size: file.size,
            contentText,
          });
        } else {
          const contentBase64 = await readFileAsBase64(file);
          nextItems.push({
            id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
            name: file.name,
            size: file.size,
            contentBase64,
          });
        }
      } catch (err) {
        setLocalError(err instanceof Error ? err.message : `读取 ${file.name} 失败`);
      }
    }

    if (oversized.length > 0) {
      setLocalError(
        `以下大文件超过 15MB 浏览器直传上限，请使用「本地直连（零拷贝）」挂载路径：${oversized.join('、')}`,
      );
    }

    if (nextItems.length > 0) {
      setUploadedFiles((prev) => {
        const existingNames = new Set(prev.map((f) => f.name));
        return [
          ...prev,
          ...nextItems.filter((item) => !existingNames.has(item.name)),
        ];
      });
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void ingestBrowserFiles(e.dataTransfer.files);
    }
  };

  const submitWithMode = async (mode: 'ai-extract' | 'blank') => {
    // Auto-include any pending manual path or URL still sitting in the input box
    let effectiveLocalPaths = [...localPaths];
    if (!desktopMode && manualPath.trim()) {
      const cleaned = manualPath.trim().replace(/^["']|["']$/g, '');
      if (
        cleaned &&
        !effectiveLocalPaths.some((p) => p.toLowerCase() === cleaned.toLowerCase())
      ) {
        effectiveLocalPaths.push(cleaned);
      }
    }

    let effectiveWebUrls = [...webUrls];
    if (urlDraft.trim()) {
      const raw = urlDraft.trim();
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        const parsed = new URL(normalized);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setLocalError('仅支持 http:// 或 https:// 在线网址');
          return;
        }
        if (
          !effectiveWebUrls.some(
            (entry) => entry.url.toLowerCase() === normalized.toLowerCase(),
          )
        ) {
          effectiveWebUrls.push({ url: normalized, kind: urlKindDraft });
        }
      } catch {
        setLocalError('请输入合法的在线网址（例如 https://github.com/owner/repo）');
        return;
      }
    }

    const effectiveTotalRefs =
      effectiveLocalPaths.length + uploadedFiles.length + effectiveWebUrls.length;
    if (submitting || (topic.trim().length === 0 && effectiveTotalRefs === 0)) {
      setLocalError('请先导入至少一份参考资料，或填写一个你想学的主题名称');
      return;
    }

    setSubmittingMode(mode);
    setLocalError(null);

    const payload: ForgePluginRequest = {
      topic: topic.trim(),
      goal: goal.trim() || undefined,
      dailyMinutes,
      icon,
      mode,
      localPaths: effectiveLocalPaths.length > 0 ? effectiveLocalPaths : undefined,
      uploadedFiles:
        uploadedFiles.length > 0
          ? uploadedFiles.map((f) => ({
              name: f.name,
              contentText: f.contentText,
              contentBase64: f.contentBase64,
            }))
          : undefined,
      webUrls: effectiveWebUrls.length > 0 ? effectiveWebUrls : undefined,
    };

    try {
      await forgeNewPlugin(payload);
      resetForm();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '新建知识插件失败，请重试');
    } finally {
      setSubmittingMode(null);
    }
  };

  return (
    <AnimatePresence>
      {forgeOpen && (
        <motion.div
          key="forge-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={handleClose}
          className="fixed inset-0 z-50 flex items-center justify-center p-3"
          style={{ backgroundColor: 'var(--backdrop)' }}
        >
          <motion.div
            key="forge-card"
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ type: 'spring', stiffness: 420, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
            className="ink-box w-full max-w-2xl p-4 sm:p-5 max-h-[92dvh] overflow-y-auto ink-scroll"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <PluginIcon kind={icon} className="w-11 h-11 shrink-0" />
                <div>
                  <h2 className="text-lg font-black tracking-tight">
                    新建知识插件 · 导入参考资料
                  </h2>
                  <p className="text-xs font-bold text-[var(--ink-soft)]">
                    导入电子书、PDF、网页或笔记，AI 自动整理成{' '}
                    <span className="hl-yellow">学习卡片与今日计划</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                disabled={submitting}
                aria-label="关闭窗口"
                className="ink-btn p-1.5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitWithMode('ai-extract');
              }}
              className="mt-3.5 space-y-3.5"
            >
              {/* STEP 1: Reference Material Importer */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-xl border-2 border-[var(--ink)] p-3 space-y-2.5 transition-colors ${
                  isDragging ? 'fill-cream' : 'fill-sky'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black">
                      1. 导入参考资料（PDF / EPUB / Word / Excel / HTML / 网址 / GitHub）
                    </h3>
                    <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                      支持本地文件与目录零拷贝直连、拖入文档，或导入网页 / llms.txt / GitHub 仓库为离线资料
                    </p>
                  </div>
                  {totalRefs > 0 && (
                    <span className="rounded-lg border-[1.5px] border-[var(--ink)] fill-mint px-2 py-0.5 text-[11px] font-black">
                      已挂载 {totalRefs} 项资料
                    </span>
                  )}
                </div>

                {/* Native Desktop Pickers OR Upload Action Row */}
                <div className="flex flex-wrap items-center gap-2">
                  {desktopMode && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handlePickDesktopFiles()}
                        disabled={submitting}
                        className="ink-btn fill-cream px-2.5 py-1.5 text-xs"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        <span>选择本地文件（零拷贝）</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePickDesktopFolder()}
                        disabled={submitting}
                        className="ink-btn fill-mint px-2.5 py-1.5 text-xs"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>选择本地大书文件夹（如 D:\Books）</span>
                      </button>
                    </>
                  )}

                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={ACCEPT_EXTENSIONS}
                    onChange={(e) => {
                      if (e.target.files) {
                        void ingestBrowserFiles(e.target.files);
                      }
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={submitting}
                    className="ink-btn bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{desktopMode ? '或上传小文件副本' : '选择 / 拖入参考文件'}</span>
                  </button>
                </div>

                {/* Manual Local Path Fallback (always helpful in browser mode) */}
                {!desktopMode && (
                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={manualPath}
                        onChange={(e) => setManualPath(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddManualPath();
                          }
                        }}
                        placeholder="或粘贴本机大书/目录路径零拷贝挂载（如 D:\Books 或 D:\book.pdf）"
                        className="ink-input w-full px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAddManualPath}
                      disabled={!manualPath.trim() || submitting}
                      className="ink-btn fill-mint px-2.5 py-1.5 text-xs shrink-0"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>零拷贝挂载</span>
                    </button>
                  </div>
                )}

                {/* Online URL / llms.txt / GitHub Importer */}
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                  <input
                    type="text"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddWebUrl();
                      }
                    }}
                    placeholder="粘贴在线网址 / docs/llms.txt / https://github.com/owner/repo"
                    className="ink-input flex-1 min-w-[200px] px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={urlKindDraft}
                    onChange={(e) => setUrlKindDraft(e.target.value as WebUrlKind)}
                    aria-label="网址类型"
                    className="ink-input px-2 py-1.5 text-xs font-extrabold shrink-0"
                  >
                    <option value="auto">自动识别</option>
                    <option value="webpage">网页文章</option>
                    <option value="llms-txt">llms.txt</option>
                    <option value="github">GitHub 仓库</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleAddWebUrl}
                    disabled={!urlDraft.trim() || submitting}
                    className="ink-btn fill-lilac px-2.5 py-1.5 text-xs shrink-0"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span>添加网址</span>
                  </button>
                </div>

                {/* Attached Chips List */}
                {totalRefs > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {localPaths.map((p) => (
                      <span
                        key={p}
                        title={p}
                        className="inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-extrabold max-w-full"
                      >
                        <HardDrive className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-[180px]">{getPathLeaf(p)}</span>
                        <span className="rounded border border-[var(--ink)] fill-mint px-1 py-0 text-[10px] font-black shrink-0">
                          本地直连·零拷贝
                        </span>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            setLocalPaths((prev) => prev.filter((item) => item !== p))
                          }
                          aria-label={`移除 ${p}`}
                          className="hover:text-[var(--em-red)] transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}

                    {uploadedFiles.map((file) => (
                      <span
                        key={file.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-extrabold max-w-full"
                      >
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-[170px]">{file.name}</span>
                        <span className="text-[10px] font-bold text-[var(--ink-muted)] shrink-0">
                          {formatBytes(file.size)}
                        </span>
                        <span className="rounded border border-[var(--ink)] fill-cream px-1 py-0 text-[10px] font-black shrink-0">
                          随插件上传
                        </span>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            setUploadedFiles((prev) =>
                              prev.filter((item) => item.id !== file.id),
                            )
                          }
                          aria-label={`移除 ${file.name}`}
                          className="hover:text-[var(--em-red)] transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                    {webUrls.map((entry) => (
                      <span
                        key={entry.url}
                        title={entry.url}
                        className="inline-flex items-center gap-1.5 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-extrabold max-w-full"
                      >
                        <Globe className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-[180px]">{getUrlLabel(entry.url)}</span>
                        <span className="rounded border border-[var(--ink)] fill-lilac px-1 py-0 text-[10px] font-black shrink-0">
                          {getWebUrlBadge(entry)}
                        </span>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            setWebUrls((prev) =>
                              prev.filter((item) => item.url !== entry.url),
                            )
                          }
                          aria-label={`移除 ${entry.url}`}
                          className="hover:text-[var(--em-red)] transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] font-bold text-[var(--ink-soft)] border border-dashed border-[var(--ink)]/50 rounded-lg px-2.5 py-1.5 bg-[var(--bg-surface)]/75">
                    可直接将文件拖入此区域；如果没有现成资料，也可以在下方填写主题直接生成。
                  </p>
                )}
              </div>

              {/* STEP 2: Topic, Goal & Style */}
              <div className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black">2. 学习主题与目标</h3>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_TOPICS.map((preset) => (
                      <button
                        key={preset.topic}
                        type="button"
                        onClick={() => {
                          setTopic(preset.topic);
                          setGoal(preset.goal);
                          setIcon(preset.icon);
                        }}
                        className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] font-extrabold hover:bg-[var(--fill-cream)] transition-colors"
                      >
                        {preset.topic}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-black mb-1">
                    插件 / 学科名称
                    {totalRefs > 0 ? (
                      <span className="ml-1.5 text-[11px] font-bold text-[var(--em-green)]">
                        （已导入资料，可留空由 AI 自动命名）
                      </span>
                    ) : (
                      <span className="em-red ml-0.5">*</span>
                    )}
                  </label>
                  <input
                    type="text"
                    required={totalRefs === 0}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder={
                      totalRefs > 0
                        ? '可留空，AI 会根据你导入的资料自动命名'
                        : '例如：宏观金融 / Rust / 雅思口语 / 芯片架构...'
                    }
                    className="ink-input w-full px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-black mb-1">
                    拆卡重点与学习目标（可选）
                  </label>
                  <input
                    type="text"
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="例如：优先提炼核心公式、易错对比与高频面试题，做成 5 分钟碎片卡片"
                    className="ink-input w-full px-3 py-2 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-black mb-1.5">每日碎片时长</label>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[10, 15, 30, 45].map((mins) => (
                        <button
                          key={mins}
                          type="button"
                          onClick={() => setDailyMinutes(mins)}
                          className={`rounded-lg border-2 border-[var(--ink)] py-1.5 text-xs font-black transition-colors ${
                            dailyMinutes === mins
                              ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                              : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)]'
                          }`}
                        >
                          {mins}m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-black mb-1.5">手绘图标贴纸</label>
                    <div className="flex flex-wrap gap-1.5">
                      {ICON_CHOICES.map((item) => (
                        <button
                          key={item.kind}
                          type="button"
                          onClick={() => setIcon(item.kind)}
                          title={item.label}
                          className={`rounded-xl border-2 p-0.5 transition-all ${
                            icon === item.kind
                              ? 'border-[var(--ink)] fill-cream -translate-y-0.5 shadow-[2px_2px_0_var(--shadow-ink)]'
                              : 'border-transparent hover:border-[var(--ink-muted)]'
                          }`}
                        >
                          <PluginIcon kind={item.kind} className="w-8 h-8" />
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {localError && (
                <div className="rounded-xl border-2 border-[var(--ink)] fill-coral px-3 py-2 text-xs font-black">
                  {localError}
                </div>
              )}

              {/* Clear Dual Submit Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={submitting}
                  className="ink-btn px-3 py-2 text-xs"
                >
                  取消
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!canSubmit}
                    onClick={() => void submitWithMode('blank')}
                    className="ink-btn bg-[var(--bg-surface)] px-3.5 py-2 text-xs"
                  >
                    {submittingMode === 'blank' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>正在创建空白插件...</span>
                      </>
                    ) : (
                      <span>先建空白插件（保留资料库）</span>
                    )}
                  </button>
                  <button
                    type="submit"
                    disabled={!canSubmit}
                    className="ink-btn fill-cream px-4 py-2 text-sm"
                  >
                    {submittingMode === 'ai-extract' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>正在读取资料并生成卡片...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>AI 提取资料并生成卡片</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default ForgePluginModal;
