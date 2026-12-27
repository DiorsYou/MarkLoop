import type { AccentToken, AppLocale } from '@learning-os/shared';

export type StudyStampId =
  | 'first_step'
  | 'streak_3'
  | 'streak_7'
  | 'plan_hunter'
  | 'review_master'
  | 'focus_iron'
  | 'mascot_pal'
  | 'harness_explorer';

export type StudyActivityKind =
  | 'review'
  | 'plan'
  | 'focus'
  | 'card'
  | 'mascot'
  | 'harness';

export interface StudyStampStats {
  streakDays: number;
  lastStudyDate: string | null;
  reviewsCompleted: number;
  plansCompleted: number;
  focusCompleted: number;
  cardsStudied: number;
  unlockedStamps: string[];
}

export interface StudyStampDef {
  id: StudyStampId;
  accent: AccentToken;
  tiltDeg: number;
  title: Record<AppLocale, string>;
  subtitle: Record<AppLocale, string>;
  criteria: Record<AppLocale, string>;
}

export const STUDY_STAMPS_STORAGE_KEY = 'markloop:study-stamps-v1';

export const DEFAULT_STUDY_STAMP_STATS: StudyStampStats = {
  streakDays: 0,
  lastStudyDate: null,
  reviewsCompleted: 0,
  plansCompleted: 0,
  focusCompleted: 0,
  cardsStudied: 0,
  unlockedStamps: [],
};

export const STUDY_STAMP_DEFS: StudyStampDef[] = [
  {
    id: 'first_step',
    accent: 'cream',
    tiltDeg: -4,
    title: { 'zh-CN': '初落墨痕', en: 'First Ink' },
    subtitle: { 'zh-CN': 'START', en: 'START' },
    criteria: {
      'zh-CN': '完成任意 1 次复习、计划、专注或精读',
      en: 'Complete your first review, plan, focus block, or card study',
    },
  },
  {
    id: 'streak_3',
    accent: 'mint',
    tiltDeg: 3,
    title: { 'zh-CN': '三日连印', en: '3-Day Streak' },
    subtitle: { 'zh-CN': '3 DAYS', en: '3 DAYS' },
    criteria: {
      'zh-CN': '连续 3 天留下学习记录',
      en: 'Study 3 consecutive days',
    },
  },
  {
    id: 'streak_7',
    accent: 'coral',
    tiltDeg: -3,
    title: { 'zh-CN': '七日长灯', en: '7-Day Flame' },
    subtitle: { 'zh-CN': '7 DAYS', en: '7 DAYS' },
    criteria: {
      'zh-CN': '连续 7 天坚持打卡学习',
      en: 'Study 7 consecutive days',
    },
  },
  {
    id: 'plan_hunter',
    accent: 'sky',
    tiltDeg: 4,
    title: { 'zh-CN': '清单收割手', en: 'Plan Hunter' },
    subtitle: { 'zh-CN': '5 PLANS', en: '5 PLANS' },
    criteria: {
      'zh-CN': '累计勾选完成 5 项今日计划',
      en: 'Check off 5 study plan tasks',
    },
  },
  {
    id: 'review_master',
    accent: 'lilac',
    tiltDeg: -2,
    title: { 'zh-CN': '记忆稳固章', en: 'Review Master' },
    subtitle: { 'zh-CN': '10 FSRS', en: '10 FSRS' },
    criteria: {
      'zh-CN': '累计完成 10 次 FSRS 间隔复习',
      en: 'Complete 10 FSRS spaced reviews',
    },
  },
  {
    id: 'focus_iron',
    accent: 'cream',
    tiltDeg: 5,
    title: { 'zh-CN': '铁人番茄印', en: 'Iron Focus' },
    subtitle: { 'zh-CN': '3 TIMERS', en: '3 TIMERS' },
    criteria: {
      'zh-CN': '累计完成 3 轮专注倒计时',
      en: 'Finish 3 focus timer blocks',
    },
  },
  {
    id: 'mascot_pal',
    accent: 'mint',
    tiltDeg: -5,
    title: { 'zh-CN': '桌宠结伴', en: 'Desk Buddy' },
    subtitle: { 'zh-CN': 'PAL', en: 'PAL' },
    criteria: {
      'zh-CN': '切换或上传你的专属学习桌宠',
      en: 'Switch or upload your own study mascot',
    },
  },
  {
    id: 'harness_explorer',
    accent: 'sky',
    tiltDeg: 2,
    title: { 'zh-CN': '探索者印记', en: 'Harness Explorer' },
    subtitle: { 'zh-CN': 'AI LAB', en: 'AI LAB' },
    criteria: {
      'zh-CN': '完成 1 次 AI 助教互动问答或指令',
      en: 'Complete an AI tutor or command bar turn',
    },
  },
];

function getLocalDateStamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getYesterdayDateStamp(date = new Date()): string {
  const prev = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
  return getLocalDateStamp(prev);
}

export function loadStudyStampStats(): StudyStampStats {
  if (typeof window === 'undefined') return { ...DEFAULT_STUDY_STAMP_STATS };
  try {
    const raw = localStorage.getItem(STUDY_STAMPS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STUDY_STAMP_STATS };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_STUDY_STAMP_STATS };
    const obj = parsed as Record<string, unknown>;
    return {
      streakDays:
        typeof obj.streakDays === 'number' && obj.streakDays >= 0
          ? Math.floor(obj.streakDays)
          : 0,
      lastStudyDate: typeof obj.lastStudyDate === 'string' ? obj.lastStudyDate : null,
      reviewsCompleted:
        typeof obj.reviewsCompleted === 'number' && obj.reviewsCompleted >= 0
          ? Math.floor(obj.reviewsCompleted)
          : 0,
      plansCompleted:
        typeof obj.plansCompleted === 'number' && obj.plansCompleted >= 0
          ? Math.floor(obj.plansCompleted)
          : 0,
      focusCompleted:
        typeof obj.focusCompleted === 'number' && obj.focusCompleted >= 0
          ? Math.floor(obj.focusCompleted)
          : 0,
      cardsStudied:
        typeof obj.cardsStudied === 'number' && obj.cardsStudied >= 0
          ? Math.floor(obj.cardsStudied)
          : 0,
      unlockedStamps: Array.isArray(obj.unlockedStamps)
        ? obj.unlockedStamps.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return { ...DEFAULT_STUDY_STAMP_STATS };
  }
}

export function saveStudyStampStats(stats: StudyStampStats): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STUDY_STAMPS_STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors
  }
}

export function applyStudyActivity(
  prev: StudyStampStats,
  kind: StudyActivityKind,
  now = new Date(),
): { next: StudyStampStats; newlyUnlocked: StudyStampId[] } {
  const today = getLocalDateStamp(now);
  const yesterday = getYesterdayDateStamp(now);

  let nextStreak = prev.streakDays;
  let nextLastDate = prev.lastStudyDate;
  const countsTowardStreak = kind !== 'mascot';

  if (countsTowardStreak) {
    if (prev.lastStudyDate === today) {
      nextStreak = Math.max(1, prev.streakDays);
    } else if (prev.lastStudyDate === yesterday) {
      nextStreak = Math.max(1, prev.streakDays) + 1;
    } else {
      nextStreak = 1;
    }
    nextLastDate = today;
  }

  const next: StudyStampStats = {
    streakDays: nextStreak,
    lastStudyDate: nextLastDate,
    reviewsCompleted: prev.reviewsCompleted + (kind === 'review' ? 1 : 0),
    plansCompleted: prev.plansCompleted + (kind === 'plan' ? 1 : 0),
    focusCompleted: prev.focusCompleted + (kind === 'focus' ? 1 : 0),
    cardsStudied: prev.cardsStudied + (kind === 'card' ? 1 : 0),
    unlockedStamps: [...prev.unlockedStamps],
  };

  const unlockedSet = new Set(next.unlockedStamps);
  const newlyUnlocked: StudyStampId[] = [];

  const tryUnlock = (id: StudyStampId, condition: boolean) => {
    if (condition && !unlockedSet.has(id)) {
      unlockedSet.add(id);
      next.unlockedStamps.push(id);
      newlyUnlocked.push(id);
    }
  };

  const totalCoreActions =
    next.reviewsCompleted + next.plansCompleted + next.focusCompleted + next.cardsStudied;

  tryUnlock('first_step', totalCoreActions >= 1);
  tryUnlock('streak_3', next.streakDays >= 3);
  tryUnlock('streak_7', next.streakDays >= 7);
  tryUnlock('plan_hunter', next.plansCompleted >= 5);
  tryUnlock('review_master', next.reviewsCompleted >= 10);
  tryUnlock('focus_iron', next.focusCompleted >= 3);
  tryUnlock('mascot_pal', kind === 'mascot');
  tryUnlock('harness_explorer', kind === 'harness');

  return { next, newlyUnlocked };
}

export function getStudyStampDef(id: string): StudyStampDef | undefined {
  return STUDY_STAMP_DEFS.find((s) => s.id === id);
}
