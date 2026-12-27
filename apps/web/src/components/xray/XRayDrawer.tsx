import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Activity, Cpu, Database, Layers, ShieldAlert, Sparkles, X } from 'lucide-react';
import type { AppLocale, HarnessTraceEvent } from '@learning-os/shared';
import { useOsI18n } from '../../lib/i18n';
import { useOSStore } from '../../store/useOSStore';

function traceMeta(type: HarnessTraceEvent['type']): { label: string; fill: string } {
  switch (type) {
    case 'loop_start':
      return { label: 'LOOP', fill: 'fill-sky' };
    case 'context_built':
      return { label: 'CONTEXT', fill: 'fill-cream' };
    case 'compaction':
      return { label: 'COMPACT', fill: 'fill-coral' };
    case 'tool_call':
      return { label: 'TOOL CALL', fill: 'fill-lilac' };
    case 'permission_gate':
      return { label: 'GATE', fill: 'fill-coral' };
    case 'tool_proposal':
      return { label: 'PROPOSAL', fill: 'fill-cream' };
    case 'tool_result':
      return { label: 'TOOL OK', fill: 'fill-mint' };
    case 'vision_bridge':
      return { label: 'VISION', fill: 'fill-lilac' };
    case 'llm_done':
      return { label: 'DONE', fill: 'fill-mint' };
    case 'error':
      return { label: 'ERROR', fill: 'fill-coral' };
    default:
      return { label: type, fill: 'fill-paper' };
  }
}

function formatClock(iso: string, locale: AppLocale): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString(locale === 'en' ? 'en-US' : 'zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 10_000) {
    return `${Math.round(n / 1_000)}K`;
  }
  return n.toLocaleString();
}

