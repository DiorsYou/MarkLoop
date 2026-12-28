import type { FSRSCardState } from './index.js';

export type FSRSRating = 1 | 2 | 3 | 4;

export const FSRSState = {
  New: 0,
  Learning: 1,
  Review: 2,
  Relearning: 3,
} as const;

// FSRS v4.5 default 19 parameters (matching ts-fsrs v4.5 defaults)
const W = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
] as const;

const DECAY = -0.5;
const FACTOR = 19 / 81;
const REQUEST_RETENTION = 0.9;
const MAXIMUM_INTERVAL = 36500;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round8(value: number): number {
  return Math.round(value * 1e8) / 1e8;
}

function initStability(rating: FSRSRating): number {
  return Math.max(W[rating - 1], 0.1);
}

function initDifficulty(rating: FSRSRating): number {
  return clamp(W[4] - Math.exp(W[5] * (rating - 1)) + 1, 1, 10);
}

function linearDamping(deltaD: number, oldD: number): number {
  return (deltaD * (10 - oldD)) / 9;
}

function meanReversion(init: number, current: number): number {
  return W[7] * init + (1 - W[7]) * current;
}

function nextDifficulty(d: number, rating: FSRSRating): number {
  const deltaD = -W[6] * (rating - 3);
  const nextD = d + linearDamping(deltaD, d);
  return clamp(meanReversion(initDifficulty(4), nextD), 1, 10);
}

function forgettingCurve(elapsedDays: number, stability: number): number {
  const safeS = Math.max(stability, 0.01);
  return Math.pow(1 + (FACTOR * Math.max(0, elapsedDays)) / safeS, DECAY);
}

function nextInterval(stability: number): number {
  const raw = (stability / FACTOR) * (Math.pow(REQUEST_RETENTION, 1 / DECAY) - 1);
  return clamp(Math.round(raw), 1, MAXIMUM_INTERVAL);
}

function shortTermStability(stability: number, rating: FSRSRating): number {
  const safeS = Math.max(stability, 0.01);
  return Math.max(safeS * Math.exp(W[17] * (rating - 3 + W[18])), 0.01);
}

function nextRecallStability(
  d: number,
  s: number,
  r: number,
  rating: 2 | 3 | 4,
): number {
  const safeS = Math.max(s, 0.01);
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  return Math.max(
    safeS *
      (Math.exp(W[8]) *
        (11 - d) *
        Math.pow(safeS, -W[9]) *
        (Math.exp(W[10] * (1 - r)) - 1) *
        hardPenalty *
        easyBonus +
        1),
    0.01,
  );
}

function nextForgetStability(d: number, s: number, r: number): number {
  const safeS = Math.max(s, 0.01);
  const forgetS =
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(safeS + 1, W[13]) - 1) *
    Math.exp(W[14] * (1 - r));
  return Math.max(Math.min(forgetS, safeS), 0.01);
}

function addMinutes(now: Date, minutes: number): Date {
  return new Date(now.getTime() + minutes * MINUTE_MS);
}

