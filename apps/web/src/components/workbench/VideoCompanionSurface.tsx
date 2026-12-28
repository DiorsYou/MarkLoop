import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  AppLocale,
  DesktopCaptureSource,
  InkStroke,
  KnowledgeCard,
  KnowledgePluginWithCards,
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
  HardDrive,
  Loader2,
  MessageSquare,
  Mic,
  Monitor,
  Pencil,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import * as api from '../../lib/api';
import {
  REMOTE_TOKEN_STORAGE_KEY,
  getReferenceRawUrl,
  getStoredServerBaseUrl,
  transcribeMedia,
} from '../../lib/api';
import {
  isDesktopApp,
  listDesktopCaptureSources,
  selectDesktopCaptureSource,
} from '../../lib/desktop';
import { captureAnnotatedRegionDataUrl } from '../../lib/inkEngine';
import { useOSStore } from '../../store/useOSStore';
import { InkAnnotationOverlay } from './InkAnnotationOverlay';
import { tWorkbench, useWorkbenchI18n } from './workbenchI18n';

interface VideoCompanionSurfaceProps {
  plugin?: KnowledgePluginWithCards;
  card: KnowledgeCard;
  onOpenAgentMobile?: () => void;
}

const DIFF_WIDTH = 64;
const DIFF_HEIGHT = 36;
const DIFF_GRID_COLS = 4;
const DIFF_GRID_ROWS = 3;
const DIFF_TOP_BLOCKS = 4;
const DIFF_CHANGE_THRESHOLD = 0.055;
const DIFF_SETTLE_THRESHOLD = 0.028;
const DIFF_POLL_MS = 2000;
const AUTO_CAPTURE_COOLDOWN_MS = 12_000;
const AUDIO_SLICE_MS = 45_000;

function buildFallbackVideoFrameUrl(
  pluginId: string,
  cardId: string,
  note: VideoHighlightNote
): string | null {
  if (note.frameAssetId) {
    const base = getStoredServerBaseUrl();
    const path = `/api/plugins/${encodeURIComponent(pluginId)}/cards/${encodeURIComponent(cardId)}/frames/${encodeURIComponent(note.frameAssetId)}`;
    const full = base ? `${base}${path}` : path;
    if (typeof window !== 'undefined') {
      try {
        const token = window.localStorage.getItem(REMOTE_TOKEN_STORAGE_KEY)?.trim();
        if (token) {
          return `${full}?token=${encodeURIComponent(token)}`;
        }
      } catch {
        // Ignore storage read errors
      }
    }
    return full;
  }
  return note.frameDataUrl ?? null;
}

async function resolveVideoFrameUrlSafe(
  pluginId: string,
  cardId: string,
  note: VideoHighlightNote
): Promise<string | null> {
  const resolver = (
    api as {
      resolveVideoFrameUrl?: (
        pId: string,
        cId: string,
        n: VideoHighlightNote
      ) => Promise<string | null>;
    }
  ).resolveVideoFrameUrl;
  if (resolver) {
    try {
      const resolved = await resolver(pluginId, cardId, note);
      if (resolved) return resolved;
    } catch {
      // Fall through to legacy/direct URL fallback
    }
  }
  return buildFallbackVideoFrameUrl(pluginId, cardId, note);
}

interface VideoFrameThumbProps {
  pluginId: string;
  cardId: string;
  note: VideoHighlightNote;
  alt: string;
  title: string;
  circleHint: string;
  onOpenEditor: (resolvedUrl: string) => void;
}

const VideoFrameThumb = memo(function VideoFrameThumb({
  pluginId,
  cardId,
  note,
  alt,
  title,
  circleHint,
  onOpenEditor,
}: VideoFrameThumbProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(
    () => note.frameDataUrl ?? null
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    if (!note.frameAssetId && !note.frameDataUrl) {
      setResolvedUrl(null);
      return;
    }
    if (note.frameDataUrl && !note.frameAssetId) {
      setResolvedUrl(note.frameDataUrl);
      return;
    }
    void resolveVideoFrameUrlSafe(pluginId, cardId, note).then((url) => {
      if (!cancelled) {
        setResolvedUrl(url);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pluginId, cardId, note]);

  if (failed || !resolvedUrl) return null;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenEditor(resolvedUrl);
      }}
      title={title}
      className="mt-1.5 w-full aspect-video rounded-lg border-[1.5px] border-current overflow-hidden bg-black relative group/thumb block cursor-pointer"
    >
      <img
        src={resolvedUrl}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover block"
      />
      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded border border-current fill-cream text-[9.5px] font-black inline-flex items-center gap-0.5 opacity-90 group-hover/thumb:opacity-100 shadow-[1px_1px_0_var(--shadow-ink)]">
        <Pencil className="w-2.5 h-2.5" />
        {circleHint}
      </span>
    </button>
  );
});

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

