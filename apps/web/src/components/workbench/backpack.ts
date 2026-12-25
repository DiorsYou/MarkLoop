import type { AccentToken, BentoSpan, KnowledgeCard } from '@learning-os/shared';

export interface TacticalFootprint {
  span: BentoSpan;
  w: number;
  h: number;
  label: string;
  area: number;
}

export const TACTICAL_FOOTPRINTS: Record<BentoSpan, TacticalFootprint> = {
  square: { span: 'square', w: 1, h: 1, label: '1×1', area: 1 },
  wide: { span: 'wide', w: 2, h: 1, label: '2×1', area: 2 },
  tall: { span: 'tall', w: 1, h: 2, label: '1×2', area: 2 },
  feature: { span: 'feature', w: 2, h: 2, label: '2×2', area: 4 },
};

const SPAN_CYCLE: BentoSpan[] = ['square', 'wide', 'tall', 'feature'];

export const ACCENT_CYCLE: AccentToken[] = [
  'paper',
  'cream',
  'mint',
  'sky',
  'coral',
  'lilac',
];

export function getFootprint(span: BentoSpan): TacticalFootprint {
  return TACTICAL_FOOTPRINTS[span] ?? TACTICAL_FOOTPRINTS.square;
}

export function cycleBentoSpan(span: BentoSpan): BentoSpan {
  const idx = SPAN_CYCLE.indexOf(span);
  return SPAN_CYCLE[(idx + 1) % SPAN_CYCLE.length];
}

export function rotateBentoSpan(span: BentoSpan): BentoSpan {
  switch (span) {
    case 'wide':
      return 'tall';
    case 'tall':
      return 'wide';
    case 'square':
      return 'wide';
    case 'feature':
      return 'wide';
    default:
      return 'wide';
  }
}

export function cycleCardAccent(accent: AccentToken): AccentToken {
  const idx = ACCENT_CYCLE.indexOf(accent);
  return ACCENT_CYCLE[(idx + 1) % ACCENT_CYCLE.length];
}

export function getTacticalSpanClasses(span: BentoSpan): string {
  switch (span) {
    case 'feature':
      return 'col-span-2 row-span-2';
    case 'wide':
      return 'col-span-2 row-span-1';
    case 'tall':
      return 'col-span-1 row-span-2';
    case 'square':
    default:
      return 'col-span-1 row-span-1';
  }
}

/**
 * Deterministic 2D Bin-Packing (first-fit gap-filling on a `cols`-column tactical grid).
 * - Any card with `pinned === true` stays STRICTLY anchored at its exact current slot index!
 * - Unpinned cards are packed compactly around pinned anchors (2×2 -> 1×2/2×1 -> 1×1),
 *   minimizing empty holes under CSS `grid-flow-dense`.
 */
