import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DesktopCaptureSource,
  KnowledgeCard,
  VideoHighlightNote,
} from '@learning-os/shared';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Activity,
  Camera,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  FileVideo,
  Loader2,
  MessageSquare,
  Mic,
  Monitor,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  StickyNote,
  Upload,
  Zap,
} from 'lucide-react';
import { transcribeMedia } from '../../lib/api';
import {
  isDesktopApp,
  listDesktopCaptureSources,
  selectDesktopCaptureSource,
} from '../../lib/desktop';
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

const DIFF_WIDTH = 64;
const DIFF_HEIGHT = 36;
const DIFF_CHANGE_THRESHOLD = 0.085;
const DIFF_SETTLE_THRESHOLD = 0.03;
const AUTO_CAPTURE_COOLDOWN_MS = 12_000;
const AUDIO_SLICE_MS = 45_000;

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

function captureVideoElementJpeg(videoEl: HTMLVideoElement): string | undefined {
  if (videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
    return undefined;
  }
  try {
    const maxSide = 960;
    const scale = Math.min(1, maxSide / Math.max(videoEl.videoWidth, videoEl.videoHeight));
    const targetW = Math.max(1, Math.round(videoEl.videoWidth * scale));
    const targetH = Math.max(1, Math.round(videoEl.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(videoEl, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

function sampleGrayscaleLuma(
  videoEl: HTMLVideoElement,
  canvas: HTMLCanvasElement
): Uint8Array | null {
  if (videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
    return null;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.drawImage(videoEl, 0, 0, DIFF_WIDTH, DIFF_HEIGHT);
    const { data } = ctx.getImageData(0, 0, DIFF_WIDTH, DIFF_HEIGHT);
    const luma = new Uint8Array(DIFF_WIDTH * DIFF_HEIGHT);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      luma[i] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    }
    return luma;
  } catch {
    return null;
  }
}

function computeNormalizedFrameDelta(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / (len * 255);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('音频分片读取失败'));
    reader.readAsDataURL(blob);
  });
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
      : '请载入本地视频文件或捕获网课窗口以截取真实视频帧，当前为时间轴讲义预览帧。';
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
  const desktopMode = useMemo(() => isDesktopApp(), []);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  // Live capture stream + diff/audio refs
  const captureStreamRef = useRef<MediaStream | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baselineLumaRef = useRef<Uint8Array | null>(null);
  const pendingLumaRef = useRef<Uint8Array | null>(null);
  const lastAutoCaptureAtRef = useRef<number>(0);
  const captureElapsedRef = useRef<number>(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioLoopTimerRef = useRef<number | null>(null);

  const [sourceMode, setSourceMode] = useState<'local' | 'capture'>('local');
  const [localVideoUrl, setLocalVideoUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [currentTimeSec, setCurrentTimeSec] = useState<number>(0);
  const [durationSec, setDurationSec] = useState<number>(card.videoMeta?.durationSec ?? 600);

  // Window/Screen capture state
  const [capturePickerOpen, setCapturePickerOpen] = useState(false);
  const [captureSources, setCaptureSources] = useState<DesktopCaptureSource[]>([]);
  const [loadingSources, setLoadingSources] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureLabel, setCaptureLabel] = useState<string>('');
  const [captureElapsedSec, setCaptureElapsedSec] = useState<number>(0);
  const [hasCaptureAudio, setHasCaptureAudio] = useState(false);

  // Smart Pixel-Diff Auto-Capture + Optional Audio Transcription
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(false);
  const [autoCapturedCount, setAutoCapturedCount] = useState(0);
  const [autoTranscribeEnabled, setAutoTranscribeEnabled] = useState(false);
  const [transcribingSlice, setTranscribingSlice] = useState(false);
  const [liveTranscripts, setLiveTranscripts] = useState<
    Array<{ startSec: number; endSec: number; text: string }>
  >([]);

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
  const updateCard = useOSStore((s) => s.updateCard);
  const addSticky = useOSStore((s) => s.addSticky);
  const streamingCardId = useOSStore((s) => s.streamingCardId);
  const settings = useOSStore((s) => s.settings);

  const primaryNativeVision = Boolean(settings?.primarySupportsVision);
  const dedicatedVisionEnabled = Boolean(
    settings?.vision?.enabled && settings?.vision?.hasApiKey
  );
  const transcriptionConfigured = Boolean(settings?.transcription?.enabled);

  const notes = useMemo(() => {
    const list = card.videoMeta?.notes ?? [];
    return [...list].sort((a, b) => a.timestampSec - b.timestampSec);
  }, [card.videoMeta?.notes]);

  const effectiveVideoSrc = localVideoUrl || card.videoMeta?.sourceUrl || null;

  const stopAudioTranscriptionLoop = useCallback(() => {
    if (audioLoopTimerRef.current !== null) {
      window.clearTimeout(audioLoopTimerRef.current);
      audioLoopTimerRef.current = null;
    }
    if (recorderRef.current) {
      try {
        if (recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // Ignore recorder stop errors
      }
      recorderRef.current = null;
    }
  }, []);

  const stopWindowCapture = useCallback(() => {
    stopAudioTranscriptionLoop();
    setAutoCaptureEnabled(false);
    setAutoTranscribeEnabled(false);

    const stream = captureStreamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      captureStreamRef.current = null;
    }
    if (captureVideoRef.current) {
      captureVideoRef.current.srcObject = null;
    }
    baselineLumaRef.current = null;
    pendingLumaRef.current = null;
    setIsCapturing(false);
    setHasCaptureAudio(false);
    setCaptureLabel('');
  }, [stopAudioTranscriptionLoop]);

  useEffect(() => {
    return () => {
      stopWindowCapture();
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, [stopWindowCapture]);

  useEffect(() => {
    setDurationSec(card.videoMeta?.durationSec ?? 600);
  }, [card.id, card.videoMeta?.durationSec]);

  // Attach active capture stream to <video> whenever mounted in capture mode
  useEffect(() => {
    if (sourceMode === 'capture' && isCapturing && captureVideoRef.current && captureStreamRef.current) {
      captureVideoRef.current.srcObject = captureStreamRef.current;
      void captureVideoRef.current.play().catch(() => {});
    }
  }, [sourceMode, isCapturing]);

  // Capture elapsed timer (1s tick)
  useEffect(() => {
    if (!isCapturing) return;
    const id = window.setInterval(() => {
      setCaptureElapsedSec((prev) => {
        const next = prev + 1;
        captureElapsedRef.current = next;
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [isCapturing]);

  // Smart Pixel-Diff Auto-Capture (64x36 grayscale sampled every 3s, 2-stage settle)
  useEffect(() => {
    if (!isCapturing || !autoCaptureEnabled) {
      baselineLumaRef.current = null;
      pendingLumaRef.current = null;
      return;
    }

    if (!diffCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = DIFF_WIDTH;
      c.height = DIFF_HEIGHT;
      diffCanvasRef.current = c;
    }

    const tick = () => {
      const videoEl = captureVideoRef.current;
      const canvas = diffCanvasRef.current;
      if (!videoEl || !canvas) return;

      const sample = sampleGrayscaleLuma(videoEl, canvas);
      if (!sample) return;

      if (!baselineLumaRef.current) {
        baselineLumaRef.current = sample;
        return;
      }

      const deltaFromBase = computeNormalizedFrameDelta(sample, baselineLumaRef.current);
      if (deltaFromBase < DIFF_CHANGE_THRESHOLD) {
        pendingLumaRef.current = null;
        return;
      }

      if (!pendingLumaRef.current) {
        // First detection of slide/whiteboard transition — wait one interval (~3s) to settle
        pendingLumaRef.current = sample;
        return;
      }

      const deltaFromPending = computeNormalizedFrameDelta(sample, pendingLumaRef.current);
      if (deltaFromPending >= DIFF_SETTLE_THRESHOLD) {
        // Still animating/scrolling; wait until it stabilizes
        pendingLumaRef.current = sample;
        return;
      }

      const now = Date.now();
      if (
        now - lastAutoCaptureAtRef.current < AUTO_CAPTURE_COOLDOWN_MS ||
        useOSStore.getState().streamingCardId === card.id
      ) {
        return;
      }

      const frameDataUrl = captureVideoElementJpeg(videoEl);
      if (!frameDataUrl) return;

      const timeSec = captureElapsedRef.current;
      const timeLabel = formatSeconds(timeSec);

      baselineLumaRef.current = sample;
      pendingLumaRef.current = null;
      lastAutoCaptureAtRef.current = now;

      setAutoCapturedCount((c) => c + 1);
      setLastCapture({ dataUrl: frameDataUrl, timeLabel, isDemo: false });
      setCaptureFeedback(`画面变化已稳定，自动抓取 @ ${timeLabel} 并交由 AI 记笔记`);

      void sendAgentMessage({
        message: `检测到网课画面在 ${timeLabel} 发生翻页或板书变化。请提炼这一帧的核心要点，并调用 append_video_note 在 ${timeSec} 秒处追加一条精炼的时间轴重点笔记。`,
        mode: 'explain',
        frameDataUrl,
        videoTimestampSec: timeSec,
      });
    };

    const intervalId = window.setInterval(tick, 3000);
    return () => window.clearInterval(intervalId);
  }, [isCapturing, autoCaptureEnabled, card.id, sendAgentMessage]);

  // Optional Live Audio Transcription (45s MediaRecorder slices -> /api/media/transcribe)
  useEffect(() => {
    if (!isCapturing || !autoTranscribeEnabled || !hasCaptureAudio) {
      stopAudioTranscriptionLoop();
      return;
    }

    const stream = captureStreamRef.current;
    const audioTracks = stream?.getAudioTracks() ?? [];
    if (audioTracks.length === 0 || typeof MediaRecorder === 'undefined') {
      setCaptureFeedback('当前捕获流未包含可用音频轨，无法进行同步语音转写');
      setAutoTranscribeEnabled(false);
      return;
    }

    let cancelled = false;
    const audioStream = new MediaStream(audioTracks);
    const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

    const recordNextSlice = () => {
      if (cancelled || !captureStreamRef.current) return;
      const sliceOffsetSec = captureElapsedRef.current;
      const chunks: Blob[] = [];

      let recorder: MediaRecorder;
      try {
        recorder = preferredMime
          ? new MediaRecorder(audioStream, { mimeType: preferredMime })
          : new MediaRecorder(audioStream);
      } catch {
        setCaptureFeedback('当前环境不支持浏览器录音分片');
        setAutoTranscribeEnabled(false);
        return;
      }

      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (cancelled) return;
        const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: mimeType });
          setTranscribingSlice(true);
          void blobToBase64(blob)
            .then((audioBase64) =>
              transcribeMedia({
                audioBase64,
                mimeType,
                timestampOffsetSec: sliceOffsetSec,
              })
            )
            .then((res) => {
              if (cancelled) return;
              if (!res.ok) {
                setCaptureFeedback(res.error || '语音转写失败，请在设置中检查 Whisper 配置');
                return;
              }
              const newSegments =
                res.segments.length > 0
                  ? res.segments
                  : res.text.trim()
                    ? [
                        {
                          startSec: sliceOffsetSec,
                          endSec: captureElapsedRef.current,
                          text: res.text.trim(),
                        },
                      ]
                    : [];
              if (newSegments.length > 0) {
                setLiveTranscripts((prev) => [...prev, ...newSegments]);
                const existingTranscript = card.videoMeta?.transcript ?? [];
                void updateCard(card.pluginId, card.id, {
                  videoMeta: {
                    ...(card.videoMeta ?? { notes: [] }),
                    transcript: [...existingTranscript, ...newSegments],
                  },
                });
                setCaptureFeedback(
                  `已转写 @ ${formatSeconds(sliceOffsetSec)}：${newSegments[0].text.slice(0, 28)}…`
                );
              }
            })
            .catch((err) => {
              if (!cancelled) {
                setCaptureFeedback(
                  err instanceof Error ? `语音转写失败：${err.message}` : '语音转写失败'
                );
              }
            })
            .finally(() => {
              if (!cancelled) setTranscribingSlice(false);
            });
        }
        if (!cancelled) {
          recordNextSlice();
        }
      };

      try {
        recorder.start();
        audioLoopTimerRef.current = window.setTimeout(() => {
          if (recorder.state !== 'inactive') {
            try {
              recorder.stop();
            } catch {
              // Ignore stop errors
            }
          }
        }, AUDIO_SLICE_MS);
      } catch {
        setAutoTranscribeEnabled(false);
      }
    };

    recordNextSlice();

    return () => {
      cancelled = true;
      stopAudioTranscriptionLoop();
    };
  }, [
    isCapturing,
    autoTranscribeEnabled,
    hasCaptureAudio,
    card.id,
    card.pluginId,
    card.videoMeta,
    updateCard,
    stopAudioTranscriptionLoop,
  ]);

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

  const handleOpenWindowPicker = async () => {
    if (desktopMode) {
      setLoadingSources(true);
      setCapturePickerOpen(true);
      try {
        const sources = await listDesktopCaptureSources();
        setCaptureSources(sources);
        if (sources.length === 0) {
          setCaptureFeedback('未检测到可捕获的窗口或屏幕，请确认应用权限');
        }
      } finally {
        setLoadingSources(false);
      }
      return;
    }

    // Browser mode: invoke standard getDisplayMedia directly
    await startDisplayMediaCapture('浏览器窗口 / 屏幕');
  };

  const startDisplayMediaCapture = async (label: string, desktopSourceId?: string) => {
    stopWindowCapture();
    setCaptureFeedback(null);
    try {
      if (desktopSourceId) {
        await selectDesktopCaptureSource(desktopSourceId);
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
        setCaptureFeedback('当前浏览器环境不支持窗口/屏幕捕获');
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
      } catch {
        // Retry video-only when audio loopback is unavailable or declined
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: false,
        });
      }

      captureStreamRef.current = stream;
      captureElapsedRef.current = 0;
      setCaptureElapsedSec(0);
      setAutoCapturedCount(0);
      setCaptureLabel(label);
      setHasCaptureAudio(stream.getAudioTracks().length > 0);
      setIsCapturing(true);
      setCapturePickerOpen(false);
      setSourceMode('capture');

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          stopWindowCapture();
          setCaptureFeedback('窗口捕获已结束');
        });
      }

      if (captureVideoRef.current) {
        captureVideoRef.current.srcObject = stream;
        void captureVideoRef.current.play().catch(() => {});
      }

      setCaptureFeedback(
        stream.getAudioTracks().length > 0
          ? `已开始捕获「${label}」（含画面与音频，可开启自动记笔记与语音转写）`
          : `已开始捕获「${label}」（仅画面，可开启画面变化自动记笔记）`
      );
    } catch (err) {
      if (desktopSourceId) {
        await selectDesktopCaptureSource(null);
      }
      setCaptureFeedback(
        err instanceof Error ? `未能启动窗口捕获：${err.message}` : '用户取消了窗口捕获'
      );
    }
  };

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
    setSourceMode('local');
    setCaptureFeedback(`已加载本地视频「${file.name}」（零上传直读）`);
    e.target.value = '';
  };

  const handleSeekToNote = (note: VideoHighlightNote) => {
    setCurrentTimeSec(note.timestampSec);
    if (sourceMode === 'local' && videoRef.current && effectiveVideoSrc) {
      try {
        videoRef.current.currentTime = note.timestampSec;
        void videoRef.current.play().catch(() => {});
      } catch {
        // Video metadata might not be ready yet
      }
    }
  };

  const handleCaptureFrame = () => {
    const activeVideoEl = sourceMode === 'capture' ? captureVideoRef.current : videoRef.current;
    const isRealLiveCapture = sourceMode === 'capture' && isCapturing && Boolean(activeVideoEl);
    const isRealLocalVideo = sourceMode === 'local' && Boolean(effectiveVideoSrc) && Boolean(activeVideoEl);

    const timeSec = isRealLiveCapture
      ? captureElapsedRef.current
      : isRealLocalVideo && activeVideoEl && Number.isFinite(activeVideoEl.currentTime)
        ? Math.floor(activeVideoEl.currentTime)
        : Math.floor(currentTimeSec);
    const timeLabel = formatSeconds(timeSec);

    let frameDataUrl: string | undefined;
    let isDemo = false;

    if ((isRealLiveCapture || isRealLocalVideo) && activeVideoEl) {
      frameDataUrl = captureVideoElementJpeg(activeVideoEl);
    } else {
      isDemo = true;
      frameDataUrl = buildDemoTimelineFrame(card.title, timeLabel, activeNote);
    }

    const customQ = frameQuestion.trim();
    const prompt =
      customQ ||
      `请解析视频 ${timeLabel} 这一帧里的板书、图表或核心概念${
        activeNote && sourceMode === 'local' ? `（当前时间点对应重点：${activeNote.title}）` : ''
      }，用直白简洁的方式告诉我重点是什么、容易踩什么坑。`;

    setLastCapture({ dataUrl: frameDataUrl, timeLabel, isDemo });
    setCaptureFeedback(
      isDemo
        ? `已发送时间轴预览帧 @ ${timeLabel}（载入本地视频或捕获窗口可截真实画面）`
        : frameDataUrl
          ? `已截取真实画面 @ ${timeLabel} 并交由 Agent 解析`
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
      setCaptureFeedback('已分块生成可跳转重点笔记');
    } finally {
      setChunking(false);
    }
  };

  const handleChunkLiveTranscripts = async () => {
    if (liveTranscripts.length === 0 || chunking) return;
    const formatted = liveTranscripts
      .map((seg) => `${formatSeconds(seg.startSec)} ${seg.text}`)
      .join('\n');
    setChunking(true);
    try {
      await chunkVideoIntoNotes(card.pluginId, card.id, formatted);
      setCaptureFeedback('已将实时语音转写整理为时间轴重点笔记');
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
      {/* Mode Switch + Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="inline-flex items-center gap-1 p-0.5 rounded-xl border-2 border-current fill-paper">
          <button
            type="button"
            onClick={() => setSourceMode('local')}
            className={`px-2.5 py-1 rounded-lg text-xs font-black inline-flex items-center gap-1 transition-all cursor-pointer ${
              sourceMode === 'local'
                ? 'fill-cream border-[1.5px] border-current shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                : 'opacity-75 hover:opacity-100'
            }`}
          >
            <FileVideo className="w-3.5 h-3.5" />
            本地视频
          </button>
          <button
            type="button"
            onClick={() => setSourceMode('capture')}
            className={`px-2.5 py-1 rounded-lg text-xs font-black inline-flex items-center gap-1 transition-all cursor-pointer ${
              sourceMode === 'capture'
                ? 'fill-mint border-[1.5px] border-current shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                : 'opacity-75 hover:opacity-100'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            捕获网课窗口 / 屏幕
            {isCapturing && (
              <span className="w-2 h-2 rounded-full bg-[#C82829] animate-pulse" />
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            onChange={handleFileChange}
            className="hidden"
          />
          {sourceMode === 'local' ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="ink-btn fill-cream px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              {localFileName ? '更换本地视频' : '选择本地视频 (免上传)'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleOpenWindowPicker()}
                disabled={loadingSources}
                className="ink-btn fill-mint px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5"
              >
                {loadingSources ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Monitor className="w-3.5 h-3.5" />
                )}
                {isCapturing ? '切换网课窗口' : '选择网课窗口'}
              </button>
              {isCapturing && (
                <button
                  type="button"
                  onClick={stopWindowCapture}
                  className="ink-btn fill-coral px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1"
                >
                  <Square className="w-3 h-3 fill-current" />
                  停止捕获
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setTranscriptOpen((v) => !v)}
            className={`ink-btn px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 ${
              transcriptOpen ? 'fill-lilac' : 'fill-paper'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            粘贴字幕 / 逐字稿分块
          </button>
        </div>
      </div>

      {/* Electron Desktop Capture Source Thumbnail Picker */}
      {sourceMode === 'capture' && capturePickerOpen && desktopMode && (
        <div className="rounded-xl border-2 border-current fill-paper p-2.5 space-y-2 shadow-[2px_2px_0_var(--shadow-ink)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <Monitor className="w-3.5 h-3.5" />
              选择要伴看的网课窗口或屏幕（支持网盘播放器、浏览器课程等）
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleOpenWindowPicker()}
                disabled={loadingSources}
                className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-black inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${loadingSources ? 'animate-spin' : ''}`} />
                刷新
              </button>
              <button
                type="button"
                onClick={() => setCapturePickerOpen(false)}
                className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-bold"
              >
                收起
              </button>
            </div>
          </div>

          {loadingSources ? (
            <div className="py-5 text-center text-xs font-bold opacity-75">
              正在获取当前打开的窗口缩略图…
            </div>
          ) : captureSources.length === 0 ? (
            <div className="py-4 text-center text-xs font-bold opacity-75">
              未获取到可用窗口，请先打开网课页面后再点刷新。
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[220px] overflow-y-auto ink-scroll pr-0.5">
              {captureSources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => void startDisplayMediaCapture(src.name, src.id)}
                  className="rounded-xl border-2 border-current fill-paper hover:bg-[var(--fill-cream)] p-1.5 text-left flex flex-col gap-1 transition-all cursor-pointer"
                >
                  <div className="aspect-video w-full rounded-lg border border-current/40 overflow-hidden bg-black/85">
                    {src.thumbnailDataUrl ? (
                      <img
                        src={src.thumbnailDataUrl}
                        alt={src.name}
                        className="w-full h-full object-cover block"
                      />
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-black truncate">{src.name}</span>
                    <span className="text-[9px] font-black px-1 py-0.5 rounded border border-current/40 fill-sky shrink-0">
                      {src.kind === 'screen' ? '屏幕' : '窗口'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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
              {chunking ? '分块提取中…' : '立即生成重点时间轴'}
            </button>
          </div>
        </div>
      )}

      {/* Main Split: Left Watch Video / Live Window Capture + Right Timestamped Focus Notes */}
      <div className="grid grid-cols-1 @[560px]:grid-cols-[minmax(0,1.18fr)_minmax(0,0.88fr)] gap-2.5 flex-1 min-h-0">
        {/* Left: Video Stage + Automation Strip + Single Frame Capture */}
        <div className="flex flex-col gap-2 min-w-0">
          {sourceMode === 'capture' ? (
            isCapturing ? (
              <div className="rounded-xl border-2 border-current overflow-hidden bg-black relative">
                <video
                  ref={captureVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full aspect-video max-h-[300px] bg-black block object-contain"
                />
                <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1.5 pointer-events-none">
                  <span className="px-2 py-0.5 rounded-full border border-current fill-paper text-[10px] font-black inline-flex items-center gap-1 max-w-[68%]">
                    <span className="w-2 h-2 rounded-full bg-[#C82829] animate-pulse shrink-0" />
                    <span className="truncate">{captureLabel || '实时捕获中'}</span>
                  </span>
                  <span className="font-mono px-2 py-0.5 rounded-full border border-current fill-cream text-[10px] font-black shrink-0">
                    {formatSeconds(captureElapsedSec)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border-2 border-dashed border-current fill-paper p-4 flex flex-col items-center justify-center text-center gap-2 min-h-[205px]">
                <Monitor className="w-8 h-8 opacity-75" />
                <div className="text-sm font-black">捕获网课窗口 / 屏幕（无字幕也能记笔记）</div>
                <p className="text-xs font-medium opacity-80 max-w-[340px] leading-relaxed">
                  支持直接捕获网盘播放器或在线网课窗口，自动检测 PPT / 板书翻页并抓帧记重点，也支持可选同步语音转写。
                </p>
                <button
                  type="button"
                  onClick={() => void handleOpenWindowPicker()}
                  className="ink-btn fill-mint px-3.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  选择网课窗口开始伴看
                </button>
              </div>
            )
          ) : effectiveVideoSrc ? (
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
                    : '无需等待服务器上传大视频，直接读取本地 MP4/WebM，或切换到「捕获网课窗口」伴看在线课程。'}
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

          {/* Live Capture Automation Controls: Pixel-Diff Auto-Capture + Optional Audio Transcription */}
          {sourceMode === 'capture' && isCapturing && (
            <div className="rounded-xl border-2 border-current fill-cream p-2 flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAutoCaptureEnabled((v) => !v)}
                    className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                      autoCaptureEnabled
                        ? 'fill-mint shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'fill-paper'
                    }`}
                  >
                    <Activity className="w-3 h-3 shrink-0" />
                    画面变化自动记笔记
                  </button>

                  <button
                    type="button"
                    disabled={!hasCaptureAudio}
                    onClick={() => setAutoTranscribeEnabled((v) => !v)}
                    title={
                      !hasCaptureAudio
                        ? '当前捕获流未包含音频轨'
                        : transcriptionConfigured
                          ? '每 45 秒分片调用语音转写接口记录讲师口述'
                          : '请先在设置中启用并配置语音转写 (Whisper)'
                    }
                    className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                      autoTranscribeEnabled
                        ? 'fill-lilac shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'fill-paper'
                    }`}
                  >
                    <Mic className="w-3 h-3 shrink-0" />
                    同步语音转写
                  </button>
                </div>

                {autoCaptureEnabled && (
                  <span className="px-2 py-0.5 rounded-full border border-current fill-paper text-[10px] font-black">
                    监测中 · 已抓帧 {autoCapturedCount} 次
                  </span>
                )}
              </div>

              {(liveTranscripts.length > 0 || transcribingSlice) && (
                <div className="rounded-lg border border-current/50 fill-paper p-2 space-y-1">
                  <div className="flex items-center justify-between gap-1.5 text-[10px] font-black">
                    <span className="inline-flex items-center gap-1">
                      <Mic className="w-3 h-3" />
                      实时语音转写 ({liveTranscripts.length} 段)
                      {transcribingSlice && (
                        <Loader2 className="w-3 h-3 animate-spin ml-0.5" />
                      )}
                    </span>
                    {liveTranscripts.length > 0 && (
                      <button
                        type="button"
                        disabled={chunking}
                        onClick={() => void handleChunkLiveTranscripts()}
                        className="px-1.5 py-0.5 rounded border border-current fill-mint text-[10px] font-black cursor-pointer"
                      >
                        {chunking ? '整理中…' : '整理为重点笔记'}
                      </button>
                    )}
                  </div>
                  <div className="max-h-[72px] overflow-y-auto ink-scroll space-y-0.5 text-[11px] font-medium">
                    {liveTranscripts.slice(-4).map((seg, idx) => (
                      <div key={`${seg.startSec}-${idx}`} className="leading-snug">
                        <span className="font-mono font-black mr-1 opacity-75">
                          [{formatSeconds(seg.startSec)}]
                        </span>
                        <span>{seg.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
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
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault();
                    handleCaptureFrame();
                  }
                }}
                placeholder="可选追问：这一帧的公式 / 架构图是什么意思？"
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
                暂无时间轴重点。开启「画面变化自动记笔记」或点击上方「粘贴字幕 / 逐字稿分块」生成重点笔记。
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