function captureVideoElementJpeg(
  videoEl: HTMLVideoElement,
  maxSide = 960,
  quality = 0.72
): string | undefined {
  if (videoEl.readyState < 2 || videoEl.videoWidth <= 0 || videoEl.videoHeight <= 0) {
    return undefined;
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(videoEl.videoWidth, videoEl.videoHeight));
    const targetW = Math.max(1, Math.round(videoEl.videoWidth * scale));
    const targetH = Math.max(1, Math.round(videoEl.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(videoEl, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', quality);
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

/**
 * Region-aware block diff: splits 64x36 frame into a 4x3 grid (12 blocks of 16x12),
 * computes mean absolute luma diff per block, and averages the top 4 most active blocks
 * (~33% of window) so static browser sidebars/chrome never dilute video player motion.
 */
function computeActiveRegionFrameDelta(a: Uint8Array, b: Uint8Array): number {
  const totalPixels = DIFF_WIDTH * DIFF_HEIGHT;
  if (a.length < totalPixels || b.length < totalPixels) return 0;

  const blockW = DIFF_WIDTH / DIFF_GRID_COLS;
  const blockH = DIFF_HEIGHT / DIFF_GRID_ROWS;
  const blockNorm = blockW * blockH * 255;
  const blockDeltas: number[] = [];

  for (let row = 0; row < DIFF_GRID_ROWS; row += 1) {
    const yStart = row * blockH;
    for (let col = 0; col < DIFF_GRID_COLS; col += 1) {
      const xStart = col * blockW;
      let sum = 0;
      for (let y = yStart; y < yStart + blockH; y += 1) {
        const rowOffset = y * DIFF_WIDTH;
        for (let x = xStart; x < xStart + blockW; x += 1) {
          const idx = rowOffset + x;
          sum += Math.abs(a[idx] - b[idx]);
        }
      }
      blockDeltas.push(sum / blockNorm);
    }
  }

  blockDeltas.sort((x, y) => y - x);
  const topCount = Math.min(DIFF_TOP_BLOCKS, blockDeltas.length);
  let topSum = 0;
  for (let i = 0; i < topCount; i += 1) {
    topSum += blockDeltas[i];
  }
  return topCount > 0 ? topSum / topCount : 0;
}

function blobToBase64(blob: Blob, errorMsg = 'Failed to read audio slice'): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(errorMsg));
    reader.readAsDataURL(blob);
  });
}