export function XRayDrawer() {
  const { locale, t } = useOsI18n();
  const xrayOpen = useOSStore((s) => s.xrayOpen);
  const setXrayOpen = useOSStore((s) => s.setXrayOpen);
  const settings = useOSStore((s) => s.settings);
  const contextBudget = useOSStore((s) => s.contextBudget);
  const traces = useOSStore((s) => s.traces);

  useEffect(() => {
    if (!xrayOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setXrayOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [xrayOpen, setXrayOpen]);

  const effectiveMaxTokens = Math.max(
    1,
    settings?.maxContextTokens ?? contextBudget?.maxTokens ?? 128_000,
  );
  const compactionThresholdPct =
    typeof settings?.compactionThresholdPct === 'number'
      ? Math.min(98, Math.max(2, Math.round(settings.compactionThresholdPct)))
      : 75;
  const totalUsed = contextBudget
    ? contextBudget.systemTokens +
      contextBudget.cardTokens +
      contextBudget.compareTokens +
      contextBudget.historyTokens
    : 0;
  const liveUsagePct = contextBudget
    ? Number(Math.min(100, (contextBudget.totalTokens / effectiveMaxTokens) * 100).toFixed(1))
    : 0;
  const barDenominator = Math.max(effectiveMaxTokens, totalUsed, 1);
  const pctOf = (n: number) => `${Math.min(100, (n / barDenominator) * 100)}%`;
  const thresholdMarkerLeft = Math.min(98, Math.max(2, compactionThresholdPct));

  return (
    <AnimatePresence>
      {xrayOpen && (
        <>
          <motion.div
            key="xray-backdrop"
            data-no-ai-context="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setXrayOpen(false)}
            className="fixed inset-0 z-40"
            style={{ backgroundColor: 'var(--backdrop)' }}
          />
          <motion.aside
            key="xray-panel"
            data-no-ai-context="true"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 390, damping: 34 }}
            className="fixed inset-y-0 right-0 z-50 w-full max-w-md sketch-paper border-l-[3px] border-[var(--ink)] flex flex-col shadow-[-6px_0_0_var(--shadow-ink)]"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--ink)] bg-[var(--bg-surface)] px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl border-2 border-[var(--ink)] fill-sky">
                  <Activity className="w-4 h-4 stroke-[2.5]" />
                </span>
                <div>
                  <h2 className="text-base font-black tracking-tight">
                    {t('xray.title')}
                  </h2>
                  <p className="text-[11px] font-bold text-[var(--ink-soft)]">
                    {t('xray.subtitle')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setXrayOpen(false)}
                aria-label={t('xray.closeAria')}
                className="ink-btn p-1.5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 flex flex-col gap-3 p-3 overflow-hidden">
              {/* Live Context Budget Card */}
              <div className="ink-box p-3 shrink-0 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-4 h-4 stroke-[2.5]" />
                    <h3 className="text-sm font-black">{t('xray.budgetTitle')}</h3>
                  </div>
                  <span
                    data-testid="xray-budget-badge"
                    title={`${(contextBudget?.totalTokens ?? 0).toLocaleString()} / ${effectiveMaxTokens.toLocaleString()} tokens`}
                    className="rounded-md border-[1.5px] border-[var(--ink)] fill-cream px-2 py-0.5 text-xs font-black"
                  >
                    {contextBudget
                      ? `${liveUsagePct.toFixed(1)}% · ${contextBudget.totalTokens.toLocaleString()} / ${formatTokenCount(effectiveMaxTokens)} tok`
                      : `0 / ${formatTokenCount(effectiveMaxTokens)} tok`}
                  </span>
                </div>

                {/* True Capacity Stacked Bar + Configured Compaction Threshold Marker */}
                <div
                  data-testid="xray-budget-bar"
                  className="relative h-5 w-full overflow-hidden rounded-lg border-2 border-[var(--ink)] bg-[var(--bg-muted)] flex"
                >
                  {contextBudget && (
                    <>
                      {contextBudget.systemTokens > 0 && (
                        <div
                          data-segment="system"
                          style={{ width: pctOf(contextBudget.systemTokens), minWidth: '3px' }}
                          className="h-full bg-[#7CC4FA] border-r border-[var(--ink)]/50 transition-all"
                          title={`System: ${contextBudget.systemTokens.toLocaleString()} tokens`}
                        />
                      )}
                      {contextBudget.cardTokens > 0 && (
                        <div
                          data-segment="card"
                          style={{ width: pctOf(contextBudget.cardTokens), minWidth: '3px' }}
                          className="h-full bg-[#FFE77A] border-r border-[var(--ink)]/50 transition-all"
                          title={`Card: ${contextBudget.cardTokens.toLocaleString()} tokens`}
                        />
                      )}
                      {contextBudget.compareTokens > 0 && (
                        <div
                          data-segment="compare"
                          style={{ width: pctOf(contextBudget.compareTokens), minWidth: '3px' }}
                          className="h-full bg-[#FFA896] border-r border-[var(--ink)]/50 transition-all"
                          title={`Compare: ${contextBudget.compareTokens.toLocaleString()} tokens`}
                        />
                      )}
                      {contextBudget.historyTokens > 0 && (
                        <div
                          data-segment="history"
                          style={{ width: pctOf(contextBudget.historyTokens), minWidth: '3px' }}
                          className="h-full bg-[#C9B6FB] border-r border-[var(--ink)]/40 transition-all"
                          title={`History: ${contextBudget.historyTokens.toLocaleString()} tokens`}
                        />
                      )}
                    </>
                  )}
                  <div
                    data-testid="xray-compaction-marker"
                    style={{ left: `${thresholdMarkerLeft}%` }}
                    title={t('xray.compactionThresholdTooltip', { pct: compactionThresholdPct })}
                    aria-label={t('xray.compactionThresholdTooltip', { pct: compactionThresholdPct })}
                    className="absolute inset-y-0 w-[2px] -ml-[1px] bg-[var(--em-red)] z-10"
                  />
                </div>

                {contextBudget ? (
                  <>
                    {/* Token Legend */}
                    <div className="grid grid-cols-4 gap-1.5 text-[11px] font-extrabold">
                      <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-1">
                        <div className="flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm border border-[var(--ink)] bg-[#7CC4FA]" />
                          <span>System</span>
                        </div>
                        <p className="mt-0.5 font-black">{contextBudget.systemTokens}</p>
                      </div>
                      <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-1">
                        <div className="flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm border border-[var(--ink)] bg-[#FFE77A]" />
                          <span>Card</span>
                        </div>
                        <p className="mt-0.5 font-black">{contextBudget.cardTokens}</p>
                      </div>
                      <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-1">
                        <div className="flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm border border-[var(--ink)] bg-[#FFA896]" />
                          <span>Compare</span>
                        </div>
                        <p className="mt-0.5 font-black">{contextBudget.compareTokens}</p>
                      </div>
                      <div className="rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-1">
                        <div className="flex items-center gap-1">
                          <span className="h-2.5 w-2.5 rounded-sm border border-[var(--ink)] bg-[#C9B6FB]" />
                          <span>History</span>
                        </div>
                        <p className="mt-0.5 font-black">{contextBudget.historyTokens}</p>
                      </div>
                    </div>

                    {/* Cache Prefix + Compaction Status Pills */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black ${
                          contextBudget.cachePrefixStable ? 'fill-mint' : 'fill-cream'
                        }`}
                      >
                        <Database className="w-3 h-3" />
                        {contextBudget.cachePrefixStable
                          ? t('xray.cacheStable')
                          : t('xray.cacheChanged')}
                      </span>
                      <span
                        data-testid="xray-compaction-pill"
                        className={`inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] px-2 py-0.5 text-[11px] font-black ${
                          contextBudget.compacted ? 'fill-coral' : 'bg-[var(--bg-muted)]'
                        }`}
                      >
                        {contextBudget.compacted ? (
                          <ShieldAlert className="w-3 h-3" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        {contextBudget.compacted
                          ? t('xray.compactedPct', { pct: compactionThresholdPct })
                          : t('xray.compactionStandbyPct', { pct: compactionThresholdPct })}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-testid="xray-compaction-pill"
                        className="inline-flex items-center gap-1 rounded-lg border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-2 py-0.5 text-[11px] font-black"
                      >
                        <Sparkles className="w-3 h-3" />
                        {t('xray.compactionStandbyPct', { pct: compactionThresholdPct })}
                      </span>
                    </div>
                    <div className="rounded-xl border-2 border-dashed border-[var(--ink-muted)] p-3 text-xs font-bold text-[var(--ink-soft)]">
                      {t('xray.emptyBudgetHint')}
                    </div>
                  </>
                )}
              </div>

              {/* Live Harness Traces Timeline */}
              <div className="ink-box flex-1 min-h-0 flex flex-col p-3 gap-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Cpu className="w-4 h-4 stroke-[2.5]" />
                    <h3 className="text-sm font-black">{t('xray.traceTitle')}</h3>
                  </div>
                  <span className="rounded-md border-[1.5px] border-[var(--ink)] bg-[var(--bg-muted)] px-1.5 py-0.5 text-[11px] font-black">
                    {t('xray.eventCount', { count: traces.length })}
                  </span>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto ink-scroll space-y-2 pr-0.5">
                  {traces.length === 0 ? (
                    <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-[var(--ink-muted)] py-10 text-center px-3">
                      <p className="text-xs font-black">{t('xray.emptyTraceTitle')}</p>
                      <p className="mt-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                        {t('xray.emptyTraceHint')}
                      </p>
                    </div>
                  ) : (
                    [...traces].reverse().map((ev) => {
                      const meta = traceMeta(ev.type);
                      return (
                        <div
                          key={ev.id}
                          className="rounded-xl border-2 border-[var(--ink)] bg-[var(--bg-surface)] p-2.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`rounded-md border-[1.5px] border-[var(--ink)] px-1.5 py-0.5 text-[10px] font-black ${meta.fill}`}
                            >
                              {meta.label}
                            </span>
                            <span className="font-mono text-[10.5px] font-bold text-[var(--ink-muted)]">
                              {formatClock(ev.timestamp, locale)}
                            </span>
                          </div>
                          <p className="font-extrabold leading-snug break-words">{ev.summary}</p>
                          {ev.detail && Object.keys(ev.detail).length > 0 && (
                            <details className="pt-0.5">
                              <summary className="cursor-pointer text-[11px] font-bold text-[var(--ink-muted)] hover:text-[var(--ink)]">
                                {t('xray.viewDetails')}
                              </summary>
                              <pre className="mt-1 overflow-x-auto rounded-lg border border-[var(--ink)] bg-[var(--bg-muted)] p-2 text-[10.5px] font-mono leading-relaxed">
                                {JSON.stringify(ev.detail, null, 2)}
                              </pre>
                            </details>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

export default XRayDrawer;
