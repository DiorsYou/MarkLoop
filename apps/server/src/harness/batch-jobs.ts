import type {
  AppLocale,
  AppSettings,
  BatchJobRecord,
} from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';

export type BatchItemExtractor = (input: {
  store: VaultStore;
  settings: AppSettings;
  pluginId: string;
  refName: string;
  focus?: string;
  maxCards: number;
  locale?: AppLocale;
  signal: AbortSignal;
}) => Promise<{ createdCardIds: string[] }>;

export interface StartBatchExtractInput {
  store: VaultStore;
  settings?: AppSettings;
  pluginId: string;
  refNames?: string[];
  focus?: string;
  maxCardsPerRef?: number;
  locale?: AppLocale;
  itemExtractor?: BatchItemExtractor;
}

const MAX_RECENT_JOBS = 20;

async function defaultBatchItemExtractor(input: {
  store: VaultStore;
  settings: AppSettings;
  pluginId: string;
  refName: string;
  focus?: string;
  maxCards: number;
  locale?: AppLocale;
  signal: AbortSignal;
}): Promise<{ createdCardIds: string[] }> {
  if (input.signal.aborted) {
    return { createdCardIds: [] };
  }
  // Lazy dynamic import avoids static circular dependency: agent-loop -> tools -> batch-jobs
  const { extractCardsFromReferencesWithHarness } = await import('./agent-loop.js');
  const extracted = await extractCardsFromReferencesWithHarness(input.store, input.pluginId, {
    refNames: [input.refName],
    ...(input.focus ? { focusPrompt: input.focus } : {}),
    maxCards: input.maxCards,
  });
  return {
    createdCardIds: extracted.cards.map((c) => c.id),
  };
}

function cloneJobRecord(job: BatchJobRecord): BatchJobRecord {
  return {
    ...job,
    createdCardIds: [...job.createdCardIds],
  };
}

/**
 * In-memory, cancellable background batch card extraction runner.
 * Keeps up to 20 recent jobs, executes per-reference extraction sequentially with AbortSignal
 * checks between items, isolates per-item errors, and preserves all cards created before cancel.
 */
export class BatchJobManager {
  private readonly jobs = new Map<string, BatchJobRecord>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly runningPromises = new Map<string, Promise<BatchJobRecord>>();
  private readonly insertionOrder: string[] = [];

