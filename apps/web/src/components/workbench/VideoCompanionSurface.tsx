import { useEffect, useMemo, useRef, useState } from 'react';
import type { KnowledgeCard, VideoHighlightNote } from '@learning-os/shared';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileVideo,
  MessageSquare,
  Play,
  Sparkles,
  StickyNote,
  Upload,
  Zap,
} from 'lucide-react';
import { useOSStore } from '../../store/useOSStore';

interface VideoCompanionSurfaceProps {
  card: KnowledgeCard;
  onOpenAgentMobile?: () => void;
}

const SAMPLE_SRT_TEMPLATE = `00:00:12,000 --> 00:00:45,000
本节课首先讲清楚为什么长上下文并不是越大越好，KV Cache 显存和注意力稀释才是核心瓶颈。

00:01:30,000 --> 00:02:18,000
重点看白板上的三段式 Context Budget：固定前缀保持 Prompt Cache 命中，中间放当前精读卡片，底部做自动压缩摘要。

00:03:05,000 --> 00:03:55,000
最后一步是 Permission Gate：当 Agent 要改写用户知识库或触发外部动作前，必须有可审计的权限闸门与快照回滚。`;

function formatSeconds(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildDemoTimelineFrame(
  cardTitle: string,
  timeLabel: string,
  note: VideoHighlightNote | null
): string | undefined {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    ctx.fillStyle = '#FAF6EC';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#1E1D1B';
    ctx.lineWidth = 6;
    ctx.strokeRect(12, 12, canvas.width - 24, canvas.height - 24);

    ctx.fillStyle = '#E8DDFD';
    ctx.fillRect(28, 28, 130, 34);
    ctx.strokeStyle = '#1E1D1B';
    ctx.lineWidth = 3;
    ctx.strokeRect(28, 28, 130, 34);

    ctx.fillStyle = '#1E1D1B';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText(`@ ${timeLabel}`, 44, 52);

    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(cardTitle.slice(0, 26), 28, 108);

    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#1D4ED8';
    const heading = note ? note.title : '示例课程时间轴画面';
    ctx.fillText(heading.slice(0, 30), 28, 152);

    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#1E1D1B';
    const body = note
      ? note.summary
      : '请载入本地视频文件以截取真实视频帧，当前为时间轴讲义预览帧。';
    const maxPerLine = 32;
    for (let i = 0; i < 4; i++) {
      const chunk = body.slice(i * maxPerLine, (i + 1) * maxPerLine);
      if (!chunk) break;
      ctx.fillText(chunk, 28, 196 + i * 28);
    }

    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

export function VideoCompanionSurface({
  card,
  onOpenAgentMobile,
}: VideoCompanionSurfaceProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [durationSec, setDurationSec] = useState<number>(card.videoMeta?.durationSec ?? 600);
  const [frameQuestion, setFrameQuestion] = useState('');
  const [lastCapture, setLastCapture] = useState<{
    dataUrl?: string;
    timeLabel: string;
    isDemo: boolean;
  } | null>(null);
  const [captureFeedback, setCaptureFeedback] = useState<string | null>(null);

  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcriptText, setTranscriptText] = useState('');
  const [chunking, setChunking] = useState(false);
  const [notesMarkdownOpen, setNotesMarkdownOpen] = useState(false);
  const [pinnedNoteId, setPinnedNoteId] = useState<string | null>(null);

  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const chunkVideoIntoNotes = useOSStore((s) => s.chunkVideoIntoNotes);
  const addSticky = useOSStore((s) => s.addSticky);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const settings = useOSStore((s) => s.settings);

  const primaryNativeVision = Boolean(settings?.primarySupportsVision);
  const dedicatedVisionEnabled = Boolean(
    settings?.vision?.enabled && settings?.vision?.hasApiKey
  );

  const notes = useMemo(() => {
    const list = card.videoMeta?.notes ?? [];
    return [...list].sort((a, b) => a.timestampSec - b.timestampSec);
  }, [card.videoMeta?.notes]);

  const effectiveVideoSrc = localVideoUrl || card.videoMeta?.sourceUrl || null;

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setDurationSec(card.videoMeta?.durationSec ?? 600);
  }, [card.id, card.videoMeta?.durationSec]);

  const activeNote = useMemo(() => {
    if (notes.length === 0) return null;
    let matched: VideoHighlightNote = notes[0];
    for (const note of notes) {
      if (note.timestampSec <= currentTimeSec + 1) {
        matched = note;
      }
    }
    return matched;
  }, [notes, currentTimeSec]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    blobUrlRef.current = nextUrl;
    setLocalVideoUrl(nextUrl);
    setLocalFileName(file.name);
    setCaptureFeedback(`已加载本地视频「${file.name}」（零上传直读）`);
    e.target.value = '';
  };

  const handleSeekToNote = (note: VideoHighlightNote) => {
    setCurrentTimeSec(note.timestampSec);
    if (videoRef.current && effectiveVideoSrc) {
      try {
        videoRef.current.currentTime = note.timestampSec;
        void videoRef.current.play().catch(() => {
          // Autoplay may be blocked; seeking still succeeded
        });
      } catch {
        // Video metadata might not be ready yet
      }
    }
  };

  const handleCaptureFrame = () => {
    const videoEl = videoRef.current;
    const timeSec =
      videoEl && effectiveVideoSrc && Number.isFinite(videoEl.currentTime)
        ? Math.floor(videoEl.currentTime)
        : Math.floor(currentTimeSec);
    const timeLabel = formatSeconds(timeSec);

    let frameDataUrl: string | undefined;
    let isDemo = false;

    if (videoEl && effectiveVideoSrc && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      try {
        const maxSide = 960;
        const scale = Math.min(1, maxSide / Math.max(videoEl.videoWidth, videoEl.videoHeight));
        const targetW = Math.max(1, Math.round(videoEl.videoWidth * scale));
        const targetH = Math.max(1, Math.round(videoEl.videoHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(videoEl, 0, 0, targetW, targetH);
          frameDataUrl = canvas.toDataURL('image/jpeg', 0.72);
        }
      } catch {
        // Cross-origin tainted video fallback
        frameDataUrl = undefined;
      }
    } else {
      isDemo = true;
      frameDataUrl = buildDemoTimelineFrame(card.title, timeLabel, activeNote);
    }

    const customQ = frameQuestion.trim();
    const prompt =
      customQ ||
      `请解析视频 ${timeLabel} 这一帧里的板书、图表或核心概念${
        activeNote ? `（当前时间点对应重点：${activeNote.title}）` : ''
      }，用直白简洁的方式告诉我重点是什么、容易踩什么坑。`;

    setLastCapture({ dataUrl: frameDataUrl, timeLabel, isDemo });
    setCaptureFeedback(
      isDemo
        ? `已发送时间轴预览帧 @ ${timeLabel}（载入本地视频可截真实画面）`
        : frameDataUrl
          ? `已截取真实视频帧 @ ${timeLabel} 并交由 Agent 解析`
          : `已附带时间戳 @ ${timeLabel} 提问 Agent`
    );
    setFrameQuestion('');

    void sendAgentMessage({
      message: prompt,
      mode: 'explain',
      frameDataUrl,
      videoTimestampSec: timeSec,
    });

    onOpenAgentMobile?.();
  };

  const handleChunkTranscript = async () => {
    const trimmed = transcriptText.trim();
    if (!trimmed || chunking) return;
    setChunking(true);
    try {
      await chunkVideoIntoNotes(card.pluginId, card.id, trimmed);
      setTranscriptText('');
      setTranscriptOpen(false);
      setCaptureFeedback('已由 DeepSeek 分块生成可跳转重点笔记！');
    } finally {
      setChunking(false);
    }
  };

  const handleAskNote = (note: VideoHighlightNote) => {
    handleSeekToNote(note);
    void sendAgentMessage({
      message: `请展开精讲视频 ${note.timeLabel}《${note.title}》这一段：${note.summary}`,
      mode: 'explain',
      videoTimestampSec: note.timestampSec,
    });
    onOpenAgentMobile?.();
  };

  const handlePinNote = (note: VideoHighlightNote) => {
    void addSticky(
      `${note.timeLabel} ${note.title}`,
      note.summary,
      card.accent,
      card.pluginId,
      card.id
    );
    setPinnedNoteId(note.id);
    window.setTimeout(() => {
      setPinnedNoteId((curr) => (curr === note.id ? null : curr));
    }, 1500);
  };

  const timelineTotal = Math.max(
    durationSec,
    notes.length > 0 ? notes[notes.length - 1].timestampSec + 60 : 300
  );

  return (
    <div className="@container flex flex-col gap-2.5 flex-1 min-h-0">
      {/* Top Action Bar: Local File Picker + Transcript Chunker */}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="ink-btn fill-cream px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5"
        >
          <Upload className="w-3.5 h-3.5" />
          {localFileName ? '更换本地视频' : '选择本地视频 (免上传)'}
        </button>

        <button
          type="button"
          onClick={() => setTranscriptOpen((v) => !v)}
          className={`ink-btn px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 ${
            transcriptOpen ? 'fill-lilac' : 'fill-paper'
          }`}
        >
          <Zap className="w-3.5 h-3.5" />
          粘贴字幕/逐字稿 → DeepSeek 分块生成重点
        </button>

        {localFileName && (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-current/40 text-[11px] font-bold fill-paper max-w-[200px] truncate">
            <FileVideo className="w-3 h-3 shrink-0" />
            <span className="truncate">{localFileName}</span>
          </span>
        )}
      </div>

      {/* Collapsible Transcript Chunking Drawer */}
      {transcriptOpen && (
        <div className="rounded-xl border-2 border-current fill-lilac p-2.5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black">
              粘贴 `.srt` 字幕或课程逐字稿，自动切分为可跳转时间戳重点卡：
            </span>
            <button
              type="button"
              onClick={() => setTranscriptText(SAMPLE_SRT_TEMPLATE)}
              className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-extrabold shrink-0"
            >
              填入示例字幕
            </button>
          </div>
          <textarea
            value={transcriptText}
            onChange={(e) => setTranscriptText(e.target.value)}
            rows={4}
            placeholder="支持 SRT 时间轴或纯文本逐字稿，例如：\n00:01:20 重点讲解 Attention 缩放因子..."
            className="w-full rounded-lg border-2 border-current fill-paper p-2 text-xs font-medium resize-y focus:outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setTranscriptOpen(false)}
              className="ink-btn fill-paper px-2.5 py-1 text-xs font-bold"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleChunkTranscript}
              disabled={chunking || !transcriptText.trim()}
              className="ink-btn fill-mint px-3 py-1 text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {chunking ? 'DeepSeek 分块提取中…' : '立即生成重点时间轴'}
            </button>
          </div>
        </div>
      )}

      {/* Main Split: Left Watch Video + Right Timestamped Focus Notes */}
      <div className="grid grid-cols-1 @[560px]:grid-cols-[minmax(0,1.18fr)_minmax(0,0.88fr)] gap-2.5 flex-1 min-h-0">
        {/* Left: Video Player + On-Demand Single Frame Capture */}
        <div className="flex flex-col gap-2 min-w-0">
          {effectiveVideoSrc ? (
            <div className="rounded-xl border-2 border-current overflow-hidden bg-black">
              <video
                ref={videoRef}
                src={effectiveVideoSrc}
                controls
                playsInline
                crossOrigin="anonymous"
                onTimeUpdate={(e) => setCurrentTimeSec(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => {
                  if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                    setDurationSec(e.currentTarget.duration);
                  }
                }}
                className="w-full aspect-video max-h-[300px] bg-black block"
              />
            </div>
          ) : (
            /* Sample Demo Timeline Stage when no local file is loaded yet */
            <div className="rounded-xl border-2 border-current fill-paper p-3 flex flex-col justify-between gap-2.5 min-h-[195px]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current fill-lilac text-[11px] font-black">
                  <Play className="w-3 h-3" />
                  示例时间轴演示模式
                </span>
                <span className="font-mono text-xs font-black px-2 py-0.5 rounded-md border border-current/40 fill-cream">
                  {formatSeconds(currentTimeSec)} / {formatSeconds(timelineTotal)}
                </span>
              </div>

              <div className="rounded-lg border-2 border-dashed border-current/50 fill-cream p-3 flex flex-col gap-1">
                <div className="text-[11px] font-extrabold opacity-70">
                  {activeNote ? `当前定位节点 · ${activeNote.timeLabel}` : '尚未加载本地视频'}
                </div>
                <div className="text-sm font-black leading-snug">
                  {activeNote ? activeNote.title : '点击上方「选择本地视频」即刻零上传伴看'}
                </div>
                <p className="text-xs font-medium opacity-85 leading-relaxed line-clamp-3">
                  {activeNote
                    ? activeNote.summary
                    : '无需等待服务器上传大视频，直接读取本地 MP4/WebM，看到难点一键截单帧问 Agent！'}
                </p>
              </div>

              {/* Interactive Demo Scrubber */}
              <div className="flex flex-col gap-1">
                <input
                  type="range"
                  min={0}
                  max={timelineTotal}
                  value={Math.min(currentTimeSec, timelineTotal)}
                  onChange={(e) => setCurrentTimeSec(Number(e.target.value))}
                  aria-label="演示时间轴进度"
                  className="w-full accent-current cursor-pointer"
                />
                <div className="flex items-center justify-between text-[10px] font-bold opacity-70">
                  <span>拖动进度条或点击右侧时间戳卡片跳转</span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="underline font-black opacity-100"
                  >
                    载入真实视频
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* On-Demand Single Frame Capture Control Strip */}
          <div className="rounded-xl border-2 border-current fill-sky p-2 flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="text-[11px] font-black inline-flex items-center gap-1">
                <Camera className="w-3 h-3 shrink-0" />
                单帧画面解析
              </span>
              {primaryNativeVision ? (
                <span
                  title="当前主模型原生支持图像输入，截帧无需另配视觉槽位"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current fill-mint text-[10px] font-black"
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  主模型原生支持看图
                </span>
              ) : dedicatedVisionEnabled ? (
                <span
                  title="已启用独立视觉模型槽位解析截帧"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current fill-cream text-[10px] font-black"
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  视觉槽位已就绪
                </span>
              ) : (
                <span
                  title="可在右上角「API 设置」开启主模型原生看图或配置独立视觉槽位"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-current/55 fill-paper text-[10px] font-bold opacity-85"
                >
                  时间戳上下文提问
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={frameQuestion}
                onChange={(e) => setFrameQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCaptureFrame();
                  }
                }}
                placeholder="可选追问：这一帧的公式/架构图是什么意思？"
                className="flex-1 min-w-0 rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCaptureFrame}
                disabled={streamingCardId === card.id}
                className="ink-btn fill-coral px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5" />
                截当前帧问 Agent
              </button>
            </div>

            {(captureFeedback || lastCapture) && (
              <div className="flex items-center gap-2 pt-0.5">
                {lastCapture?.dataUrl && (
                  <img
                    src={lastCapture.dataUrl}
                    alt={`视频截帧 ${lastCapture.timeLabel}`}
                    className="w-14 h-9 object-cover rounded border-[1.5px] border-current shrink-0"
                  />
                )}
                <span className="text-[11px] font-bold leading-snug opacity-90">
                  {captureFeedback}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Right: Timestamped Highlight Focus Notes */}
        <div className="flex flex-col rounded-xl border-2 border-current fill-paper overflow-hidden min-h-[210px]">
          <div className="px-2.5 py-1.5 border-b-2 border-current fill-lilac flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              时间戳重点笔记
            </span>
            <span className="text-[11px] font-black px-1.5 py-0.5 rounded-md border border-current/50 fill-paper">
              {notes.length} 节
            </span>
          </div>

          <div className="flex-1 overflow-y-auto ink-scroll p-2 flex flex-col gap-1.5 max-h-[340px]">
            {notes.length === 0 ? (
              <div className="text-center py-6 px-3 text-xs font-bold opacity-75">
                暂无时间轴重点。点击上方「粘贴字幕/逐字稿」让 DeepSeek 一键切分整节课重点！
              </div>
            ) : (
              notes.map((note) => {
                const isActive = activeNote?.id === note.id;
                return (
                  <div
                    key={note.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSeekToNote(note)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSeekToNote(note);
                      }
                    }}
                    className={`rounded-xl border-2 border-current p-2 transition-all cursor-pointer text-left ${
                      isActive
                        ? 'fill-cream shadow-[2px_2px_0_var(--shadow-ink)]'
                        : 'fill-paper hover:bg-[var(--bg-muted)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-black px-1.5 py-0.5 rounded border-[1.5px] border-current fill-sky">
                        <Play className="w-2.5 h-2.5 fill-current" />
                        {note.timeLabel || formatSeconds(note.timestampSec)}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAskNote(note);
                          }}
                          className="px-1.5 py-0.5 rounded border border-current/60 fill-paper hover:bg-[var(--fill-mint)] text-[10px] font-black inline-flex items-center gap-0.5"
                          title="让 Agent 精讲这一段"
                        >
                          <MessageSquare className="w-2.5 h-2.5" />
                          问
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePinNote(note);
                          }}
                          className="px-1.5 py-0.5 rounded border border-current/60 fill-paper hover:bg-[var(--fill-cream)] text-[10px] font-black inline-flex items-center gap-0.5"
                          title="贴到桌面便签"
                        >
                          <StickyNote className="w-2.5 h-2.5" />
                          {pinnedNoteId === note.id ? '已贴' : '便签'}
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-black leading-snug mb-0.5">{note.title}</div>
                    <p className="text-[11px] font-medium leading-relaxed opacity-85">
                      {note.summary}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Full Course Markdown Notes (if card.content has extra notes) */}
      {card.content.trim().length > 0 && (
        <div className="rounded-xl border-2 border-current/70 fill-paper overflow-hidden">
          <button
            type="button"
            onClick={() => setNotesMarkdownOpen((v) => !v)}
            className="w-full px-2.5 py-1.5 flex items-center justify-between text-xs font-black hover:bg-[var(--bg-muted)]"
          >
            <span>课程配套文字讲义</span>
            {notesMarkdownOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
          {notesMarkdownOpen && (
            <div className="px-3 pb-3 pt-1 border-t border-current/30 text-xs leading-relaxed space-y-2">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{card.content}</ReactMarkdown>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default VideoCompanionSurface;
