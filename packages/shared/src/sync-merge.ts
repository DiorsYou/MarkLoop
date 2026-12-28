import type { InkAnnotationDoc, InkStroke } from './index.js';

export const MAX_ANNOTATION_STROKES = 2000;

function parseIsoMs(iso?: string): number {
  if (!iso || typeof iso !== 'string') return Number.NaN;
  return Date.parse(iso);
}

/**
 * Last-Write-Wins (LWW) comparison: returns true when `incomingIso >= existingIso`
 * or when no valid `existingIso` is present.
 */
export function isIncomingNewerOrEqual(incomingIso?: string, existingIso?: string): boolean {
  const existMs = parseIsoMs(existingIso);
  if (!Number.isFinite(existMs)) return true;
  const incMs = parseIsoMs(incomingIso);
  if (!Number.isFinite(incMs)) return false;
  return incMs >= existMs;
}

/**
 * Tombstone guard: returns true when a deletion tombstone is strictly newer than an incoming upsert.
 */
export function isTombstoneStrictlyNewer(
  tombstoneDeletedAt?: string,
  incomingIso?: string,
): boolean {
  const tombMs = parseIsoMs(tombstoneDeletedAt);
  if (!Number.isFinite(tombMs)) return false;
  const incMs = parseIsoMs(incomingIso);
  if (!Number.isFinite(incMs)) return true;
  return tombMs > incMs;
}

/**
 * Stroke-set union merge by `stroke.id`, preserving deterministic `createdAt` ordering
 * and capping to `maxStrokes` (default 2000) so concurrent multi-device ink never clobbers.
 */
export function mergeInkStrokes(
  existingStrokes: InkStroke[],
  incomingStrokes: InkStroke[],
  maxStrokes = MAX_ANNOTATION_STROKES,
): InkStroke[] {
  const byStrokeId = new Map<string, InkStroke>();

  for (const s of Array.isArray(existingStrokes) ? existingStrokes : []) {
    if (s && typeof s.id === 'string' && Array.isArray(s.points)) {
      byStrokeId.set(s.id, s);
    }
  }

  for (const s of Array.isArray(incomingStrokes) ? incomingStrokes : []) {
    if (s && typeof s.id === 'string' && Array.isArray(s.points) && !byStrokeId.has(s.id)) {
      byStrokeId.set(s.id, s);
    }
  }

  return Array.from(byStrokeId.values())
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
    .slice(-maxStrokes);
}

/**
 * Merges two `InkAnnotationDoc` instances via stroke-set union and LWW `updatedAt`.
 */
export function mergeAnnotationDocs(
  existing: InkAnnotationDoc | null | undefined,
  incoming: InkAnnotationDoc,
  nowIso = new Date().toISOString(),
  maxStrokes = MAX_ANNOTATION_STROKES,
): InkAnnotationDoc {
  const mergedStrokes = mergeInkStrokes(existing?.strokes ?? [], incoming.strokes, maxStrokes);
  const nextUpdatedAt = isIncomingNewerOrEqual(incoming.updatedAt, existing?.updatedAt)
    ? incoming.updatedAt || nowIso
    : existing?.updatedAt || nowIso;

  return {
    targetKey: existing?.targetKey || incoming.targetKey,
    strokes: mergedStrokes,
    updatedAt: nextUpdatedAt,
  };
}