function addDays(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

export function createInitialFsrsState(now = new Date()): FSRSCardState {
  return {
    due: now.toISOString(),
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    state: FSRSState.New,
  };
}

/**
 * Pure runtime-agnostic FSRS v4.5 compatible card scheduler.
 * Supports ratings: 1 (Again), 2 (Hard), 3 (Good), 4 (Easy).
 */
export function scheduleFsrsReview(
  current: FSRSCardState,
  rating: FSRSRating,
  now = new Date(),
): FSRSCardState {
  if (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4) {
    throw new Error(`Invalid FSRS rating: ${String(rating)}`);
  }

  const nowIso = now.toISOString();
  const prevState = Number.isFinite(current.state) ? current.state : FSRSState.New;
  const prevReps = Number.isFinite(current.reps) && current.reps >= 0 ? Math.floor(current.reps) : 0;
  const prevLapses =
    Number.isFinite(current.lapses) && current.lapses >= 0 ? Math.floor(current.lapses) : 0;

  let elapsedDays = 0;
  if (prevState !== FSRSState.New && current.lastReview) {
    const lastMs = Date.parse(current.lastReview);
    if (Number.isFinite(lastMs)) {
      elapsedDays = Math.max(0, Math.floor((now.getTime() - lastMs) / DAY_MS));
    }
  }

  // Case 1: New card
  if (prevState === FSRSState.New) {
    const s = initStability(rating);
    const d = initDifficulty(rating);
    const reps = prevReps + 1;

    if (rating === 1) {
      return {
        due: addMinutes(now, 1).toISOString(),
        stability: round8(s),
        difficulty: round8(d),
        elapsedDays: 0,
        scheduledDays: 0,
        reps,
        lapses: prevLapses,
        state: FSRSState.Learning,
        lastReview: nowIso,
      };
    }
    if (rating === 2) {
      return {
        due: addMinutes(now, 5).toISOString(),
        stability: round8(s),
        difficulty: round8(d),
        elapsedDays: 0,
        scheduledDays: 0,
        reps,
        lapses: prevLapses,
        state: FSRSState.Learning,
        lastReview: nowIso,
      };
    }
    if (rating === 3) {
      return {
        due: addMinutes(now, 10).toISOString(),
        stability: round8(s),
        difficulty: round8(d),
        elapsedDays: 0,
        scheduledDays: 0,
        reps,
        lapses: prevLapses,
        state: FSRSState.Learning,
        lastReview: nowIso,
      };
    }

    const easyInterval = nextInterval(s);
    return {
      due: addDays(now, easyInterval).toISOString(),
      stability: round8(s),
      difficulty: round8(d),
      elapsedDays: 0,
      scheduledDays: easyInterval,
      reps,
      lapses: prevLapses,
      state: FSRSState.Review,
      lastReview: nowIso,
    };
  }

  const prevS =
    Number.isFinite(current.stability) && current.stability > 0
      ? current.stability
      : initStability(3);
  const prevD =
    Number.isFinite(current.difficulty) && current.difficulty > 0
      ? clamp(current.difficulty, 1, 10)
      : initDifficulty(3);
  const reps = prevReps + 1;

  // Case 2: Learning or Relearning card
  if (prevState === FSRSState.Learning || prevState === FSRSState.Relearning) {
    const d = nextDifficulty(prevD, rating);
    const s = shortTermStability(prevS, rating);

    if (rating === 1) {
      return {
        due: addMinutes(now, 5).toISOString(),
        stability: round8(s),
        difficulty: round8(d),
        elapsedDays,
        scheduledDays: 0,
        reps,
        lapses: prevLapses,
        state: prevState,
        lastReview: nowIso,
      };
    }
    if (rating === 2) {
      return {
        due: addMinutes(now, 10).toISOString(),
        stability: round8(s),
        difficulty: round8(d),
        elapsedDays,
        scheduledDays: 0,
        reps,
        lapses: prevLapses,
        state: prevState,
        lastReview: nowIso,
      };
    }
    if (rating === 3) {
      const goodInterval = nextInterval(s);
      return {
        due: addDays(now, goodInterval).toISOString(),
        stability: round8(s),
        difficulty: round8(d),
        elapsedDays,
        scheduledDays: goodInterval,
        reps,
        lapses: prevLapses,
        state: FSRSState.Review,
        lastReview: nowIso,
      };
    }

    const goodS = shortTermStability(prevS, 3);
    const goodInterval = nextInterval(goodS);
    const easyInterval = Math.max(nextInterval(s), goodInterval + 1);
    return {
      due: addDays(now, easyInterval).toISOString(),
      stability: round8(s),
      difficulty: round8(d),
      elapsedDays,
      scheduledDays: easyInterval,
      reps,
      lapses: prevLapses,
      state: FSRSState.Review,
      lastReview: nowIso,
    };
  }

  // Case 3: Review card
  const retrievability = forgettingCurve(elapsedDays, prevS);
  const d = nextDifficulty(prevD, rating);

  if (rating === 1) {
    const s =
      elapsedDays < 1
        ? Math.min(prevS, shortTermStability(prevS, 1))
        : nextForgetStability(prevD, prevS, retrievability);
    return {
      due: addMinutes(now, 5).toISOString(),
      stability: round8(s),
      difficulty: round8(d),
      elapsedDays,
      scheduledDays: 0,
      reps,
      lapses: prevLapses + 1,
      state: FSRSState.Relearning,
      lastReview: nowIso,
    };
  }

  const calcReviewS = (rRating: 2 | 3 | 4): number =>
    elapsedDays < 1
      ? shortTermStability(prevS, rRating)
      : nextRecallStability(prevD, prevS, retrievability, rRating);

  const sHard = calcReviewS(2);
  const sGood = calcReviewS(3);
  const sEasy = calcReviewS(4);

  let hardInterval = nextInterval(sHard);
  let goodInterval = nextInterval(sGood);
  hardInterval = Math.min(hardInterval, goodInterval);
  goodInterval = Math.max(goodInterval, hardInterval + 1);
  const easyInterval = Math.max(nextInterval(sEasy), goodInterval + 1);

  if (rating === 2) {
    return {
      due: addDays(now, hardInterval).toISOString(),
      stability: round8(sHard),
      difficulty: round8(d),
      elapsedDays,
      scheduledDays: hardInterval,
      reps,
      lapses: prevLapses,
      state: FSRSState.Review,
      lastReview: nowIso,
    };
  }

  if (rating === 3) {
    return {
      due: addDays(now, goodInterval).toISOString(),
      stability: round8(sGood),
      difficulty: round8(d),
      elapsedDays,
      scheduledDays: goodInterval,
      reps,
      lapses: prevLapses,
      state: FSRSState.Review,
      lastReview: nowIso,
    };
  }

  return {
    due: addDays(now, easyInterval).toISOString(),
    stability: round8(sEasy),
    difficulty: round8(d),
    elapsedDays,
    scheduledDays: easyInterval,
    reps,
    lapses: prevLapses,
    state: FSRSState.Review,
    lastReview: nowIso,
  };
}