  private pruneOldJobs(): void {
    if (this.jobs.size <= MAX_RECENT_JOBS) return;
    const removable = Array.from(this.jobs.values())
      .filter((j) => j.status !== 'running')
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));

    for (const candidate of removable) {
      if (this.jobs.size <= MAX_RECENT_JOBS) break;
      this.jobs.delete(candidate.id);
      const idx = this.insertionOrder.indexOf(candidate.id);
      if (idx >= 0) this.insertionOrder.splice(idx, 1);
    }
  }

  listJobs(pluginId?: string): BatchJobRecord[] {
    const cleanPluginId = pluginId?.trim();
    const ordered: BatchJobRecord[] = [];
    for (let i = this.insertionOrder.length - 1; i >= 0; i--) {
      const job = this.jobs.get(this.insertionOrder[i]);
      if (!job) continue;
      if (cleanPluginId && job.pluginId !== cleanPluginId) continue;
      ordered.push(cloneJobRecord(job));
    }
    return ordered;
  }

  getJob(jobId: string): BatchJobRecord | null {
    const job = this.jobs.get(jobId);
    return job ? cloneJobRecord(job) : null;
  }

  async waitForJob(jobId: string): Promise<BatchJobRecord | null> {
    const pending = this.runningPromises.get(jobId);
    if (pending) {
      await pending;
    }
    return this.getJob(jobId);
  }

  cancelJob(jobId: string): BatchJobRecord | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;

    if (job.status === 'running') {
      job.status = 'cancelled';
      job.currentItem = undefined;
      job.updatedAt = new Date().toISOString();
      const ctrl = this.controllers.get(jobId);
      if (ctrl && !ctrl.signal.aborted) {
        ctrl.abort();
      }
      this.controllers.delete(jobId);
    }

    return cloneJobRecord(job);
  }

  clear(): void {
    for (const ctrl of this.controllers.values()) {
      if (!ctrl.signal.aborted) ctrl.abort();
    }
    this.controllers.clear();
    this.runningPromises.clear();
    this.jobs.clear();
    this.insertionOrder.length = 0;
  }

  startBatchExtract(input: StartBatchExtractInput): BatchJobRecord {
    const plugin = input.store.getPlugin(input.pluginId);
    if (!plugin) {
      throw new Error(`Plugin not found: ${input.pluginId}`);
    }

    const allRefs = input.store.listReferences(input.pluginId);
    let targetRefs: string[];
    if (input.refNames && input.refNames.length > 0) {
      const availableSet = new Set(allRefs.map((r) => r.name));
      const requested = Array.from(
        new Set(input.refNames.map((n) => n.trim()).filter((n) => availableSet.has(n))),
      );
      targetRefs = requested;
    } else {
      const enabledRefs = allRefs.filter((r) => r.enabled !== false).map((r) => r.name);
      targetRefs = enabledRefs.length > 0 ? enabledRefs : allRefs.map((r) => r.name);
    }

    if (targetRefs.length === 0) {
      throw new Error('未找到可批量提炼的参考资料，请先上传、挂载或导入参考资料。');
    }

    const maxCardsPerRef = Math.max(1, Math.min(5, Math.floor(input.maxCardsPerRef ?? 2)));
    const focus = input.focus?.trim() || undefined;
    const settings = input.settings ?? input.store.getSettings();
    const locale: AppLocale = input.locale ?? input.store.getPreferences().locale ?? 'zh-CN';
    const extractor = input.itemExtractor ?? defaultBatchItemExtractor;

    const now = new Date().toISOString();
    const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const job: BatchJobRecord = {
      id: jobId,
      pluginId: input.pluginId,
      title: focus
        ? locale === 'en'
          ? `Batch Extract: ${focus.slice(0, 42)}`
          : `批量提炼：${focus.slice(0, 36)}`
        : locale === 'en'
          ? `Batch Extract (${targetRefs.length} sources)`
          : `批量提炼 ${targetRefs.length} 份参考资料`,
      status: 'running',
      totalItems: targetRefs.length,
      completedItems: 0,
      currentItem: targetRefs[0],
      createdCardIds: [],
      createdAt: now,
      updatedAt: now,
    };

    const controller = new AbortController();
    this.jobs.set(jobId, job);
    this.insertionOrder.push(jobId);
    this.controllers.set(jobId, controller);
    this.pruneOldJobs();

    const isCancelled = (): boolean =>
      controller.signal.aborted || job.status === 'cancelled';

    const runPromise = (async (): Promise<BatchJobRecord> => {
      const itemErrors: string[] = [];
      try {
        for (const refName of targetRefs) {
          if (isCancelled()) {
            break;
          }

          job.currentItem = refName;
          job.updatedAt = new Date().toISOString();

          try {
            const itemRes = await extractor({
              store: input.store,
              settings,
              pluginId: input.pluginId,
              refName,
              focus,
              maxCards: maxCardsPerRef,
              locale,
              signal: controller.signal,
            });

            if (itemRes?.createdCardIds?.length) {
              job.createdCardIds.push(...itemRes.createdCardIds);
            }

            if (isCancelled()) {
              break;
            }

            job.completedItems += 1;
            job.updatedAt = new Date().toISOString();
          } catch (err) {
            if (isCancelled()) {
              break;
            }
            const errMsg = err instanceof Error ? err.message : String(err);
            itemErrors.push(`${refName}: ${errMsg}`);
            job.completedItems += 1;
            job.error = itemErrors.slice(-3).join(' | ');
            job.updatedAt = new Date().toISOString();
          }
        }
      } finally {
        this.controllers.delete(jobId);
        this.runningPromises.delete(jobId);
        job.currentItem = undefined;

        if (isCancelled()) {
          job.status = 'cancelled';
        } else if (itemErrors.length >= targetRefs.length && job.createdCardIds.length === 0) {
          job.status = 'failed';
        } else {
          job.status = 'completed';
        }
        job.updatedAt = new Date().toISOString();
      }
      return cloneJobRecord(job);
    })();

    this.runningPromises.set(jobId, runPromise);
    return cloneJobRecord(job);
  }
}

export const batchJobManager = new BatchJobManager();
