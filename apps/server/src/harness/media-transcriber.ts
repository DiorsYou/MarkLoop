import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VaultStore } from '../vault/store.js';

const execFileAsync = promisify(execFile);

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscribeMediaInput {
  audioBuffer?: Buffer;
  audioBase64?: string;
  filename?: string;
  mimeType?: string;
  pluginId?: string;
  refName?: string;
  timestampOffsetSec?: number;
  language?: string;
  fetchImpl?: typeof fetch;
}

export interface TranscribeMediaResult {
  ok: boolean;
  text: string;
  segments: TranscriptSegment[];
  error?: string;
}

const VIDEO_EXTS = new Set(['.mp4', '.avi', '.mkv', '.mov', '.webm']);
const MIME_TO_EXT: Record<string, string> = {
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/m4a': '.m4a',
  'audio/flac': '.flac',
};

function decodeBase64Audio(raw: string): Buffer {
  const trimmed = raw.trim();
  const commaIdx = trimmed.startsWith('data:') ? trimmed.indexOf(',') : -1;
  return Buffer.from(commaIdx >= 0 ? trimmed.slice(commaIdx + 1) : trimmed, 'base64');
}

async function extractAudioWithFfmpeg(inputPath: string, outputMp3Path: string): Promise<void> {
  await execFileAsync(
    'ffmpeg',
    ['-y', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', outputMp3Path],
    { timeout: 90_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  );
}

function normalizeSegments(
  rawSegments: unknown,
  fullText: string,
  offsetSec: number,
): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  if (Array.isArray(rawSegments)) {
    for (const seg of rawSegments) {
      if (!seg || typeof seg !== 'object') continue;
      const obj = seg as { start?: unknown; end?: unknown; text?: unknown };
      const text = typeof obj.text === 'string' ? obj.text.trim() : '';
      if (!text) continue;
      const start = typeof obj.start === 'number' && Number.isFinite(obj.start) ? obj.start : 0;
      const end =
        typeof obj.end === 'number' && Number.isFinite(obj.end) ? obj.end : Math.max(start + 2, start);
      out.push({
        startSec: Math.max(0, Math.round(start + offsetSec)),
        endSec: Math.max(0, Math.round(end + offsetSec)),
        text,
      });
    }
  }
  if (out.length === 0 && fullText.trim()) {
    out.push({
      startSec: Math.max(0, Math.round(offsetSec)),
      endSec: Math.max(0, Math.round(offsetSec + 30)),
      text: fullText.trim(),
    });
  }
  return out;
}

/**
 * Transcribes an audio chunk or local audio/video reference using either:
 * - An OpenAI-compatible `/audio/transcriptions` endpoint (Whisper / Groq / SiliconFlow / Faster-Whisper)
 * - Local `whisper` CLI when `settings.transcription.provider === 'local-whisper'`
 */
export async function transcribeMedia(
  store: VaultStore,
  input: TranscribeMediaInput,
): Promise<TranscribeMediaResult> {
  const settings = store.getSettings();
  const cfg = settings.transcription;
  if (!cfg?.enabled) {
    return {
      ok: false,
      text: '',
      segments: [],
      error: '语音转写（Whisper）尚未启用，请先在「设置 → 模型配置」中开启并填写转写配置。',
    };
  }

  const offsetSec = Number.isFinite(input.timestampOffsetSec)
    ? Math.max(0, Number(input.timestampOffsetSec))
    : 0;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-stt-'));

  try {
    let audioBuffer: Buffer | null = null;
    let audioFilename = input.filename || 'chunk.webm';
    let audioMime = input.mimeType || 'audio/webm';
    let localFilePath: string | null = null;

    if (input.audioBuffer && input.audioBuffer.byteLength > 0) {
      audioBuffer = input.audioBuffer;
      const ext = path.extname(audioFilename) || MIME_TO_EXT[audioMime.split(';')[0].trim()] || '.webm';
      if (!path.extname(audioFilename)) audioFilename = `chunk${ext}`;
    } else if (input.audioBase64?.trim()) {
      audioBuffer = decodeBase64Audio(input.audioBase64);
      const cleanMime = audioMime.split(';')[0].trim().toLowerCase();
      const ext = path.extname(audioFilename) || MIME_TO_EXT[cleanMime] || '.webm';
      if (!path.extname(audioFilename)) audioFilename = `chunk${ext}`;
    } else if (input.pluginId && input.refName) {
      const resolved = store.resolveReferenceFile(input.pluginId, input.refName);
      if (!resolved) {
        return {
          ok: false,
          text: '',
          segments: [],
          error: `未找到参考媒体文件：${input.refName}`,
        };
      }
      const ext = path.extname(resolved.absPath).toLowerCase();
      if (VIDEO_EXTS.has(ext)) {
        const extractedPath = path.join(tmpDir, 'extracted.mp3');
        try {
          await extractAudioWithFfmpeg(resolved.absPath, extractedPath);
        } catch {
          return {
            ok: false,
            text: '',
            segments: [],
            error: '当前环境未安装 ffmpeg 或音轨抽取失败，无法直接转写该视频文件。',
          };
        }
        localFilePath = extractedPath;
        audioBuffer = fs.readFileSync(extractedPath);
        audioFilename = `${path.basename(resolved.name, ext)}.mp3`;
        audioMime = 'audio/mpeg';
      } else {
        localFilePath = resolved.absPath;
        audioBuffer = fs.readFileSync(resolved.absPath);
        audioFilename = path.basename(resolved.name);
        audioMime = ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';
      }
    }

    if (!audioBuffer || audioBuffer.byteLength === 0) {
      return {
        ok: false,
        text: '',
        segments: [],
        error: '缺少可转写的音频内容。',
      };
    }

    // 1. Local Whisper CLI mode
    if (cfg.provider === 'local-whisper') {
      const inputAudioPath = localFilePath ?? path.join(tmpDir, path.basename(audioFilename));
      if (!localFilePath) {
        fs.writeFileSync(inputAudioPath, audioBuffer);
      }
      const modelName = cfg.model?.trim() || 'small';
      const cliArgs = [
        inputAudioPath,
        '--model',
        modelName,
        '--output_format',
        'json',
        '--output_dir',
        tmpDir,
      ];
      if (input.language?.trim()) {
        cliArgs.push('--language', input.language.trim());
      }
      try {
        await execFileAsync('whisper', cliArgs, {
          timeout: 120_000,
          maxBuffer: 8 * 1024 * 1024,
          windowsHide: true,
        });
      } catch (err) {
        return {
          ok: false,
          text: '',
          segments: [],
          error: `本地 whisper 命令执行失败（请确认已安装 openai-whisper）：${err instanceof Error ? err.message : String(err)}`,
        };
      }
      const outJsonName = `${path.basename(inputAudioPath, path.extname(inputAudioPath))}.json`;
      const outJsonPath = path.join(tmpDir, outJsonName);
      if (!fs.existsSync(outJsonPath)) {
        return { ok: false, text: '', segments: [], error: '本地 whisper 未产出 JSON 转写结果。' };
      }
      const parsed = JSON.parse(fs.readFileSync(outJsonPath, 'utf8')) as {
        text?: string;
        segments?: unknown[];
      };
      const text = (parsed.text || '').trim();
      return {
        ok: true,
        text,
        segments: normalizeSegments(parsed.segments, text, offsetSec),
      };
    }

    // 2. OpenAI-compatible `/audio/transcriptions` API
    const apiKey = cfg.apiKey?.trim() || '';
    const baseUrl = (cfg.baseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = cfg.model?.trim() || 'whisper-1';

    if (!apiKey) {
      return {
        ok: false,
        text: '',
        segments: [],
        error: '语音转写服务尚未填写 API Key。',
      };
    }

    const fetchImpl = input.fetchImpl ?? fetch;
    const form = new FormData();
    const blobBytes = new Uint8Array(audioBuffer);
    form.append('file', new Blob([blobBytes], { type: audioMime }), path.basename(audioFilename));
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    if (input.language?.trim()) {
      form.append('language', input.language.trim());
    }

    const res = await fetchImpl(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        ok: false,
        text: '',
        segments: [],
        error: `语音转写接口返回 HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 160)}` : ''}`,
      };
    }

    const rawBody = await res.text();
    try {
      const parsed = JSON.parse(rawBody) as { text?: string; segments?: unknown[] };
      const text = (parsed.text || '').trim();
      return {
        ok: true,
        text,
        segments: normalizeSegments(parsed.segments, text, offsetSec),
      };
    } catch {
      const text = rawBody.trim();
      return {
        ok: true,
        text,
        segments: normalizeSegments([], text, offsetSec),
      };
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
