import type { AccentToken, AppLocale } from '@learning-os/shared';

export type MascotId =
  | 'neon-cat'
  | 'blue-whale'
  | 'amber-senior'
  | 'ink-dragon'
  | 'astro-rebel'
  | 'jade-scholar'
  | 'moon-scholar'
  | 'local-llama';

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
    name: { 'zh-CN': '小霓猫', en: 'Neon Cat' },
    tagline: { 'zh-CN': '荧光笔战神 · 随时接梗', en: 'Highlighter ace · witty spark' },
    quotes: {
      'zh-CN': {
        idle: '喵～今天圈哪一段？荧光笔已经拧开盖啦！',
        thinking: '爪子高速翻卡片中，别急喵……',
        celebrate: '漂亮！这一步拿捏得死死的，盖章奖励！',
        encourage: '卡壳说明正在长脑子，咱换个比喻再啃一遍！',
        focus_done: '叮！专注时间到，快伸个大懒腰喝口水喵～',
        error: '哎呀线路打了个喷嚏，检查下设置再冲一次！',
      },
      en: {
        idle: 'Meow~ What are we circling today? Highlighter is uncapped!',
        thinking: 'Paws flipping through your cards at warp speed...',
        celebrate: 'Nailed it! That concept is officially locked in!',
        encourage: 'Getting stuck means your brain is leveling up—let us try another angle!',
        focus_done: 'Ding! Focus block complete—stretch those paws and grab water!',
        error: 'Oops, the wire sneezed. Check settings and try again!',
      },
    },
  },
  {
    id: 'blue-whale',
    imageSrc: './mascots/blue-whale.webp',
    accent: 'sky',
    name: { 'zh-CN': '摸鱼鲸', en: 'Blue Whale' },
    tagline: { 'zh-CN': '慢热深潜 · 拒绝焦虑', en: 'Deep dive · zero panic' },
    quotes: {
      'zh-CN': {
        idle: '咕噜咕噜～深呼吸，一次只吞一个小知识点。',
        thinking: '下潜 300 米帮你捞核心公式中……',
        celebrate: '稳稳上岸！这波节奏舒服得很～',
        encourage: '没关系，大鲸鱼也是游三圈才认清洋流的。',
        focus_done: '一轮深潜结束，浮出水面换口气吧！',
        error: '水下信号飘了点，稍微整理一下再潜一次。',
      },
      en: {
        idle: 'Bloop~ Deep breath. One tiny concept at a time.',
        thinking: 'Diving 300 meters to fish out the core insight...',
        celebrate: 'Smooth sailing! That pace feels great.',
        encourage: 'No rush—even whales circle the current twice before mastering it.',
        focus_done: 'Deep dive done! Surface for fresh air.',
        error: 'Signal drifted underwater—give it another try in a moment.',
      },
    },
  },
  {
    id: 'amber-senior',
    imageSrc: './mascots/amber-senior.webp',
    accent: 'cream',
    name: { 'zh-CN': '暖橙学姐', en: 'Amber Senior' },
    tagline: { 'zh-CN': '手账笔记王 · 温柔催学', en: 'Notebook pro · warm coach' },
    quotes: {
      'zh-CN': {
        idle: '来啦？先把今天最想搞懂的那条写进计划吧。',
        thinking: '我帮你把前后几张卡串成一条线，稍等～',
        celebrate: '真棒！这页手账写完回头复习会超顺手。',
        encourage: '别慌，这个坑当年我也踩过，咱们拆成两小步看。',
        focus_done: '这一轮专注很扎实，歇五分钟奖励自己一杯茶！',
        error: '有点小波折，别急，看看提示信息我们一起修好。',
      },
      en: {
        idle: 'Welcome back! Drop your top goal into today’s checklist first.',
        thinking: 'Connecting the dots across your cards—one second...',
        celebrate: 'Lovely work! Future-you will thank you when reviewing this.',
        encourage: 'Don’t sweat it—I tripped on this exact step too. Let’s split it in half.',
        focus_done: 'Solid focus block! Take five minutes for tea and a stretch.',
        error: 'Tiny hiccup—check the message and we’ll sort it right out.',
      },
    },
  },
  {
    id: 'ink-dragon',
    imageSrc: './mascots/ink-dragon.webp',
    accent: 'coral',
    name: { 'zh-CN': '墨小龙', en: 'Ink Dragon' },
    tagline: { 'zh-CN': '硬核攻坚 · 专啃难题', en: 'Boss slayer · tough drills' },
    quotes: {
      'zh-CN': {
        idle: '嗷！今天要攻克哪块硬骨头？放马过来！',
        thinking: '蓄力推演中，马上喷出硬核推导……',
        celebrate: '轰！又拿下一座山头，爽！',
        encourage: '越难的关掉的装备越香，再打一回合就通了！',
        focus_done: '满血通关本轮专注副本！记得存盘喝水！',
        error: '护盾弹了一下，调整配置再发起冲锋！',
      },
      en: {
        idle: 'Roar! Which tough boss concept are we conquering today?',
        thinking: 'Charging first-principles fire breath...',
        celebrate: 'Boom! Another peak conquered!',
        encourage: 'Tougher bosses drop better loot—one more round and it’s yours!',
        focus_done: 'Focus dungeon cleared! Refill your water flask!',
        error: 'Shield bounced—check settings and charge again!',
      },
    },
  },
  {
    id: 'astro-rebel',
    imageSrc: './mascots/astro-rebel.webp',
    accent: 'lilac',
    name: { 'zh-CN': '星际叛逆仔', en: 'Astro Rebel' },
    tagline: { 'zh-CN': '脑洞实验家 · 爱玩 /lab', en: 'Lab hacker · loves /lab' },
    quotes: {
      'zh-CN': {
        idle: '光背概念多无聊，要不要敲个 /lab 做个互动实验？',
        thinking: '轨道计算机嗡嗡运转中……',
        celebrate: '起飞！这个直觉模型建得太帅了！',
        encourage: '重力异常很正常，换个坐标系看它立马变简单。',
        focus_done: '轨道巡航完成！解除头盔放松一下～',
        error: '跃迁引擎打滑了，检查接口参数再点一次火！',
      },
      en: {
        idle: 'Memorizing is dull—wanna type /lab and spin up an interactive widget?',
        thinking: 'Orbital computer humming away...',
        celebrate: 'Liftoff! That mental model is slick!',
        encourage: 'Gravity glitches happen—switch frames of reference and it clicks.',
        focus_done: 'Orbital cruise complete! Pop the helmet and chill.',
        error: 'Warp drive slipped—check your endpoint and reignite!',
      },
    },
  },
  {
    id: 'jade-scholar',
    imageSrc: './mascots/jade-scholar.webp',
    accent: 'mint',
    name: { 'zh-CN': '青玉书生', en: 'Jade Scholar' },
    tagline: { 'zh-CN': '温故知新 · 精读慢悟', en: 'Calm focus · deep reading' },
    quotes: {
      'zh-CN': {
        idle: '展卷清心，今日不妨先温习两张旧卡。',
        thinking: '细品字句，推敲脉络中……',
        celebrate: '善哉！脉络已通，记于手账最妙。',
        encourage: '读书百遍其义自见，暂缓一步细看定义。',
        focus_done: '一炷香功课圆满，起身远眺养养眼吧。',
        error: '墨迹稍滞，稍整片刻再试无妨。',
      },
      en: {
        idle: 'Open the scroll calmly—perhaps review two due cards first.',
        thinking: 'Tracing the thread of logic carefully...',
        celebrate: 'Splendid! Clear structure, cleanly noted.',
        encourage: 'True clarity comes on the second pass—pause and check the core definition.',
        focus_done: 'A serene study session complete. Rest your eyes on the horizon.',
        error: 'A brief pause in the ink—adjust and try once more.',
      },
    },
  },
  {
    id: 'moon-scholar',
    imageSrc: './mascots/moon-scholar.webp',
    accent: 'sky',
    name: { 'zh-CN': '月影书灵', en: 'Moon Scholar' },
    tagline: { 'zh-CN': '夜读伴灯 · 静谧专注', en: 'Night lamp · quiet glow' },
    quotes: {
      'zh-CN': {
        idle: '台灯亮着呢，配点雨声白噪音慢慢读吧。',
        thinking: '借着月光翻阅笔记中……',
        celebrate: '今晚的收获已经悄悄收进星图里啦。',
        encourage: '慢慢来，夜深时反而最适合理顺一个关键问题。',
        focus_done: '一轮静谧专注完成，早点休息也很重要哦。',
        error: '灯影晃了一下，稍等片刻再点亮吧。',
      },
      en: {
        idle: 'Desk lamp is on—pair it with rain ambience and read at ease.',
        thinking: 'Leafing through notes by moonlight...',
        celebrate: 'Tonight’s takeaway is tucked safely into your constellation.',
        encourage: 'Take it slow—quiet hours are best for untangling one knot.',
        focus_done: 'Quiet focus cycle done. Good rest locks memory in too.',
        error: 'The lamp flickered—check your connection and retry.',
      },
    },
  },
  {
    id: 'local-llama',
    imageSrc: './mascots/local-llama.webp',
    accent: 'cream',
    name: { 'zh-CN': '本机羊驼', en: 'Local Llama' },
    tagline: { 'zh-CN': '本地优先 · 离线也稳', en: 'Local-first · offline steady' },
    quotes: {
      'zh-CN': {
        idle: '笔记都在自己硬盘里，离不离线都稳稳的！',
        thinking: '咔嚓咔嚓咀嚼本地索引中……',
        celebrate: '妥妥写入本地 Vault，永远属于你！',
        encourage: '一步一个蹄印，本地沉淀最靠谱！',
        focus_done: '专注打卡成功！羊驼给你点个毛茸茸的赞！',
        error: '连不上远端没关系，离线也能照常圈画记笔记！',
      },
      en: {
        idle: 'Everything stays on your own disk—solid online or offline!',
        thinking: 'Munching through your local library index...',
        celebrate: 'Saved right into your local Vault—yours forever!',
        encourage: 'One steady hoofprint at a time—local notes compound fast!',
        focus_done: 'Focus timer done! Fluffy llama thumbs-up!',
        error: 'Remote hiccup? No problem—sketching & reading still work offline!',
      },
    },
  },
];