function buildDemoTimelineFrame(
  cardTitle: string,
  timeLabel: string,
  note: VideoHighlightNote | null,
  locale: AppLocale = 'zh-CN'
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
    const heading = note ? note.title : tWorkbench(locale, 'video.demoHeading');
    ctx.fillText(heading.slice(0, 34), 28, 152);

    ctx.font = '16px sans-serif';
    ctx.fillStyle = '#1E1D1B';
    const body = note ? note.summary : tWorkbench(locale, 'video.demoBody');
    const maxPerLine = locale === 'en' ? 48 : 32;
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
  plugin,
  card,
  onOpenAgentMobile,
}: VideoCompanionSurfaceProps) {
  const { locale, t } = useWorkbenchI18n();
  const desktopMode = useMemo(() => isDesktopApp(), []);
  const pluginId = plugin?.id ?? card.pluginId;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const captureVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const frameImgRef = useRef<HTMLImageElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  // Live capture stream + diff/audio refs
  const captureStreamRef = useRef<MediaStream | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baselineLumaRef = useRef<Uint8Array | null>(null);
  const pendingLumaRef = useRef<Uint8Array | null>(null);
  const sustainedChangeTicksRef = useRef<number>(0);
  const autoCapturedCountRef = useRef<number>(0);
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

  // Interactive Paused-Frame Circling Editor state
  const [frameEditor, setFrameEditor] = useState<{
    snapshotUrl: string;
    timeSec: number;
    timeLabel: string;
  } | null>(null);
  const [frameStrokes, setFrameStrokes] = useState<InkStroke[]>([]);
  const [saveFrameAsNote, setSaveFrameAsNote] = useState(true);
  const [frameNoteTitle, setFrameNoteTitle] = useState('');
  const [sendingCircledFrame, setSendingCircledFrame] = useState(false);

  const sendAgentMessage = useOSStore((s) => s.sendAgentMessage);
  const setPendingAgentAttachment = useOSStore((s) => s.setPendingAgentAttachment);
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

  const [boundRefRawUrl, setBoundRefRawUrl] = useState<string | null>(() => {
    const refName = card.videoMeta?.sourceRefName;
    if (!refName) return null;
    const hasAsyncResolver = Boolean(
      (api as { resolveReferenceMediaUrl?: unknown }).resolveReferenceMediaUrl
    );
    return hasAsyncResolver ? null : getReferenceRawUrl(pluginId, refName);
  });

  useEffect(() => {
    const refName = card.videoMeta?.sourceRefName;
    if (!refName) {
      setBoundRefRawUrl(null);
      return;
    }
    let cancelled = false;
    const resolver = (
      api as {
        resolveReferenceMediaUrl?: (pId: string, rName: string) => Promise<string>;
      }
    ).resolveReferenceMediaUrl;
    if (resolver) {
      void resolver(pluginId, refName)
        .then((url) => {
          if (!cancelled) setBoundRefRawUrl(url || null);
        })
        .catch(() => {
          if (!cancelled) setBoundRefRawUrl(getReferenceRawUrl(pluginId, refName));
        });
    } else {
      setBoundRefRawUrl(getReferenceRawUrl(pluginId, refName));
    }
    return () => {
      cancelled = true;
    };
  }, [pluginId, card.videoMeta?.sourceRefName]);

  const effectiveVideoSrc =
    localVideoUrl || boundRefRawUrl || card.videoMeta?.sourceUrl || null;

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
    sustainedChangeTicksRef.current = 0;
    autoCapturedCountRef.current = 0;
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
    setFrameEditor(null);
    setFrameStrokes([]);
  }, [card.id, card.videoMeta?.durationSec]);

  // Capture-phase Escape closes the frame circling editor cleanly
  useEffect(() => {
    if (!frameEditor) return;
    const onCaptureKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopPropagation();
        setFrameEditor(null);
      }
    };
    window.addEventListener('keydown', onCaptureKey, true);
    return () => window.removeEventListener('keydown', onCaptureKey, true);
  }, [frameEditor]);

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

  const readLatestVideoMeta = useCallback(() => {
    const latestCard = useOSStore
      .getState()
      .plugins.find((p) => p.id === pluginId)
      ?.cards.find((c) => c.id === card.id);
    return latestCard?.videoMeta ?? { notes: [] };
  }, [pluginId, card.id]);

  const executeLiveKeyframeCapture = useCallback(
    (
      reason: 'initial' | 'settle' | 'motion' | 'manual',
      videoEl: HTMLVideoElement,
      sample?: Uint8Array | null
    ): boolean => {
      const aiFrameDataUrl = captureVideoElementJpeg(videoEl, 960, 0.72);
      const thumbDataUrl =
        captureVideoElementJpeg(videoEl, 640, 0.68) || aiFrameDataUrl;
      if (!aiFrameDataUrl && !thumbDataUrl) return false;

      const timeSec = captureElapsedRef.current;
      const timeLabel = formatSeconds(timeSec);
      const now = Date.now();

      if (sample) {
        baselineLumaRef.current = sample;
      } else if (diffCanvasRef.current) {
        const freshSample = sampleGrayscaleLuma(videoEl, diffCanvasRef.current);
        if (freshSample) baselineLumaRef.current = freshSample;
      }
      pendingLumaRef.current = null;
      sustainedChangeTicksRef.current = 0;
      lastAutoCaptureAtRef.current = now;
      autoCapturedCountRef.current += 1;

      setAutoCapturedCount(autoCapturedCountRef.current);
      setLastCapture({
        dataUrl: thumbDataUrl,
        timeLabel,
        isDemo: false,
      });
      setCaptureFeedback(
        reason === 'initial'
          ? t('video.autoCapturedInitialFeedback', { time: timeLabel })
          : reason === 'manual'
            ? t('video.quickCapturedFeedback', { time: timeLabel })
            : t('video.autoCapturedFeedback', { time: timeLabel })
      );

      // Persist compact thumbnail note cleanly against the latest store state
      const newNote: VideoHighlightNote = {
        id: `vframe-${now}-${Math.random().toString(36).slice(2, 6)}`,
        timestampSec: timeSec,
        timeLabel,
        title:
          reason === 'manual'
            ? t('video.manualFrameNoteTitle', { time: timeLabel })
            : t('video.autoFrameNoteTitle', { time: timeLabel }),
        summary:
          reason === 'manual'
            ? t('video.manualFrameNoteSummary', { time: timeLabel })
            : t('video.autoFrameNoteSummary', { time: timeLabel }),
        frameDataUrl: thumbDataUrl,
      };
      const latestMeta = readLatestVideoMeta();
      void updateCard(pluginId, card.id, {
        videoMeta: {
          ...latestMeta,
          notes: [...(latestMeta.notes ?? []), newNote],
        },
      });

      if (useOSStore.getState().streamingCardId !== card.id) {
        void sendAgentMessage({
          message: t('video.autoCapturedPrompt', { time: timeLabel, sec: timeSec }),
          mode: 'explain',
          frameDataUrl: aiFrameDataUrl,
          videoTimestampSec: timeSec,
        });
      }

      return true;
    },
    [card.id, pluginId, readLatestVideoMeta, sendAgentMessage, t, updateCard]
  );

  // Region-Aware Smart Auto-Capture (4x3 block diff, 2s poll, 3-way trigger: initial + slide settle + continuous motion)
  useEffect(() => {
    if (!isCapturing || !autoCaptureEnabled) {
      baselineLumaRef.current = null;
      pendingLumaRef.current = null;
      sustainedChangeTicksRef.current = 0;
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

      // Trigger 1: Immediate baseline keyframe on first valid tick after enabling Auto-Capture
      if (!baselineLumaRef.current) {
        baselineLumaRef.current = sample;
        if (autoCapturedCountRef.current === 0) {
          executeLiveKeyframeCapture('initial', videoEl, sample);
        }
        return;
      }

      const deltaFromBase = computeActiveRegionFrameDelta(
        sample,
        baselineLumaRef.current
      );
      if (deltaFromBase < DIFF_CHANGE_THRESHOLD) {
        pendingLumaRef.current = null;
        sustainedChangeTicksRef.current = 0;
        return;
      }

      sustainedChangeTicksRef.current += 1;
      const now = Date.now();
      const cooldownReady =
        now - lastAutoCaptureAtRef.current >= AUTO_CAPTURE_COOLDOWN_MS;

      if (!pendingLumaRef.current) {
        pendingLumaRef.current = sample;
        return;
      }

      const deltaFromPending = computeActiveRegionFrameDelta(
        sample,
        pendingLumaRef.current
      );

      // Trigger 2: Slide / whiteboard settled after scene transition
      if (deltaFromPending < DIFF_SETTLE_THRESHOLD) {
        if (cooldownReady) {
          executeLiveKeyframeCapture('settle', videoEl, sample);
        }
        return;
      }

      pendingLumaRef.current = sample;

      // Trigger 3: Continuous-motion fallback (live video/demo persisting >= 2 ticks ~4s)
      if (sustainedChangeTicksRef.current >= 2 && cooldownReady) {
        executeLiveKeyframeCapture('motion', videoEl, sample);
      }
    };

    const initialTimerId = window.setTimeout(tick, 450);
    const intervalId = window.setInterval(tick, DIFF_POLL_MS);
    return () => {
      window.clearTimeout(initialTimerId);
      window.clearInterval(intervalId);
    };
  }, [isCapturing, autoCaptureEnabled, executeLiveKeyframeCapture]);

  // Optional Live Audio Transcription (45s MediaRecorder slices -> /api/media/transcribe)
  useEffect(() => {
    if (!isCapturing || !autoTranscribeEnabled || !hasCaptureAudio) {
      stopAudioTranscriptionLoop();
      return;
    }

    const stream = captureStreamRef.current;
    const audioTracks = stream?.getAudioTracks() ?? [];
    if (audioTracks.length === 0 || typeof MediaRecorder === 'undefined') {
      setCaptureFeedback(t('video.noAudioTrack'));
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
        setCaptureFeedback(t('video.noRecorderSupport'));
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
          void blobToBase64(blob, t('video.audioReadError'))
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
                setCaptureFeedback(res.error || t('video.transcribeFailedCheck'));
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
                const latestMeta = readLatestVideoMeta();
                const existingTranscript = latestMeta.transcript ?? [];
                void updateCard(pluginId, card.id, {
                  videoMeta: {
                    ...latestMeta,
                    transcript: [...existingTranscript, ...newSegments],
                  },
                });
                setCaptureFeedback(
                  t('video.transcribedFeedback', {
                    time: formatSeconds(sliceOffsetSec),
                    text: newSegments[0].text.slice(0, 30),
                  })
                );
              }
            })
            .catch((err) => {
              if (!cancelled) {
                setCaptureFeedback(
                  err instanceof Error
                    ? t('video.transcribeFailedReason', { error: err.message })
                    : t('video.transcribeFailed')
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
    pluginId,
    readLatestVideoMeta,
    updateCard,
    stopAudioTranscriptionLoop,
    t,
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
          setCaptureFeedback(t('video.noSourcesFound'));
        }
      } finally {
        setLoadingSources(false);
      }
      return;
    }

    // Browser mode: invoke standard getDisplayMedia directly
    await startDisplayMediaCapture(t('video.browserCaptureLabel'));
  };

  const startDisplayMediaCapture = async (label: string, desktopSourceId?: string) => {
    stopWindowCapture();
    setCaptureFeedback(null);
    try {
      if (desktopSourceId) {
        await selectDesktopCaptureSource(desktopSourceId);
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
        setCaptureFeedback(t('video.noDisplayMedia'));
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
      autoCapturedCountRef.current = 0;
      sustainedChangeTicksRef.current = 0;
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
          setCaptureFeedback(t('video.captureEnded'));
        });
      }

      if (captureVideoRef.current) {
        captureVideoRef.current.srcObject = stream;
        void captureVideoRef.current.play().catch(() => {});
      }

      setCaptureFeedback(
        stream.getAudioTracks().length > 0
          ? t('video.captureStartedWithAudio', { label })
          : t('video.captureStartedVideoOnly', { label })
      );
    } catch (err) {
      if (desktopSourceId) {
        await selectDesktopCaptureSource(null);
      }
      setCaptureFeedback(
        err instanceof Error
          ? t('video.captureFailedReason', { error: err.message })
          : t('video.captureCancelled')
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
    setCaptureFeedback(t('video.loadedLocalVideo', { name: file.name }));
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

  const handleOpenFrameCircling = () => {
    const activeVideoEl =
      sourceMode === 'capture' ? captureVideoRef.current : videoRef.current;
    const isRealLiveCapture =
      sourceMode === 'capture' && isCapturing && Boolean(activeVideoEl);
    const isRealLocalVideo =
      sourceMode === 'local' &&
      Boolean(effectiveVideoSrc) &&
      Boolean(activeVideoEl);

    if (isRealLocalVideo && activeVideoEl && !activeVideoEl.paused) {
      activeVideoEl.pause();
    }

    const timeSec = isRealLiveCapture
      ? captureElapsedRef.current
      : isRealLocalVideo &&
          activeVideoEl &&
          Number.isFinite(activeVideoEl.currentTime)
        ? Math.floor(activeVideoEl.currentTime)
        : Math.floor(currentTimeSec);
    const timeLabel = formatSeconds(timeSec);

    let snapshotUrl: string | undefined;
    if ((isRealLiveCapture || isRealLocalVideo) && activeVideoEl) {
      snapshotUrl = captureVideoElementJpeg(activeVideoEl);
    } else {
      snapshotUrl = buildDemoTimelineFrame(
        card.title,
        timeLabel,
        activeNote,
        locale
      );
    }

    if (!snapshotUrl) {
      setCaptureFeedback(t('video.frameSnapshotFailed'));
      return;
    }

    setFrameStrokes([]);
    setFrameNoteTitle('');
    setSaveFrameAsNote(true);
    setFrameEditor({ snapshotUrl, timeSec, timeLabel });
  };

  const handleSendCircledFrameToAi = async () => {
    if (!frameEditor || sendingCircledFrame) return;
    setSendingCircledFrame(true);
    try {
      const compositeUrl =
        (await captureAnnotatedRegionDataUrl({
          mediaEl: frameImgRef.current,
          strokes: frameStrokes,
          title: card.title,
          maxDimension: 1280,
        })) || frameEditor.snapshotUrl;

      const timeLabel = frameEditor.timeLabel;
      const timeSec = frameEditor.timeSec;

      setPendingAgentAttachment({
        dataUrl: compositeUrl,
        suggestedPrompt: t('video.frameSuggestedPrompt', { time: timeLabel }),
        label: t('video.frameAttachmentLabel', { time: timeLabel }),
        videoTimestampSec: timeSec,
      });

      if (saveFrameAsNote) {
        const nextNote: VideoHighlightNote = {
          id: `vnote-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestampSec: timeSec,
          timeLabel,
          title:
            frameNoteTitle.trim() ||
            t('video.frameDefaultNoteTitle', { time: timeLabel }),
          summary: t('video.frameDefaultNoteSummary', { time: timeLabel }),
          frameDataUrl: compositeUrl,
        };
        const latestMeta = readLatestVideoMeta();
        await updateCard(pluginId, card.id, {
          videoMeta: {
            ...latestMeta,
            notes: [...(latestMeta.notes ?? []), nextNote],
          },
        });
      }

      setLastCapture({
        dataUrl: compositeUrl,
        timeLabel,
        isDemo: false,
      });
      setCaptureFeedback(t('video.frameSentAttached', { time: timeLabel }));
      setFrameEditor(null);
      setFrameStrokes([]);
      onOpenAgentMobile?.();
    } finally {
      setSendingCircledFrame(false);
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
      frameDataUrl = buildDemoTimelineFrame(card.title, timeLabel, activeNote, locale);
    }

    const customQ = frameQuestion.trim();
    const section =
      activeNote && sourceMode === 'local'
        ? t('video.framePromptSection', { title: activeNote.title })
        : '';
    const prompt =
      customQ || t('video.framePrompt', { time: timeLabel, section });

    setLastCapture({ dataUrl: frameDataUrl, timeLabel, isDemo });
    setCaptureFeedback(
      isDemo
        ? t('video.sentDemoFrame', { time: timeLabel })
        : frameDataUrl
          ? t('video.sentLiveFrame', { time: timeLabel })
          : t('video.sentTimestampOnly', { time: timeLabel })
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
      setCaptureFeedback(t('video.chunkedNotesDone'));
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
      setCaptureFeedback(t('video.chunkedLiveTranscriptDone'));
    } finally {
      setChunking(false);
    }
  };

  const handleAskNote = (note: VideoHighlightNote) => {
    handleSeekToNote(note);
    void sendAgentMessage({
      message: t('video.askNotePrompt', {
        time: note.timeLabel,
        title: note.title,
        summary: note.summary,
      }),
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

  const handleDeleteNote = async (note: VideoHighlightNote) => {
    const latestMeta = readLatestVideoMeta();
    const nextNotes = (latestMeta.notes ?? []).filter((n) => n.id !== note.id);
    await updateCard(pluginId, card.id, {
      videoMeta: {
        ...latestMeta,
        notes: nextNotes,
      },
    });
    if (note.frameDataUrl && lastCapture?.dataUrl === note.frameDataUrl) {
      setLastCapture(null);
    }
    setCaptureFeedback(t('video.deletedFrameFeedback'));
  };

  const handleOpenSavedFrameEditor = async (
    note: VideoHighlightNote,
    resolvedSnapshotUrl?: string
  ) => {
    const snapshotUrl =
      resolvedSnapshotUrl ??
      (await resolveVideoFrameUrlSafe(pluginId, card.id, note));
    if (!snapshotUrl) return;
    setFrameStrokes([]);
    setFrameNoteTitle(note.title || '');
    setSaveFrameAsNote(false);
    setFrameEditor({
      snapshotUrl,
      timeSec: note.timestampSec,
      timeLabel: note.timeLabel || formatSeconds(note.timestampSec),
    });
  };

  const handleQuickCaptureNow = () => {
    const videoEl = captureVideoRef.current;
    if (!videoEl || !isCapturing) return;
    if (!diffCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = DIFF_WIDTH;
      c.height = DIFF_HEIGHT;
      diffCanvasRef.current = c;
    }
    const ok = executeLiveKeyframeCapture('manual', videoEl);
    if (!ok) {
      setCaptureFeedback(t('video.frameSnapshotFailed'));
    }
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
            className={`px-2.5 py-1 rounded-lg text-xs font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${
              sourceMode === 'local'
                ? 'fill-cream border-[1.5px] border-current shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                : 'opacity-75 hover:opacity-100'
            }`}
          >
            <FileVideo className="w-3.5 h-3.5" />
            {t('video.modeLocal')}
          </button>
          <button
            type="button"
            onClick={() => setSourceMode('capture')}
            className={`px-2.5 py-1 rounded-lg text-xs font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${
              sourceMode === 'capture'
                ? 'fill-mint border-[1.5px] border-current shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                : 'opacity-75 hover:opacity-100'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            {t('video.modeCapture')}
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
              className="ink-btn fill-cream px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {localFileName
                ? t('video.changeLocalVideo')
                : t('video.openLocalVideo')}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void handleOpenWindowPicker()}
                disabled={loadingSources}
                className="ink-btn fill-mint px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
              >
                {loadingSources ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Monitor className="w-3.5 h-3.5" />
                )}
                {isCapturing ? t('video.switchWindow') : t('video.chooseWindow')}
              </button>
              {isCapturing && (
                <button
                  type="button"
                  onClick={stopWindowCapture}
                  className="ink-btn fill-coral px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  {t('video.stopCapture')}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setTranscriptOpen((v) => !v)}
            className={`ink-btn px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer ${
              transcriptOpen ? 'fill-lilac' : 'fill-paper'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            {t('video.chunkTranscriptBtn')}
          </button>
        </div>
      </div>

      {/* Electron Desktop Capture Source Thumbnail Picker */}
      {sourceMode === 'capture' && capturePickerOpen && desktopMode && (
        <div className="rounded-xl border-2 border-current fill-paper p-2.5 space-y-2 shadow-[2px_2px_0_var(--shadow-ink)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <Monitor className="w-3.5 h-3.5" />
              {t('video.pickerTitle')}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleOpenWindowPicker()}
                disabled={loadingSources}
                className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loadingSources ? 'animate-spin' : ''}`} />
                {t('video.refresh')}
              </button>
              <button
                type="button"
                onClick={() => setCapturePickerOpen(false)}
                className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-bold cursor-pointer"
              >
                {t('video.close')}
              </button>
            </div>
          </div>

          {loadingSources ? (
            <div className="py-5 text-center text-xs font-bold opacity-75">
              {t('video.loadingThumbnails')}
            </div>
          ) : captureSources.length === 0 ? (
            <div className="py-4 text-center text-xs font-bold opacity-75">
              {t('video.noOpenWindows')}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[220px] overflow-y-auto ink-scroll pr-0.5">
              {captureSources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => void startDisplayMediaCapture(src.name, src.id)}
                  className="rounded-xl border-2 border-current fill-paper hover:bg-[var(--fill-cream)] p-1.5 text-left flex flex-col gap-1 transition-colors cursor-pointer"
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
                      {src.kind === 'screen'
                        ? t('video.sourceScreen')
                        : t('video.sourceWindow')}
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
              {t('video.transcriptDrawerHint')}
            </span>
            <button
              type="button"
              onClick={() => setTranscriptText(t('video.sampleSrt'))}
              className="ink-btn fill-paper px-2 py-0.5 text-[11px] font-extrabold shrink-0 cursor-pointer"
            >
              {t('video.insertSampleSrt')}
            </button>
          </div>
          <textarea
            value={transcriptText}
            onChange={(e) => setTranscriptText(e.target.value)}
            rows={4}
            placeholder={t('video.transcriptPlaceholder')}
            className="w-full rounded-lg border-2 border-current fill-paper p-2 text-xs font-medium resize-y focus:outline-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setTranscriptOpen(false)}
              className="ink-btn fill-paper px-2.5 py-1 text-xs font-bold cursor-pointer"
            >
              {t('video.cancel')}
            </button>
            <button
              type="button"
              onClick={handleChunkTranscript}
              disabled={chunking || !transcriptText.trim()}
              className="ink-btn fill-mint px-3 py-1 text-xs font-black inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {chunking ? t('video.chunking') : t('video.generateTimeline')}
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
                    <span className="truncate">
                      {captureLabel || t('video.capturingFallback')}
                    </span>
                  </span>
                  <span className="font-mono px-2 py-0.5 rounded-full border border-current fill-cream text-[10px] font-black shrink-0">
                    {formatSeconds(captureElapsedSec)}
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border-2 border-dashed border-current fill-paper p-4 flex flex-col items-center justify-center text-center gap-2 min-h-[205px]">
                <Monitor className="w-8 h-8 opacity-75" />
                <div className="text-sm font-black">
                  {t('video.captureEmptyTitle')}
                </div>
                <p className="text-xs font-medium opacity-80 max-w-[340px] leading-relaxed">
                  {t('video.captureEmptyDesc')}
                </p>
                <button
                  type="button"
                  onClick={() => void handleOpenWindowPicker()}
                  className="ink-btn fill-mint px-3.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  {t('video.chooseWindowStart')}
                </button>
              </div>
            )
          ) : effectiveVideoSrc ? (
            <div className="rounded-xl border-2 border-current overflow-hidden bg-black relative">
              {card.videoMeta?.sourceRefName && !localVideoUrl && (
                <div className="px-2.5 py-1 bg-[var(--fill-cream)] text-[var(--ink)] border-b-2 border-current flex items-center gap-1.5 text-[10.5px] font-black">
                  <HardDrive className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {t('video.boundRefBadge', {
                      name: card.videoMeta.sourceRefName,
                    })}
                  </span>
                </div>
              )}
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
                  {t('video.demoModeBadge')}
                </span>
                <span className="font-mono text-xs font-black px-2 py-0.5 rounded-md border border-current/40 fill-cream">
                  {formatSeconds(currentTimeSec)} / {formatSeconds(timelineTotal)}
                </span>
              </div>

              <div className="rounded-lg border-2 border-dashed border-current/50 fill-cream p-3 flex flex-col gap-1">
                <div className="text-[11px] font-extrabold opacity-70">
                  {activeNote
                    ? t('video.activeSectionLabel', { time: activeNote.timeLabel })
                    : t('video.noVideoLoaded')}
                </div>
                <div className="text-sm font-black leading-snug">
                  {activeNote ? activeNote.title : t('video.openVideoTitleHint')}
                </div>
                <p className="text-xs font-medium opacity-85 leading-relaxed line-clamp-3">
                  {activeNote ? activeNote.summary : t('video.openVideoDescHint')}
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
                  aria-label={t('video.scrubberAria')}
                  className="w-full accent-current cursor-pointer"
                />
                <div className="flex items-center justify-between text-[10px] font-bold opacity-70">
                  <span>{t('video.scrubberHint')}</span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="underline font-black opacity-100 cursor-pointer"
                  >
                    {t('video.loadRealVideo')}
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
                    {t('video.autoNoteToggle')}
                  </button>

                  <button
                    type="button"
                    disabled={!hasCaptureAudio}
                    onClick={() => setAutoTranscribeEnabled((v) => !v)}
                    title={
                      !hasCaptureAudio
                        ? t('video.liveAudioNoTrack')
                        : transcriptionConfigured
                          ? t('video.liveAudioWhisperTitle')
                          : t('video.liveAudioConfigureTitle')
                    }
                    className={`px-2 py-1 rounded-lg border-[1.5px] border-current text-[11px] font-black inline-flex items-center gap-1 cursor-pointer ${
                      autoTranscribeEnabled
                        ? 'fill-lilac shadow-[1.5px_1.5px_0_var(--shadow-ink)]'
                        : 'fill-paper'
                    }`}
                  >
                    <Mic className="w-3 h-3 shrink-0" />
                    {t('video.liveAudioToggle')}
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {autoCaptureEnabled && (
                    <span className="px-2 py-0.5 rounded-full border border-current fill-paper text-[10px] font-black">
                      {t('video.watchingCount', { count: autoCapturedCount })}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleQuickCaptureNow}
                    title={t('video.quickCaptureNowTitle')}
                    className="px-2 py-0.5 rounded-lg border-[1.5px] border-current fill-paper hover:bg-[var(--fill-sky)] text-[10.5px] font-black inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Camera className="w-3 h-3 shrink-0" />
                    {t('video.quickCaptureNowBtn')}
                  </button>
                </div>
              </div>

              {(liveTranscripts.length > 0 || transcribingSlice) && (
                <div className="rounded-lg border border-current/50 fill-paper p-2 space-y-1">
                  <div className="flex items-center justify-between gap-1.5 text-[10px] font-black">
                    <span className="inline-flex items-center gap-1">
                      <Mic className="w-3 h-3" />
                      {t('video.liveTranscriptCount', {
                        count: liveTranscripts.length,
                      })}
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
                        {chunking
                          ? t('video.organizing')
                          : t('video.summarizeToNotes')}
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
                {t('video.frameAnalysisTitle')}
              </span>
              {primaryNativeVision ? (
                <span
                  title={t('video.nativeVisionTitle')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current fill-mint text-[10px] font-black"
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  {t('video.nativeVisionBadge')}
                </span>
              ) : dedicatedVisionEnabled ? (
                <span
                  title={t('video.visionSlotTitle')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border-[1.5px] border-current fill-cream text-[10px] font-black"
                >
                  <Eye className="w-3 h-3 shrink-0" />
                  {t('video.visionSlotBadge')}
                </span>
              ) : (
                <span
                  title={t('video.timestampOnlyTitle')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-current/55 fill-paper text-[10px] font-bold opacity-85"
                >
                  {t('video.timestampOnlyBadge')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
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
                placeholder={t('video.frameQuestionPlaceholder')}
                className="flex-1 min-w-[140px] rounded-lg border-[1.5px] border-current fill-paper px-2 py-1 text-xs font-bold focus:outline-none"
              />
              <button
                type="button"
                onClick={handleOpenFrameCircling}
                title={t('video.pauseAndCircleTitle')}
                className="ink-btn fill-cream px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                {t('video.pauseAndCircleBtn')}
              </button>
              <button
                type="button"
                onClick={handleCaptureFrame}
                disabled={streamingCardId === card.id}
                className="ink-btn fill-coral px-2.5 py-1.5 text-xs font-black inline-flex items-center gap-1 shrink-0 disabled:opacity-50 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                {t('video.captureAndAsk')}
              </button>
            </div>

            {(captureFeedback || lastCapture) && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="flex items-center gap-2 min-w-0">
                  {lastCapture?.dataUrl && (
                    <img
                      src={lastCapture.dataUrl}
                      alt={t('video.capturedFrameAlt', {
                        time: lastCapture.timeLabel,
                      })}
                      className="w-14 h-9 object-cover rounded border-[1.5px] border-current shrink-0"
                    />
                  )}
                  <span className="text-[11px] font-bold leading-snug opacity-90 truncate">
                    {captureFeedback}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLastCapture(null);
                    setCaptureFeedback(null);
                  }}
                  title={t('video.dismissLastCaptureTitle')}
                  aria-label={t('video.dismissLastCaptureAria')}
                  className="p-1 rounded border border-current/45 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Timestamped Highlight Focus Notes */}
        <div className="flex flex-col rounded-xl border-2 border-current fill-paper overflow-hidden min-h-[210px]">
          <div className="px-2.5 py-1.5 border-b-2 border-current fill-lilac flex items-center justify-between gap-2">
            <span className="text-xs font-black inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              {t('video.notesHeader')}
            </span>
            <span className="text-[11px] font-black px-1.5 py-0.5 rounded-md border border-current/50 fill-paper">
              {t('video.notesCount', { count: notes.length })}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto ink-scroll p-2 flex flex-col gap-1.5 max-h-[340px]">
            {notes.length === 0 ? (
              <div className="text-center py-6 px-3 text-xs font-bold opacity-75">
                {t('video.notesEmpty')}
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
                    className={`rounded-xl border-2 border-current p-2 transition-colors cursor-pointer text-left ${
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
                          className="px-1.5 py-0.5 rounded border border-current/60 fill-paper hover:bg-[var(--fill-mint)] text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                          title={t('video.askNoteTitle')}
                        >
                          <MessageSquare className="w-2.5 h-2.5" />
                          {t('video.askNoteBtn')}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handlePinNote(note);
                          }}
                          className="px-1.5 py-0.5 rounded border border-current/60 fill-paper hover:bg-[var(--fill-cream)] text-[10px] font-black inline-flex items-center gap-0.5 cursor-pointer"
                          title={t('video.pinNoteTitle')}
                        >
                          <StickyNote className="w-2.5 h-2.5" />
                          {pinnedNoteId === note.id
                            ? t('video.pinnedBtn')
                            : t('video.pinBtn')}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteNote(note);
                          }}
                          className="p-0.5 rounded border border-current/55 fill-paper hover:bg-[var(--fill-coral)] cursor-pointer"
                          title={t('video.deleteNoteTitle')}
                          aria-label={t('video.deleteNoteAria')}
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-black leading-snug mb-0.5">{note.title}</div>
                    <p className="text-[11px] font-medium leading-relaxed opacity-85">
                      {note.summary}
                    </p>
                    {(note.frameAssetId || note.frameDataUrl) && (
                      <VideoFrameThumb
                        pluginId={pluginId}
                        cardId={card.id}
                        note={note}
                        alt={t('video.capturedFrameAlt', {
                          time: note.timeLabel || formatSeconds(note.timestampSec),
                        })}
                        title={t('video.thumbOpenEditorTitle')}
                        circleHint={t('video.thumbCircleHint')}
                        onOpenEditor={(url) => void handleOpenSavedFrameEditor(note, url)}
                      />
                    )}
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
            className="w-full px-2.5 py-1.5 flex items-center justify-between text-xs font-black hover:bg-[var(--bg-muted)] cursor-pointer"
          >
            <span>{t('video.companionNotes')}</span>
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
      {/* Paused Video Frame Circling Modal (Clean Portal — Zero Nested Scrollbox) */}
      {frameEditor &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setFrameEditor(null)}
            style={{ backgroundColor: 'var(--backdrop)' }}
            className="fixed inset-0 z-[62] flex items-center justify-center p-3 sm:p-5"
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className="ink-box fill-paper w-full max-w-3xl flex flex-col overflow-hidden"
            >
              {/* Modal Header */}
              <div className="px-4 py-2.5 border-b-2 border-current fill-cream flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-black inline-flex items-center gap-1.5">
                    <Pencil className="w-4 h-4 shrink-0" />
                    {t('video.frameEditorTitle', {
                      time: frameEditor.timeLabel,
                    })}
                  </div>
                  <div className="text-[11px] font-bold opacity-75 truncate">
                    {t('video.frameEditorHint')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setFrameEditor(null)}
                  aria-label={t('video.frameExitBtn')}
                  className="ink-btn fill-paper p-1.5 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Frozen Frame Wrapped Directly in InkAnnotationOverlay */}
              <div className="p-3 bg-[var(--bg-muted)] flex items-center justify-center">
                <InkAnnotationOverlay
                  defaultDrawMode
                  anchorKind="frame"
                  mediaElRef={frameImgRef}
                  onStrokesChange={setFrameStrokes}
                  enableShortcuts={false}
                  className="w-full max-w-full rounded-xl border-2 border-current overflow-hidden bg-black"
                >
                  <img
                    ref={frameImgRef}
                    src={frameEditor.snapshotUrl}
                    alt={t('video.capturedFrameAlt', {
                      time: frameEditor.timeLabel,
                    })}
                    draggable={false}
                    className="w-full max-h-[58dvh] object-contain block select-none"
                  />
                </InkAnnotationOverlay>
              </div>

              {/* Footer: Optional Save Note + Send Circled Frame to AI */}
              <div className="px-4 py-3 border-t-2 border-current/20 fill-paper flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                  <label className="inline-flex items-center gap-1.5 text-xs font-black cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={saveFrameAsNote}
                      onChange={(e) => setSaveFrameAsNote(e.target.checked)}
                      className="accent-current w-3.5 h-3.5"
                    />
                    {t('video.frameSaveNoteToggle')}
                  </label>
                  {saveFrameAsNote && (
                    <input
                      type="text"
                      value={frameNoteTitle}
                      onChange={(e) => setFrameNoteTitle(e.target.value)}
                      placeholder={t('video.frameNoteTitlePlaceholder')}
                      className="flex-1 min-w-[160px] rounded-lg border-[1.5px] border-current fill-paper px-2.5 py-1 text-xs font-bold focus:outline-none"
                    />
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setFrameEditor(null)}
                    className="ink-btn fill-paper px-3 py-1.5 text-xs font-bold cursor-pointer"
                  >
                    {t('video.frameExitBtn')}
                  </button>
                  <button
                    type="button"
                    disabled={sendingCircledFrame}
                    onClick={() => void handleSendCircledFrameToAi()}
                    className="ink-btn fill-lilac px-3.5 py-1.5 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {sendingCircledFrame ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {t('video.frameSending')}
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        {t('video.frameSendToAiBtn')}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default VideoCompanionSurface;