export function packBackpackCardIds(
  cards: KnowledgeCard[],
  cols = 3
): string[] {
  if (cards.length <= 1) return cards.map((c) => c.id);

  const safeCols = Math.max(2, cols);
  const ordered = [...cards].sort((a, b) => a.order - b.order);

  const pinnedByIndex = new Map<number, KnowledgeCard>();
  const unpinned: KnowledgeCard[] = [];

  ordered.forEach((card, idx) => {
    if (card.pinned) {
      pinnedByIndex.set(idx, card);
    } else {
      unpinned.push(card);
    }
  });

  if (unpinned.length <= 1) {
    return ordered.map((c) => c.id);
  }

  // Sort unpinned candidates by footprint area desc (2x2 -> 1x2/2x1 -> 1x1), preserving original order on ties
  const remaining = [...unpinned].sort((a, b) => {
    const fa = getFootprint(a.bentoSpan);
    const fb = getFootprint(b.bentoSpan);
    if (fb.area !== fa.area) return fb.area - fa.area;
    if (fb.h !== fa.h) return fb.h - fa.h;
    return a.order - b.order;
  });

  const grid: boolean[][] = [];
  const ensureRow = (r: number) => {
    while (grid.length <= r) {
      grid.push(new Array<boolean>(safeCols).fill(false));
    }
  };

  const canPlace = (r: number, c: number, w: number, h: number): boolean => {
    const effW = Math.min(w, safeCols);
    if (c + effW > safeCols) return false;
    for (let dr = 0; dr < h; dr++) {
      ensureRow(r + dr);
      for (let dc = 0; dc < effW; dc++) {
        if (grid[r + dr][c + dc]) return false;
      }
    }
    return true;
  };

  const occupy = (r: number, c: number, w: number, h: number) => {
    const effW = Math.min(w, safeCols);
    for (let dr = 0; dr < h; dr++) {
      ensureRow(r + dr);
      for (let dc = 0; dc < effW; dc++) {
        grid[r + dr][c + dc] = true;
      }
    }
  };

  const placeDense = (w: number, h: number) => {
    for (let r = 0; r < ordered.length * 4 + 16; r++) {
      ensureRow(r);
      for (let c = 0; c < safeCols; c++) {
        if (!grid[r][c] && canPlace(r, c, w, h)) {
          occupy(r, c, w, h);
          return;
        }
      }
    }
  };

  const result: string[] = [];

  for (let slotIdx = 0; slotIdx < ordered.length; slotIdx++) {
    const pinnedCard = pinnedByIndex.get(slotIdx);
    if (pinnedCard) {
      const fp = getFootprint(pinnedCard.bentoSpan);
      placeDense(fp.w, fp.h);
      result.push(pinnedCard.id);
      continue;
    }

    if (remaining.length === 0) break;

    // Find the earliest free (row, col) cell where at least one remaining unpinned card fits
    let pickedIdx = -1;
    let placedRow = -1;
    let placedCol = -1;

    outer: for (let r = 0; r < ordered.length * 4 + 16; r++) {
      ensureRow(r);
      for (let c = 0; c < safeCols; c++) {
        if (grid[r][c]) continue;
        const fit = remaining.findIndex((card) => {
          const fp = getFootprint(card.bentoSpan);
          return canPlace(r, c, fp.w, fp.h);
        });
        if (fit !== -1) {
          pickedIdx = fit;
          placedRow = r;
          placedCol = c;
          break outer;
        }
      }
    }

    if (pickedIdx === -1) {
      pickedIdx = 0;
    }
    const [picked] = remaining.splice(pickedIdx, 1);
    const fp = getFootprint(picked.bentoSpan);
    if (placedRow >= 0 && placedCol >= 0) {
      occupy(placedRow, placedCol, fp.w, fp.h);
    } else {
      placeDense(fp.w, fp.h);
    }
    result.push(picked.id);
  }

  // Append any leftovers defensively
  for (const leftover of remaining) {
    result.push(leftover.id);
  }

  return result;
}

/**
 * Moves an unpinned source card into an unpinned target card's position while keeping
 * EVERY pinned card strictly anchored at its exact original index!
 * Returns null if the move is blocked (e.g. source or target is pinned).
 */
export function reorderByTargetSlot(
  cards: KnowledgeCard[],
  sourceId: string,
  targetId: string
): string[] | null {
  if (sourceId === targetId) return null;

  const ordered = [...cards].sort((a, b) => a.order - b.order);
  const sourceCard = ordered.find((c) => c.id === sourceId);
  const targetCard = ordered.find((c) => c.id === targetId);

  if (!sourceCard || !targetCard) return null;
  if (sourceCard.pinned || targetCard.pinned) return null;

  const unpinnedIds = ordered.filter((c) => !c.pinned).map((c) => c.id);
  const fromIdx = unpinnedIds.indexOf(sourceId);
  const toIdx = unpinnedIds.indexOf(targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return null;

  const nextUnpinned = [...unpinnedIds];
  const [moved] = nextUnpinned.splice(fromIdx, 1);
  nextUnpinned.splice(toIdx, 0, moved);

  let cursor = 0;
  return ordered.map((card) => {
    if (card.pinned) return card.id;
    const nextId = nextUnpinned[cursor];
    cursor += 1;
    return nextId;
  });
}