const MASCOT_MAP = new Map<MascotId, MascotProfile>(
  BUILTIN_MASCOTS.map((m) => [m.id, m]),
);

export function isValidMascotId(value: unknown): value is MascotId {
  return typeof value === 'string' && MASCOT_MAP.has(value as MascotId);
}

export function getBuiltinMascot(id: MascotId): MascotProfile {
  return MASCOT_MAP.get(id) ?? BUILTIN_MASCOTS[0];
}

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
  mascotId: MascotId,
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
  mascotId: MascotId,
  mood: MascotMood,
  locale: AppLocale,
): string {
  const builtin = getBuiltinMascot(mascotId);
  return builtin.quotes[locale]?.[mood] ?? builtin.quotes['zh-CN'][mood];
}

/**
 * Client-side Canvas resize & compression for custom uploaded mascot image:
 * crops centered square <= 256x256 and encodes as WebP/PNG <= 180 KB dataUrl.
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

    const maxSize = 256;
    const minDim = Math.max(1, Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const sx = Math.floor(((img.naturalWidth || img.width) - minDim) / 2);
    const sy = Math.floor(((img.naturalHeight || img.height) - minDim) / 2);
    const targetDim = Math.min(maxSize, minDim);

    const canvas = document.createElement('canvas');
    canvas.width = targetDim;
    canvas.height = targetDim;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('CANVAS_UNAVAILABLE');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, targetDim, targetDim);

    const candidates: Array<() => string> = [
      () => canvas.toDataURL('image/webp', 0.86),
      () => canvas.toDataURL('image/webp', 0.72),
      () => canvas.toDataURL('image/webp', 0.56),
      () => canvas.toDataURL('image/jpeg', 0.82),
      () => canvas.toDataURL('image/jpeg', 0.65),
      () => canvas.toDataURL('image/png'),
    ];

    for (const encode of candidates) {
      const url = encode();
      if (url.startsWith('data:image/') && url.length <= MAX_CUSTOM_MASCOT_DATAURL_BYTES) {
        return url;
      }
    }

    // Final smaller fallback (160x160) if image was unusually noisy
    const small = document.createElement('canvas');
    small.width = 160;
    small.height = 160;
    const sctx = small.getContext('2d');
    if (sctx) {
      sctx.drawImage(canvas, 0, 0, 160, 160);
      const url = small.toDataURL('image/jpeg', 0.72);
      if (url.startsWith('data:image/') && url.length <= MAX_CUSTOM_MASCOT_DATAURL_BYTES) {
        return url;
      }
    }

    throw new Error('IMAGE_TOO_LARGE');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
