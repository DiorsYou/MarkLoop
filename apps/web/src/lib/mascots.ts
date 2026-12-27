import type { AccentToken, AppLocale } from '@learning-os/shared';

export type MascotId = 'neon-cat';

export type MascotMood =
  | 'idle'
  | 'thinking'
  | 'celebrate'
  | 'encourage'
  | 'focus_done'
  | 'error';

export interface CustomMascot {
  name: string;
  imageSrc: string;
}

export interface MascotProfile {
  id: MascotId;
  imageSrc: string;
  accent: AccentToken;
  name: Record<AppLocale, string>;
  tagline: Record<AppLocale, string>;
  quotes: Record<AppLocale, Record<MascotMood, string>>;
}

export interface ActiveMascotInfo {
  id: MascotId | 'custom';
  name: string;
  tagline: string;
  imageSrc: string;
  accent: AccentToken;
  isCustom: boolean;
}

export const CUSTOM_MASCOT_STORAGE_KEY = 'markloop:custom-mascot';
export const MAX_CUSTOM_MASCOT_DATAURL_BYTES = 180_000;

export const BUILTIN_MASCOTS: MascotProfile[] = [
  {
    id: 'neon-cat',
    imageSrc: './mascots/neon-cat.webp',
    accent: 'lilac',
    name: { 'zh-CN': '圈圈', en: 'Quanquan' },
    tagline: {
      'zh-CN': '圈圈划划原创伴学小精灵',
      en: 'MarkLoop original study buddy',
    },
    quotes: {
      'zh-CN': {
        idle: '今天圈哪一段？荧光笔已经拧开盖啦～',
        thinking: '翻笔记查资料中，稍等一下下……',
        celebrate: '漂亮！这一步拿捏得稳稳的，盖章奖励！',
        encourage: '卡壳说明正在长脑子，换个比喻再啃一遍！',
        focus_done: '叮！专注时间到，快伸个懒腰喝口水吧～',
        error: '哎呀线路打了个喷嚏，检查下设置再试一次！',
      },
      en: {
        idle: 'What are we circling today? Highlighter is uncapped!',
        thinking: 'Flipping through your cards at warp speed...',
        celebrate: 'Nailed it! That concept is officially locked in!',
        encourage: 'Getting stuck means your brain is leveling up—let us try another angle!',
        focus_done: 'Ding! Focus block complete—stretch and grab some water!',
        error: 'Oops, the wire sneezed. Check settings and try again!',
      },
    },
  },
];

export const MASCOTS = BUILTIN_MASCOTS;

const MASCOT_MAP = new Map<string, MascotProfile>(
  BUILTIN_MASCOTS.map((m) => [m.id, m]),
);

export function isValidMascotId(value: unknown): value is MascotId {
  return typeof value === 'string' && MASCOT_MAP.has(value);
}

export function getBuiltinMascot(id?: string): MascotProfile {
  return (id ? MASCOT_MAP.get(id) : undefined) ?? BUILTIN_MASCOTS[0];
}

export const getMascotById = getBuiltinMascot;

export function loadCustomMascot(): CustomMascot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(CUSTOM_MASCOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const imageSrc = typeof obj.imageSrc === 'string' ? obj.imageSrc.trim() : '';
    if (
      !imageSrc.startsWith('data:image/') ||
      imageSrc.length > MAX_CUSTOM_MASCOT_DATAURL_BYTES
    ) {
      return null;
    }
    return { name: name || 'Custom Pal', imageSrc };
  } catch {
    return null;
  }
}

export function saveCustomMascot(custom: CustomMascot): boolean {
  if (typeof window === 'undefined') return false;
  if (
    !custom.imageSrc.startsWith('data:image/') ||
    custom.imageSrc.length > MAX_CUSTOM_MASCOT_DATAURL_BYTES
  ) {
    return false;
  }
  try {
    localStorage.setItem(
      CUSTOM_MASCOT_STORAGE_KEY,
      JSON.stringify({
        name: custom.name.trim().slice(0, 24) || 'Custom Pal',
        imageSrc: custom.imageSrc,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearCustomMascot(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(CUSTOM_MASCOT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function resolveActiveMascot(
  mascotId: MascotId | string,
  customMascot: CustomMascot | null,
  locale: AppLocale,
): ActiveMascotInfo {
  const builtin = getBuiltinMascot(mascotId);
  if (customMascot && customMascot.imageSrc) {
    return {
      id: 'custom',
      name: customMascot.name || builtin.name[locale],
      tagline: builtin.tagline[locale],
      imageSrc: customMascot.imageSrc,
      accent: builtin.accent,
      isCustom: true,
    };
  }
  return {
    id: builtin.id,
    name: builtin.name[locale],
    tagline: builtin.tagline[locale],
    imageSrc: builtin.imageSrc,
    accent: builtin.accent,
    isCustom: false,
  };
}

export function getMascotQuote(
  mascotId: MascotId | string,
  mood: MascotMood,
  locale: AppLocale,
): string {
  const builtin = getBuiltinMascot(mascotId);
  return builtin.quotes[locale]?.[mood] ?? builtin.quotes['zh-CN'][mood];
}

function encodeTransparentCanvas(
  img: HTMLImageElement,
  maxDim: number,
): string | null {
  const naturalW = Math.max(1, img.naturalWidth || img.width);
  const naturalH = Math.max(1, img.naturalHeight || img.height);
  const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
  const targetW = Math.max(1, Math.round(naturalW * scale));
  const targetH = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Strictly keep alpha transparency: clearRect with zero opaque background fill
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  // Only alpha-preserving formats (WebP -> PNG); never JPEG which destroys transparency
  const candidates: Array<() => string> = [
    () => canvas.toDataURL('image/webp', 0.88),
    () => canvas.toDataURL('image/webp', 0.76),
    () => canvas.toDataURL('image/webp', 0.62),
    () => canvas.toDataURL('image/png'),
  ];

  for (const encode of candidates) {
    const url = encode();
    if (
      (url.startsWith('data:image/webp;base64,') ||
        url.startsWith('data:image/png;base64,')) &&
      url.length <= MAX_CUSTOM_MASCOT_DATAURL_BYTES
    ) {
      return url;
    }
  }
  return null;
}

/**
 * Client-side Canvas resize & compression for custom uploaded mascot image:
 * preserves full aspect ratio + alpha transparency (<= 256px, <= 180 KB WebP/PNG).
 */
export async function processCustomMascotFile(file: File): Promise<string> {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('INVALID_IMAGE_TYPE');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('IMAGE_TOO_LARGE');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('IMAGE_DECODE_FAILED'));
      el.src = objectUrl;
    });

    for (const dim of [256, 192, 144]) {
      const encoded = encodeTransparentCanvas(img, dim);
      if (encoded) return encoded;
    }

    throw new Error('IMAGE_TOO_LARGE');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const resizeCustomMascotImage = processCustomMascotFile;
