import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type {
  AppSettings,
  ChatMessage,
  ChatSessionSummary,
  ContextBudgetSnapshot,
  HarnessTraceEvent,
  KnowledgeCard,
  KnowledgePluginManifest,
} from '@learning-os/shared';
import { createVaultStore, type VaultStore } from '../src/vault/store.js';
import {
  buildProviderHeaders,
  buildReasoningProviderOptions,
  doesPrimarySupportVision,
  fetchAvailableModels,
  isOpenCodeUrl,
  lookupFallbackModelCapability,
  parseModelsWithCapabilities,
  resolveLanguageModel,
  testEndpointConnection,
} from '../src/llm/router.js';
import {
  ContextEngine,
  buildStableSystemPrefix,
  buildTutorVoiceDirective,
  estimateTokens,
  extractVideoTranscriptWindow,
} from '../src/harness/context-engine.js';
import {
  ExtractorRegistry,
  createDefaultExtractorRegistry,
  extractReferenceFile,
} from '../src/harness/reference-extractor.js';
import {
  ToolRegistry,
  createDefaultToolRegistry,
  createHarnessTools,
} from '../src/harness/tools.js';
import {
  MARKLOOP_INTERACTIVE_LAB_SPEC,
  MARKLOOP_INTERACTIVE_LAB_SPEC_EN,
  SkillRegistry,
  createDefaultSkillRegistry,
  defaultSkillRegistry,
  deleteCustomSkillFile,
  saveCustomSkillFile,
} from '../src/harness/skills.js';
import { validateInteractiveHtml } from '../src/harness/html-validator.js';
import { BatchJobManager, batchJobManager } from '../src/harness/batch-jobs.js';
import {
  LibraryIndex,
} from '../src/harness/library-index.js';
import {
  PendingProposalStore,
  pendingProposalStore,
  scanCustomToolCode,
} from '../src/harness/custom-tools.js';
import {
  recentTraceBuffer,
  redactSensitiveText,
} from '../src/harness/diagnostics.js';
import {
  McpClientManager,
  buildSafeMcpStdioEnv,
  makeMcpQualifiedToolName,
} from '../src/harness/mcp-client.js';
import {
  transcribeMedia,
} from '../src/harness/media-transcriber.js';
import {
  ingestWebSource,
  validatePublicHttpUrl,
} from '../src/harness/web-ingestor.js';
import {
  AGENT_MAX_STEPS,
  OS_HARNESS_MAX_STEPS,
  consumeAiSdkFullStream,
  extractJsonBlock,
  forgePluginWithHarness,
  resolveAgentChatScopeId,
  runAgentLoop,
  runOSHarnessLoop,
  summarizeTranscriptChunks,
} from '../src/harness/agent-loop.js';
import { createApp, startServer } from '../src/index.js';

function makeBaseSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    theme: 'sketch-light',
    primary: {
      provider: 'deepseek',
      apiKey: '',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    },
    reasoner: {
      provider: 'deepseek',
      apiKey: '',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
    },
    vision: {
      enabled: false,
      provider: 'openai-compatible',
      apiKey: '',
      baseUrl: '',
      model: '',
    },
    compactionThresholdPct: 75,
    maxContextTokens: 64000,
    permissionGateEnabled: true,
    ...overrides,
  };
}

function makeFixturePlugin(): KnowledgePluginManifest {
  const now = new Date().toISOString();
  return {
    id: 'plug-test',
    name: '测试插件',
    shortName: '测试',
    tagline: '用于验证 Harness 引擎',
    icon: 'harness',
    accent: 'sky',
    tutorPersona: '系统架构导师',
    systemPrompt: '请简明精准拆解核心机制。',
    createdAt: now,
    updatedAt: now,
  };
}

function makeFixtureCard(overrides: Partial<KnowledgeCard> = {}): KnowledgeCard {
  const now = new Date().toISOString();
  return {
    id: 'card-test-1',
    pluginId: 'plug-test',
    title: 'Context Caching 与预算管理',
    tag: '核心原理',
    bentoSpan: 'feature',
    accent: 'sky',
    estimatedMinutes: 6,
    summary: '保持前缀稳定以命中自动缓存，并在超出阈值时自动折叠历史对话。',
    renderKind: 'markdown',
    content: '# Context Caching\n\n稳定前缀放在最前，动态遥测放在后面，减少重复计算成本。',
    fsrs: {
      due: now,
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      state: 0,
    },
    order: 0,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function parseSseEvents(rawText: string): Array<{ event: string; data: unknown }> {
  const blocks = rawText
    .replace(/\r\n/g, '\n')
    .split('\n\n')
    .filter((b) => b.trim().length > 0);
  const events: Array<{ event: string; data: unknown }> = [];
  for (const block of blocks) {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      if (line.startsWith('data:')) {
        const val = line.slice(5);
        dataLines.push(val.startsWith(' ') ? val.slice(1) : val);
      }
    }
    if (dataLines.length === 0) continue;
    const joined = dataLines.join('\n');
    try {
      events.push({ event: eventName, data: JSON.parse(joined) });
    } catch {
      events.push({ event: eventName, data: joined });
    }
  }
  return events;
}

describe('LLM Router & OpenCode Go Support', () => {
  it('returns null when apiKey is missing for remote providers but resolves deepseek, opencode and ollama properly', () => {
    const offline = makeBaseSettings();
    expect(resolveLanguageModel(offline, 'primary')).toBeNull();
    expect(resolveLanguageModel(offline, 'reasoner')).toBeNull();
    expect(resolveLanguageModel(offline, 'vision')).toBeNull();

    const withDeepSeek = makeBaseSettings({
      primary: {
        provider: 'deepseek',
        apiKey: 'sk-test-deepseek-key',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
    });
    const primary = resolveLanguageModel(withDeepSeek, 'primary');
    expect(primary).not.toBeNull();
    expect(primary?.provider).toBe('deepseek');
    expect(primary?.modelName).toBe('deepseek-chat');

    // Default (reasoner.enabled !== true): seamlessly routes 'reasoner' role to primary model
    const reasonerFallback = resolveLanguageModel(withDeepSeek, 'reasoner');
    expect(reasonerFallback).not.toBeNull();
    expect(reasonerFallback?.provider).toBe('deepseek');
    expect(reasonerFallback?.modelName).toBe('deepseek-chat');

    // When separate reasoner slot is explicitly enabled with a model, routes to it & inherits primary key
    const withSeparateReasoner = makeBaseSettings({
      primary: {
        provider: 'deepseek',
        apiKey: 'sk-test-deepseek-key',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
      reasoner: {
        enabled: true,
        provider: 'deepseek',
        apiKey: '',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-reasoner',
      },
    });
    const reasoner = resolveLanguageModel(withSeparateReasoner, 'reasoner');
    expect(reasoner).not.toBeNull();
    expect(reasoner?.provider).toBe('deepseek');
    expect(reasoner?.modelName).toBe('deepseek-reasoner');

    // When separate reasoner is enabled but model is blank, gracefully falls back to primary
    const withBlankReasonerModel = makeBaseSettings({
      primary: withSeparateReasoner.primary,
      reasoner: {
        enabled: true,
        provider: 'deepseek',
        apiKey: '',
        baseUrl: 'https://api.deepseek.com/v1',
        model: '',
      },
    });
    const blankFallback = resolveLanguageModel(withBlankReasonerModel, 'reasoner');
    expect(blankFallback?.modelName).toBe('deepseek-chat');

    // OpenCode Go injects x-opencode-session header
    expect(isOpenCodeUrl('https://opencode.ai/zen/go/v1')).toBe(true);
    expect(buildProviderHeaders('https://opencode.ai/zen/go/v1', 'card-42')).toEqual({
      'x-opencode-session': 'ses_card-42',
    });
    expect(buildProviderHeaders('https://opencode.ai/zen/go/v1')).toEqual({
      'x-opencode-session': 'ses_default',
    });
    expect(buildProviderHeaders('https://api.deepseek.com/v1', 'card-42')).toBeUndefined();

    const withOpenCode = makeBaseSettings({
      primary: {
        provider: 'openai-compatible',
        apiKey: 'oc-fake-test-key',
        baseUrl: 'https://opencode.ai/zen/go/v1',
        model: 'deepseek-chat',
      },
    });
    const ocModel = resolveLanguageModel(withOpenCode, 'primary', { sessionId: 'card-abc' });
    expect(ocModel).not.toBeNull();
    expect(ocModel?.provider).toBe('openai-compatible');
    expect(ocModel?.baseUrl).toBe('https://opencode.ai/zen/go/v1');

    // Ollama works locally without requiring an API key
    const withOllama = makeBaseSettings({
      primary: {
        provider: 'ollama',
        apiKey: '',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:7b',
      },
    });
    const ollama = resolveLanguageModel(withOllama, 'primary');
    expect(ollama).not.toBeNull();
    expect(ollama?.provider).toBe('ollama');
    expect(ollama?.modelName).toBe('qwen2.5:7b');
  });

  it('testEndpointConnection and fetchAvailableModels handle unconfigured keys cleanly', async () => {
    const offline = makeBaseSettings();
    const resPrimary = await testEndpointConnection(offline, 'primary');
    expect(resPrimary.ok).toBe(false);
    expect(resPrimary.role).toBe('primary');

    const resVision = await testEndpointConnection(offline, 'vision');
    expect(resVision.ok).toBe(false);
    expect(resVision.role).toBe('vision');

    const resReasonerDisabled = await testEndpointConnection(offline, 'reasoner');
    expect(resReasonerDisabled.ok).toBe(false);
    expect(resReasonerDisabled.role).toBe('reasoner');
    expect(resReasonerDisabled.message).toContain('尚未启用');

    const resReasonerEnabledNoKey = await testEndpointConnection(
      makeBaseSettings({
        reasoner: {
          enabled: true,
          provider: 'deepseek',
          apiKey: '',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-reasoner',
        },
      }),
      'reasoner',
    );
    expect(resReasonerEnabledNoKey.ok).toBe(false);
    expect(resReasonerEnabledNoKey.role).toBe('reasoner');
    expect(resReasonerEnabledNoKey.message).toContain('API Key');

    const modelsRes = await fetchAvailableModels(offline, 'primary');
    expect(modelsRes.ok).toBe(false);
    expect(modelsRes.models).toEqual([]);
    expect(modelsRes.modelDetails).toEqual([]);
  });

  it('parses OpenCode Go 1M context window + native vision capabilities and fallback catalog cleanly', () => {
    const sampleOpenCodePayload = {
      data: [
        {
          id: 'deepseek-v4.1-flash',
          name: 'DeepSeek V4.1 Flash',
          limit: { context: 1_000_000, output: 384_000 },
          modalities: { input: ['text', 'image/jpeg', 'image/png'], output: ['text'] },
          capabilities: { reasoning: { supported: true }, tool_call: true },
        },
        {
          id: 'glm-5.3-flash',
          context_length: 1_000_000,
          max_output_tokens: 65_536,
        },
      ],
    };

    const parsed = parseModelsWithCapabilities(sampleOpenCodePayload);
    const ds = parsed.find((m) => m.id === 'deepseek-v4.1-flash')!;
    expect(ds.source).toBe('api');
    expect(ds.contextWindow).toBe(1_000_000);
    expect(ds.maxOutputTokens).toBe(384_000);
    expect(ds.supportsVision).toBe(true);
    expect(ds.supportsReasoning).toBe(true);
    expect(ds.supportsTools).toBe(true);

    const glm = parsed.find((m) => m.id === 'glm-5.3-flash')!;
    expect(glm.contextWindow).toBe(1_000_000);
    expect(glm.supportsVision).toBe(false);

    // Catalog fallback for standard gateways omitting limit/modalities
    const catDs4 = lookupFallbackModelCapability('deepseek-v4-pro');
    expect(catDs4.contextWindow).toBe(1_000_000);
    expect(catDs4.supportsVision).toBe(true);
    expect(catDs4.source).toBe('catalog');

    const withDs4Settings = makeBaseSettings({
      primary: {
        provider: 'openai-compatible',
        apiKey: 'fake',
        baseUrl: 'https://opencode.ai/zen/go/v1',
        model: 'deepseek-v4.1-flash',
      },
    });
    expect(doesPrimarySupportVision(withDs4Settings)).toBe(true);
    expect(doesPrimarySupportVision(makeBaseSettings())).toBe(false);
  });
});

describe('ContextEngine', () => {
  it('estimates tokens heuristically (~1/2 CJK, ~1/4 ASCII) and keeps stable cache prefix', async () => {
    expect(estimateTokens('测试学习')).toBe(2);
    expect(estimateTokens('abcdefgh')).toBe(2);
    expect(estimateTokens('')).toBe(0);

    const plugin = makeFixturePlugin();
    const prefixA = buildStableSystemPrefix(plugin);
    const prefixB = buildStableSystemPrefix(plugin);
    expect(prefixA).toBe(prefixB);

    const card = makeFixtureCard({
      videoMeta: {
        notes: [],
        transcript: [
          { startSec: 10, endSec: 25, text: '开场介绍背景。' },
          { startSec: 280, endSec: 320, text: '核心公式推导与边界分析。' },
          { startSec: 900, endSec: 940, text: '远离当前时间点的结尾总结。' },
        ],
      },
    });

    const excerpt = extractVideoTranscriptWindow(card, 300, 120);
    expect(excerpt).toContain('核心公式推导与边界分析');
    expect(excerpt).not.toContain('开场介绍背景');
    expect(excerpt).not.toContain('远离当前时间点');

    const compareCard = makeFixtureCard({
      id: 'card-compare-2',
      title: 'MCP JSON-RPC 握手',
      summary: '客户端与服务端的三步能力协商协议。',
    });

    const engine = new ContextEngine();
    const built = await engine.buildContext({
      settings: makeBaseSettings(),
      plugin,
      card,
      compareCard,
      history: [],
      userMessage: '对比这两张卡片有什么联系？',
      mode: 'explain',
      widgetTelemetry: { compactionThreshold: 75, activeTokens: 48000 },
      videoTimestampSec: 300,
      visionDescription: '画面展示了 Token 预算条与缓存命中图示。',
      referenceFiles: [
        { id: 'ref-1', filename: 'architecture.pdf', ext: '.pdf', sizeBytes: 42000 },
      ],
      allowRemoteCompaction: false,
    });

    expect(built.budget.cachePrefixStable).toBe(true);
    expect(built.budget.systemTokens).toBeGreaterThan(0);
    expect(built.budget.cardTokens).toBeGreaterThan(0);
    expect(built.budget.compareTokens).toBeGreaterThan(0);
    expect(built.budget.compacted).toBe(false);
    expect(built.compactionTrace).toBeNull();
    expect(built.transcriptExcerpt).toContain('核心公式推导');

    const injectedText = JSON.stringify(built.messages);
    expect(injectedText).toContain('compactionThreshold');
    expect(injectedText).toContain('MCP JSON-RPC 握手');
    expect(injectedText).toContain('Token 预算条与缓存命中图示');
    expect(injectedText).toContain('architecture.pdf');
  });

  it('automatically triggers Context Compaction when usagePct >= threshold and history > 6', async () => {
    const engine = new ContextEngine();
    const plugin = makeFixturePlugin();
    const card = makeFixtureCard();

    const history: ChatMessage[] = Array.from({ length: 10 }, (_, idx) => ({
      id: `msg-${idx}`,
      role: idx % 2 === 0 ? 'user' : 'assistant',
      content: `第 ${idx + 1} 轮深入讨论：${'关于上下文窗口预算、缓存前缀命中率、KV Cache 复用与状态交接压缩策略的详细案例分析。'.repeat(8)}`,
      timestamp: new Date().toISOString(),
    }));

    const traces: HarnessTraceEvent[] = [];
    const tightSettings = makeBaseSettings({
      maxContextTokens: 1500,
      compactionThresholdPct: 60,
    });

    const built = await engine.buildContext({
      settings: tightSettings,
      plugin,
      card,
      history,
      userMessage: '请总结一下我们刚才的讨论',
      mode: 'explain',
      allowRemoteCompaction: false,
      onTrace: (evt) => {
        traces.push(evt);
      },
    });

    expect(built.budget.compacted).toBe(true);
    expect(built.compactionSummary).toContain('上下文交接摘要');
    expect(built.compactionTrace).not.toBeNull();
    expect(built.compactionTrace?.type).toBe('compaction');
    expect(traces.some((t) => t.type === 'compaction')).toBe(true);
    expect(built.messages.length).toBeLessThan(history.length + 3);
  });
});

describe('ExtractorRegistry & Universal Reference File Extraction', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-extract-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('extracts HTML, CSV, XLSX, DOCX, and supports offset/maxChars pagination + custom registry plugins', async () => {
    // 1. HTML extraction with TOC / search / chunk modes + script/style stripping
    const htmlPath = path.join(tmpDir, 'notes.html');
    fs.writeFileSync(
      htmlPath,
      '<html><head><title>利率与久期精讲</title><style>body{color:red}</style></head><body><h1>核心概念</h1><p>利率上升会降低长久期资产现值。</p><h2>案例分析</h2><p>当无风险利率上行 50bp，10 年期国债波动显著大于 2 年期国债。</p><script>const secretVar = "DO_NOT_LEAK"; alert(1)</script></body></html>',
      'utf8',
    );
    const htmlToc = await extractReferenceFile(htmlPath, { mode: 'toc' });
    expect(htmlToc.ok).toBe(true);
    expect(htmlToc.mode).toBe('toc');
    expect(htmlToc.title).toBe('利率与久期精讲');
    expect(htmlToc.toc?.map((t) => t.title)).toEqual(['核心概念', '案例分析']);

    const htmlSearch = await extractReferenceFile(htmlPath, { mode: 'search', query: '50bp' });
    expect(htmlSearch.ok).toBe(true);
    expect(htmlSearch.matchCount).toBe(1);
    expect(htmlSearch.matches?.[0].snippet).toContain('10 年期国债');

    const htmlChunk = await extractReferenceFile(htmlPath, { mode: 'chunk', offset: 0, maxChars: 2000 });
    expect(htmlChunk.ok).toBe(true);
    expect(htmlChunk.text).toContain('核心概念');
    expect(htmlChunk.text).toContain('长久期资产现值');
    expect(htmlChunk.text).not.toContain('DO_NOT_LEAK');
    expect(htmlChunk.text).not.toContain('alert(1)');

    // Verify embedded JS dataset extraction in self-contained interactive HTML apps
    const interactiveAppPath = path.join(tmpDir, 'algo-checklist.html');
    fs.writeFileSync(
      interactiveAppPath,
      [
        '<!doctype html><html><head><title>算法刷题打卡清单</title></head><body>',
        '<h1>算法刷题打卡清单</h1>',
        '<script>',
        'const STAGES = [',
        "  { id: 1, name: '第一阶段', fullTitle: '第一阶段：线性模板与滑动窗口', count: 2 },",
        "  { id: 2, name: '第二阶段', fullTitle: '第二阶段：二分查找与二叉树', count: 1 },",
        "  { id: 3, name: '第三阶段', fullTitle: '第三阶段：动态规划核心体系', count: 1 }",
        '];',
        'const PROBLEMS = [',
        "  { idx: 1, stage: 1, cat: '滑动窗口', num: 3, title: '无重复字符的最长子串', diff: '中等', hint: '右指针扩窗，遇重复左指针缩窗' },",
        "  { idx: 2, stage: 1, cat: '滑动窗口', num: 209, title: '长度最小的子数组', diff: '中等', hint: '维护当前窗口和' },",
        "  { idx: 3, stage: 2, cat: '二分查找', num: 704, title: '二分查找', diff: '简单', hint: '左闭右闭区间' },",
        "  { idx: 4, stage: 3, cat: '动态规划', num: 322, title: '零钱兑换', diff: '中等', hint: '状态转移求最少硬币数' }",
        '];',
        '</script></body></html>',
      ].join('\n'),
      'utf8',
    );
    const appToc = await extractReferenceFile(interactiveAppPath, { mode: 'toc' });
    expect(appToc.ok).toBe(true);
    expect(appToc.title).toContain('算法刷题打卡清单');
    expect((appToc.toc?.length ?? 0)).toBeGreaterThanOrEqual(3);

    const appSearchWindow = await extractReferenceFile(interactiveAppPath, {
      mode: 'search',
      query: '滑动窗口',
    });
    expect(appSearchWindow.ok).toBe(true);
    expect(appSearchWindow.matchCount).toBeGreaterThan(0);
    expect(appSearchWindow.matches!.length).toBeLessThanOrEqual(8);

    const appSearchDp = await extractReferenceFile(interactiveAppPath, {
      mode: 'search',
      query: '动态规划',
    });
    expect(appSearchDp.ok).toBe(true);
    expect(appSearchDp.matchCount).toBeGreaterThan(0);

    const appChunk = await extractReferenceFile(interactiveAppPath, {
      mode: 'chunk',
      offset: 0,
      maxChars: 15000, // should be hard-capped to 8000!
    });
    expect(appChunk.ok).toBe(true);
    expect(appChunk.returnedChars).toBeLessThanOrEqual(8000);
    expect(appChunk.text.toLowerCase()).not.toContain('<script');
    expect(appChunk.text.toLowerCase()).not.toContain('<style');

    // 2. CSV extraction to Markdown table + pagination
    const csvPath = path.join(tmpDir, 'metrics.csv');
    const csvLines = ['指标,数值,说明'];
    for (let i = 1; i <= 30; i++) {
      csvLines.push(`Row${i},${i * 10},这是第 ${i} 行测试指标描述内容用于验证分片偏移读取能力`);
    }
    fs.writeFileSync(csvPath, csvLines.join('\n'), 'utf8');
    const page1 = await extractReferenceFile(csvPath, { mode: 'chunk', offset: 0, maxChars: 300 });
    expect(page1.ok).toBe(true);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextOffset).toBe(300);
    expect(page1.text).toContain('| 指标 | 数值 | 说明 |');

    const page2 = await extractReferenceFile(csvPath, {
      mode: 'chunk',
      offset: page1.nextOffset!,
      maxChars: 300,
    });
    expect(page2.ok).toBe(true);
    expect(page2.offset).toBe(300);
    expect(page2.text).not.toBe(page1.text);

    // 3. Real DOCX, XLSX, and EPUB TOC/search/chunk extraction via Python
    const docxPath = path.join(tmpDir, 'lecture.docx');
    const xlsxPath = path.join(tmpDir, 'model.xlsx');
    const epubPath = path.join(tmpDir, 'ebook.epub');
    try {
      execFileSync(
        'python',
        [
          '-c',
          [
            'import docx, openpyxl, zipfile, sys',
            'd = docx.Document()',
            'd.add_heading("第一章 DCF 估值", level=1)',
            'd.add_paragraph("自由现金流折现公式 FCF / (WACC - g)")',
            'd.save(sys.argv[1])',
            'wb = openpyxl.Workbook()',
            'ws = wb.active; ws.title = "Valuation"',
            'ws.append(["WACC", "Value"]); ws.append(["8%", 1250])',
            'ws2 = wb.create_sheet("Sensitivity"); ws2.append(["Growth", "Multiple"]); ws2.append(["3%", 20])',
            'wb.save(sys.argv[2])',
            'with zipfile.ZipFile(sys.argv[3], "w") as zf:',
            '  zf.writestr("META-INF/container.xml", \'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>\')',
            '  zf.writestr("OEBPS/content.opf", \'<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Deep Systems Book</dc:title></metadata><manifest><item id="c1" href="ch1.xhtml"/><item id="c2" href="ch2.xhtml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>\')',
            '  zf.writestr("OEBPS/ch1.xhtml", "<html><body><h1>Chapter 1 Intro</h1><p>Distributed consensus fundamentals.</p></body></html>")',
            '  zf.writestr("OEBPS/ch2.xhtml", "<html><body><h1>Chapter 2 Raft</h1><p>Leader election and log replication term.</p></body></html>")',
          ].join('\n'),
          docxPath,
          xlsxPath,
          epubPath,
        ],
        { timeout: 10_000 },
      );

      const docxRes = await extractReferenceFile(docxPath, { mode: 'chunk' });
      expect(docxRes.ok).toBe(true);
      expect(docxRes.text).toContain('DCF 估值');
      expect(docxRes.text).toContain('WACC');

      const xlsxToc = await extractReferenceFile(xlsxPath, { mode: 'toc' });
      expect(xlsxToc.ok).toBe(true);
      expect(xlsxToc.sheetCount).toBe(2);

      const xlsxSearch = await extractReferenceFile(xlsxPath, { mode: 'search', query: '1250' });
      expect(xlsxSearch.ok).toBe(true);
      expect(xlsxSearch.matchCount).toBe(1);

      const xlsxChunk = await extractReferenceFile(xlsxPath, {
        mode: 'chunk',
        pageStart: 2,
        pageEnd: 2,
      });
      expect(xlsxChunk.ok).toBe(true);
      expect(xlsxChunk.text).toContain('Sensitivity');
      expect(xlsxChunk.text).not.toContain('Valuation');

      const epubToc = await extractReferenceFile(epubPath, { mode: 'toc' });
      expect(epubToc.ok).toBe(true);
      expect(epubToc.title).toBe('Deep Systems Book');
      expect(epubToc.chapterCount).toBe(2);

      const epubSearch = await extractReferenceFile(epubPath, { mode: 'search', query: 'Leader election' });
      expect(epubSearch.ok).toBe(true);
      expect(epubSearch.matches?.[0].chapter).toBe(2);

      const epubCh2 = await extractReferenceFile(epubPath, { mode: 'chunk', pageStart: 2, pageEnd: 2 });
      expect(epubCh2.ok).toBe(true);
      expect(epubCh2.text).toContain('Leader election');
      expect(epubCh2.text).not.toContain('Distributed consensus');
    } catch {
      // Skip binary generation sub-assertion if python optional libs unavailable in another env
    }

    // 4. Pluggable ExtractorRegistry custom adapter test
    const customRegistry: ExtractorRegistry = createDefaultExtractorRegistry();
    customRegistry.registerExtractor({
      name: 'custom-anki-deck',
      extensions: ['.apkg'],
      priority: 200,
      supports: (ext) => ext === '.apkg',
      extract: async (p) => ({
        ok: true,
        mode: 'chunk',
        filename: path.basename(p),
        ext: '.apkg',
        parser: 'custom-anki-deck',
        outline: ['Deck 1'],
        totalChars: 12,
        offset: 0,
        returnedChars: 12,
        hasMore: false,
        nextOffset: null,
        text: 'Anki Card OK',
      }),
    });
    expect(customRegistry.listExtractors()[0].name).toBe('custom-anki-deck');
    const customRes = await customRegistry.extract(path.join(tmpDir, 'vocab.apkg'));
    expect(customRes.ok).toBe(true);
    expect(customRes.text).toBe('Anki Card OK');
  }, 45_000);
});

describe('AgentLoop, ToolRegistry, Forger, Chunk Notes & Hono API Integration', () => {
  let tmpDir: string;
  let store: VaultStore;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const key of [
      'DEEPSEEK_API_KEY',
      'VISION_API_KEY',
      'TRANSCRIPTION_API_KEY',
      'MARKLOOP_REMOTE_TOKEN',
      'MARKLOOP_PUBLIC_URL',
      'oc_api',
      'OC_API',
    ]) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    pendingProposalStore.clear();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-harness-'));
    store = createVaultStore(tmpDir);
    await store.init();
  });

  afterEach(() => {
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs AgentLoop in graceful offline mode with full traces, vision bridge notice, budget & streamed deltas', async () => {
    expect(AGENT_MAX_STEPS).toBe(16);
    const plugins = store.listPlugins();
    expect(plugins.length).toBeGreaterThan(0);
    const plugin = plugins[0];
    const card = plugin.cards[0];
    const compareCard = plugin.cards[1];

    const streamedChunks: string[] = [];
    const seenTraces: HarnessTraceEvent[] = [];
    let seenBudget: ContextBudgetSnapshot | null = null;

    const result = await runAgentLoop(
      store,
      {
        pluginId: plugin.id,
        cardId: card.id,
        message: '结合我刚才调的参数帮我解释核心概念',
        mode: 'explain',
        compareCardId: compareCard?.id,
        widgetTelemetry: { sliderValue: 82, mode: 'demo' },
        frameDataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        videoTimestampSec: 95,
      },
      {
        onTrace: (t) => {
          seenTraces.push(t);
        },
        onBudget: (b) => {
          seenBudget = b;
        },
        onTextDelta: (d) => {
          streamedChunks.push(d);
        },
      },
    );

    expect(result.offlineMode).toBe(true);
    expect(streamedChunks.length).toBeGreaterThan(1);
    const fullText = streamedChunks.join('');
    expect(fullText).toBe(result.message.content);
    expect(fullText).toContain('API Key');
    expect(fullText).not.toMatch(/OpenCode|oc_api/i);
    expect(fullText).toContain('sliderValue=82');
    if (compareCard) {
      expect(fullText).toContain(compareCard.title);
    }

    const traceTypes = seenTraces.map((t) => t.type);
    expect(traceTypes).toContain('loop_start');
    expect(traceTypes).toContain('vision_bridge');
    expect(traceTypes).toContain('context_built');
    expect(traceTypes).toContain('llm_done');
    expect(seenBudget).not.toBeNull();
    expect(seenBudget!.cachePrefixStable).toBe(true);

    const history = store.getChatHistory(card.id);
    expect(history.length).toBe(2);
    expect(history[0].role).toBe('user');
    expect(history[1].role).toBe('assistant');
  });

  it('supports pluggable ToolRegistry (built-in + reference tools + update_card + custom MCP tool)', async () => {
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];

    // Upload a reference file so list_reference_files & inspect_reference_file can inspect it
    const savedRef = store.saveReferenceFile(
      plugin.id,
      'study-guide.md',
      Buffer.from('# Harness 架构指南\n\nToolRegistry 解耦了工具定义与主循环。', 'utf8'),
    );

    const registry: ToolRegistry = createDefaultToolRegistry();
    registry.registerTool({
      name: 'mcp_echo_probe',
      tier: 0,
      source: 'mcp',
      description: 'External MCP plugin probe tool',
      parameters: z.object({ ping: z.string() }),
      execute: async (_ctx, args) => ({ ok: true, pong: args.ping }),
    });

    expect(registry.listTools().map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'read_card',
        'list_plugin_cards',
        'list_reference_files',
        'inspect_reference_file',
        'create_card',
        'update_card',
        'create_plan_item',
        'pin_sticky_note',
        'append_video_note',
        'mcp_echo_probe',
      ]),
    );

    const traces: Array<Omit<HarnessTraceEvent, 'id' | 'timestamp'>> = [];
    const patches: Array<{ kind: string; cardId?: string }> = [];

    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        emitTrace: (t) => {
          traces.push(t);
        },
        emitStatePatch: (p) => {
          patches.push(p);
        },
      },
      registry,
    );

    const listRefRes = (await tools.list_reference_files.execute!(
      {},
      { toolCallId: 'tc-r1', messages: [] },
    )) as { ok: boolean; count: number; files: Array<{ name: string }> };
    expect(listRefRes.ok).toBe(true);
    expect(listRefRes.count).toBeGreaterThanOrEqual(1);
    expect(listRefRes.files.some((f) => f.name === 'study-guide.md')).toBe(true);

    const inspectTocRes = (await tools.inspect_reference_file.execute!(
      { refName: 'study-guide.md', mode: 'toc', offset: 0, maxChars: 2000 },
      { toolCallId: 'tc-r2a', messages: [] },
    )) as { ok: boolean; mode: string; outline: string[] };
    expect(inspectTocRes.ok).toBe(true);
    expect(inspectTocRes.mode).toBe('toc');
    expect(inspectTocRes.outline).toContain('Harness 架构指南');

    const inspectSearchRes = (await tools.inspect_reference_file.execute!(
      { refName: 'study-guide.md', mode: 'search', query: 'ToolRegistry', offset: 0, maxChars: 2000 },
      { toolCallId: 'tc-r2b', messages: [] },
    )) as { ok: boolean; mode: string; matchCount: number };
    expect(inspectSearchRes.ok).toBe(true);
    expect(inspectSearchRes.mode).toBe('search');
    expect(inspectSearchRes.matchCount).toBe(1);

    const inspectRes = (await tools.inspect_reference_file.execute!(
      { fileId: savedRef.id, mode: 'chunk', offset: 0, maxChars: 2000 },
      { toolCallId: 'tc-r2', messages: [] },
    )) as { ok: boolean; text: string; outline: string[] };
    expect(inspectRes.ok).toBe(true);
    expect(inspectRes.text).toContain('ToolRegistry 解耦了工具定义与主循环');

    const createRes = (await tools.create_card.execute!(
      {
        title: 'AI 生成的测试卡',
        tag: 'AI 沉淀',
        summary: '验证工具写回本地 Vault',
        renderKind: 'markdown',
        content: '## 测试正文\n工具调用成功！',
        accent: 'mint',
        bentoSpan: 'square',
        estimatedMinutes: 4,
      },
      { toolCallId: 'tc-2', messages: [] },
    )) as { ok: boolean; cardId: string };
    expect(createRes.ok).toBe(true);

    const updateRes = (await tools.update_card.execute!(
      { cardId: createRes.cardId, summary: '已通过 update_card 扩充摘要' },
      { toolCallId: 'tc-2b', messages: [] },
    )) as { ok: boolean };
    expect(updateRes.ok).toBe(true);
    expect(store.getCard(plugin.id, createRes.cardId)?.summary).toBe('已通过 update_card 扩充摘要');

    const planRes = (await tools.create_plan_item.execute!(
      { text: '复习 AI 生成的测试卡', estimatedMinutes: 10 },
      { toolCallId: 'tc-3', messages: [] },
    )) as { ok: boolean };
    expect(planRes.ok).toBe(true);

    const stickyRes = (await tools.pin_sticky_note.execute!(
      { title: '核心口诀', text: '前缀稳定，动态置后', accent: 'cream' },
      { toolCallId: 'tc-4', messages: [] },
    )) as { ok: boolean };
    expect(stickyRes.ok).toBe(true);

    const videoNoteRes = (await tools.append_video_note.execute!(
      { timestampSec: 185, title: '关键推导', summary: '解释了状态交接摘要结构' },
      { toolCallId: 'tc-5', messages: [] },
    )) as { ok: boolean };
    expect(videoNoteRes.ok).toBe(true);

    const mcpRes = (await tools.mcp_echo_probe.execute!(
      { ping: 'hello-mcp' },
      { toolCallId: 'tc-6', messages: [] },
    )) as { ok: boolean; pong: string };
    expect(mcpRes).toEqual({ ok: true, pong: 'hello-mcp' });

    expect(traces.some((t) => t.type === 'permission_gate')).toBe(true);
    expect(patches.map((p) => p.kind)).toEqual([
      'card_created',
      'card_updated',
      'plan_created',
      'sticky_created',
      'card_updated',
    ]);
  });

  it('extractJsonBlock handles raw JSON and fenced JSON containing inner ```python code blocks', () => {
    const payload = {
      cards: [
        {
          title: '滑动窗口模板',
          content: '# 滑动窗口\n\n```python\nleft = 0\nfor right, x in enumerate(nums):\n    pass\n```\n\n==核心口诀==',
        },
      ],
    };
    const rawJson = JSON.stringify(payload);
    expect(JSON.parse(extractJsonBlock(rawJson))).toEqual(payload);

    const outerFenced = `\`\`\`json\n${rawJson}\n\`\`\``;
    expect(JSON.parse(extractJsonBlock(outerFenced))).toEqual(payload);

    const withProse = `以下是生成的 JSON：\n${rawJson}\n希望有帮助！`;
    expect(JSON.parse(extractJsonBlock(withProse))).toEqual(payload);
  });

  it('forgePluginWithHarness creates a complete plugin with interactive-html card and study plans', async () => {
    const forged = await forgePluginWithHarness(store, {
      topic: 'Rust 所有权系统',
      goal: '两周内看懂借用检查器并能写出无 clone 零拷贝代码',
      dailyMinutes: 25,
    });

    expect(forged.offlineMode).toBe(true);
    expect(forged.plugin.name).toContain('Rust 所有权系统');
    expect(forged.plugin.cards.length).toBeGreaterThanOrEqual(4);
    expect(forged.plugin.cards.some((c) => c.renderKind === 'interactive-html')).toBe(true);
    const htmlCard = forged.plugin.cards.find((c) => c.renderKind === 'interactive-html')!;
    expect(htmlCard.content).toContain('LearningBridge');
    expect(forged.plans.length).toBeGreaterThanOrEqual(2);
    expect(store.getPlugin(forged.plugin.id)).not.toBeNull();
  });

  it('summarizeTranscriptChunks splits multi-hour SRT transcript into 10-15 min highlight notes', async () => {
    const sampleSrt = [
      '1',
      '00:01:10,000 --> 00:01:28,000',
      '今天的核心主题是宏观利率传导机制与债券久期定价公式。',
      '',
      '2',
      '00:14:20,000 --> 00:14:45,000',
      '注意这里的关键结论：贴现率每上升 1%，久期越长的资产估值回撤越剧烈。',
      '',
      '3',
      '00:28:05,000 --> 00:28:30,000',
      '第三部分我们来对比成长股与高股息价值股的现金流分布差异。',
      '',
      '4',
      '01:05:00,000 --> 01:05:25,000',
      '最后总结实战检查表：先看无风险利率锚，再看信用利差与盈利预期。',
    ].join('\n');

    const res = await summarizeTranscriptChunks(store, makeBaseSettings(), sampleSrt, 12);
    expect(res.offlineMode).toBe(true);
    expect(res.transcript.length).toBe(4);
    expect(res.chunkCount).toBe(4);
    expect(res.notes.length).toBe(4);
    expect(res.notes[0].timeLabel).toBe('01:10');
    expect(res.notes[3].timeLabel).toBe('01:05:00');
    expect(res.notes[0].timestampSec).toBeLessThan(res.notes[1].timestampSec);
  });

  it('serves Hono API routes cleanly (/api/health, /api/plugins, /api/network, /api/settings/models, /api/plugins/:id/references, /api/agent/chat SSE, /api/video/chunk-notes)', async () => {
    const app = createApp(store);

    // 1. /api/health
    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    expect(healthJson.ok).toBe(true);

    // 2. /api/plugins
    const pluginsRes = await app.request('/api/plugins');
    expect(pluginsRes.status).toBe(200);
    const plugins = (await pluginsRes.json()) as Array<{ id: string; cards: KnowledgeCard[] }>;
    expect(plugins.length).toBeGreaterThanOrEqual(5);

    // 3. /api/network
    const netRes = await app.request('/api/network');
    expect(netRes.status).toBe(200);
    const netJson = (await netRes.json()) as {
      port: number;
      webPort: number;
      lanUrls: string[];
      qrSvg: string | null;
    };
    expect(netJson.port).toBeGreaterThan(0);
    expect(netJson.webPort).toBe(5173);
    expect(Array.isArray(netJson.lanUrls)).toBe(true);
    if (netJson.lanUrls.length > 0) {
      expect(netJson.qrSvg).toContain('<svg');
    }

    // 4. /api/settings/models
    const modelsRes = await app.request('/api/settings/models?role=primary');
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as { ok: boolean; models: string[]; baseUrl: string };
    expect(Array.isArray(modelsJson.models)).toBe(true);
    expect(typeof modelsJson.baseUrl).toBe('string');

    // 5. /api/plugins/:pluginId/references (upload + zero-copy link + safe unlink)
    const targetPlugin = plugins[0];
    const targetCard = targetPlugin.cards[0];

    const uploadJsonRes = await app.request(`/api/plugins/${targetPlugin.id}/references`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'brief.md',
        contentBase64: Buffer.from('# 参考摘要\n用于验证参考文件接口。', 'utf8').toString('base64'),
      }),
    });
    expect(uploadJsonRes.status).toBe(201);
    const uploadedMeta = (await uploadJsonRes.json()) as { id: string; filename: string; source: string };
    expect(uploadedMeta.filename).toBe('brief.md');
    expect(uploadedMeta.source).toBe('uploaded');

    const form = new FormData();
    form.append('file', new File(['col1,col2\n1,2'], 'sheet.csv', { type: 'text/csv' }));
    const uploadFormRes = await app.request(`/api/plugins/${targetPlugin.id}/references`, {
      method: 'POST',
      body: form,
    });
    expect(uploadFormRes.status).toBe(201);

    // Zero-copy local file link + safe unlink (original disk file MUST stay intact)
    const externalBookDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-extbook-'));
    const externalBookFile = path.join(externalBookDir, 'huge-handbook.html');
    fs.writeFileSync(
      externalBookFile,
      '<html><head><title>本地大书手册</title></head><body><h1>第 1 章 零拷贝直连</h1><p>绝不复制原文件。</p></body></html>',
      'utf8',
    );
    try {
      const badLinkRes = await app.request(`/api/plugins/${targetPlugin.id}/references/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: path.join(externalBookDir, 'does-not-exist.pdf') }),
      });
      expect(badLinkRes.status).toBe(400);

      const linkRes = await app.request(`/api/plugins/${targetPlugin.id}/references/link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localPath: externalBookFile }),
      });
      expect(linkRes.status).toBe(201);
      const linkJson = (await linkRes.json()) as {
        link: { id: string; kind: string };
        files: Array<{ name: string; source: string }>;
        links: Array<{ id: string }>;
      };
      expect(linkJson.link.kind).toBe('file');
      expect(
        linkJson.files.some((f) => f.name === 'huge-handbook.html' && f.source === 'linked'),
      ).toBe(true);

      const listRefsRes = await app.request(`/api/plugins/${targetPlugin.id}/references`);
      expect(listRefsRes.status).toBe(200);
      const listedRefs = (await listRefsRes.json()) as {
        files: Array<{ name: string; source: string }>;
        links: Array<{ id: string }>;
      };
      expect(listedRefs.files.some((f) => f.name === 'brief.md' && f.source === 'uploaded')).toBe(true);
      expect(listedRefs.files.some((f) => f.name === 'sheet.csv' && f.source === 'uploaded')).toBe(true);
      expect(
        listedRefs.files.some((f) => f.name === 'huge-handbook.html' && f.source === 'linked'),
      ).toBe(true);

      const unlinkRes = await app.request(
        `/api/plugins/${targetPlugin.id}/references/link/${linkJson.link.id}`,
        { method: 'DELETE' },
      );
      expect(unlinkRes.status).toBe(200);
      const unlinkJson = (await unlinkRes.json()) as {
        ok: boolean;
        files: Array<{ name: string }>;
        links: Array<{ id: string }>;
      };
      expect(unlinkJson.ok).toBe(true);
      expect(unlinkJson.files.some((f) => f.name === 'huge-handbook.html')).toBe(false);
      // Original file on disk MUST remain completely untouched!
      expect(fs.existsSync(externalBookFile)).toBe(true);
      expect(fs.readFileSync(externalBookFile, 'utf8')).toContain('零拷贝直连');
    } finally {
      fs.rmSync(externalBookDir, { recursive: true, force: true });
    }

    // 6. /api/agent/chat SSE streaming
    const chatRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: targetPlugin.id,
        cardId: targetCard.id,
        message: '请用一句话总结这张卡片',
        mode: 'explain',
      }),
    });
    expect(chatRes.status).toBe(200);
    expect(chatRes.headers.get('content-type')).toContain('text/event-stream');

    const sseBody = await chatRes.text();
    const events = parseSseEvents(sseBody);
    const eventNames = events.map((e) => e.event);
    expect(eventNames).toContain('trace');
    expect(eventNames).toContain('budget');
    expect(eventNames).toContain('text_delta');
    expect(eventNames).toContain('done');

    // 7. /api/video/chunk-notes
    const videoPlugin = plugins.find((p) => p.id === 'plug-video') ?? targetPlugin;
    const videoCard =
      videoPlugin.cards.find((c) => c.renderKind === 'video-companion') ?? videoPlugin.cards[0];
    const chunkRes = await app.request('/api/video/chunk-notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: videoPlugin.id,
        cardId: videoCard.id,
        transcriptText: '[00:30] 第一节介绍模型上下文结构\n[15:10] 第二节拆解工具调用与权限门控',
        chunkMinutes: 12,
      }),
    });
    expect(chunkRes.status).toBe(200);
    const chunkJson = (await chunkRes.json()) as {
      card: KnowledgeCard;
      notes: Array<{ timeLabel: string }>;
    };
    expect(chunkJson.notes.length).toBe(2);
    expect(chunkJson.card.videoMeta?.notes.length).toBeGreaterThanOrEqual(2);
  });

  it('serves production static SPA when WEB_DIST_DIR is active and points LAN QR to server port', async () => {
    const fakeWebDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-webdist-'));
    try {
      fs.mkdirSync(path.join(fakeWebDir, 'assets'), { recursive: true });
      fs.writeFileSync(
        path.join(fakeWebDir, 'index.html'),
        '<!doctype html><html><head><title>圈圈划划</title></head><body><div id="root"></div></body></html>',
        'utf8',
      );
      fs.writeFileSync(path.join(fakeWebDir, 'assets', 'bundle.js'), 'console.log("ok");', 'utf8');
      fs.writeFileSync(
        path.join(fakeWebDir, 'manifest.webmanifest'),
        JSON.stringify({ name: '圈圈划划 · MarkLoop' }),
        'utf8',
      );

      const app = createApp(store, { webDistDir: fakeWebDir, port: 3456 });

      const rootRes = await app.request('/');
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers.get('content-type')).toContain('text/html');
      expect(await rootRes.text()).toContain('圈圈划划');

      const jsRes = await app.request('/assets/bundle.js');
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers.get('content-type')).toContain('application/javascript');

      const manifestRes = await app.request('/manifest.webmanifest');
      expect(manifestRes.status).toBe(200);
      expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');

      // SPA fallback on client route
      const spaRes = await app.request('/workspace/plug-algo');
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain('<div id="root">');

      // Unmatched API routes must still return JSON 404 (not index.html)
      const api404 = await app.request('/api/nonexistent-route');
      expect(api404.status).toBe(404);
      expect(api404.headers.get('content-type')).toContain('application/json');

      // Network info points to server port (3456) instead of Vite dev port (5173)
      const netRes = await app.request('/api/network');
      expect(netRes.status).toBe(200);
      const netJson = (await netRes.json()) as { port: number; webPort: number; lanUrls: string[] };
      expect(netJson.port).toBe(3456);
      expect(netJson.webPort).toBe(3456);
      if (netJson.lanUrls.length > 0) {
        expect(netJson.lanUrls[0]).toContain(':3456');
      }
    } finally {
      fs.rmSync(fakeWebDir, { recursive: true, force: true });
    }
  });

  it('supports reference-driven forge-plugin (blank & ai-extract) and POST /api/plugins/:id/extract-cards', async () => {
    const app = createApp(store);
    const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-forge-ref-'));
    const targetLocalPath = path.join(extDir, 'algo-patterns.html');
    fs.writeFileSync(
      targetLocalPath,
      [
        '<!doctype html><html><head><title>算法核心模板手册</title></head><body>',
        '<h1>算法核心模板手册</h1>',
        '<h2>第一章 滑动窗口</h2><p>维护左右双指针动态收缩区间，常用于最长无重复子串与最小覆盖子串。</p>',
        '<h2>第二章 二分查找</h2><p>左闭右闭区间 [l, r] 循环不变量，单调性判定边界。</p>',
        '</body></html>',
      ].join('\n'),
      'utf8',
    );

    try {
      // 1. Blank mode with uploadedFiles + localPaths
      const blankRes = await app.request('/api/agent/forge-plugin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: '空白实验插件',
          mode: 'blank',
          localPaths: [targetLocalPath],
          uploadedFiles: [
            {
              name: 'quick-note.md',
              contentText: '# 随插件上传的笔记\n用于测试空白建库保留参考资料。',
            },
          ],
        }),
      });
      expect(blankRes.status).toBe(201);
      const blankJson = (await blankRes.json()) as {
        plugin: { id: string; name: string; cards: KnowledgeCard[] };
        plans: unknown[];
      };
      expect(blankJson.plugin.cards.length).toBe(1);
      const blankRefs = store.listReferences(blankJson.plugin.id);
      expect(blankRefs.some((r) => r.name === 'quick-note.md' && r.source === 'uploaded')).toBe(true);
      expect(blankRefs.some((r) => r.source === 'linked')).toBe(true);

      // 2. AI-Extract mode with empty topic (auto-named!) + localPaths
      const aiForgeRes = await app.request('/api/agent/forge-plugin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: '',
          mode: 'ai-extract',
          localPaths: [targetLocalPath],
          uploadedFiles: [
            {
              name: 'extra.txt',
              contentBase64: Buffer.from('补充要点：三遍刷题节奏与高频模板复习', 'utf8').toString('base64'),
            },
          ],
        }),
      });
      expect(aiForgeRes.status).toBe(201);
      const aiForgeJson = (await aiForgeRes.json()) as {
        plugin: { id: string; name: string; cards: KnowledgeCard[] };
        plans: Array<{ id: string; text: string }>;
        extractedFrom?: string[];
      };
      expect(aiForgeJson.plugin.name).toContain('算法核心模板手册');
      expect(aiForgeJson.plugin.cards.length).toBeGreaterThanOrEqual(3);
      expect(aiForgeJson.plugin.cards.every((c) => c.renderKind === 'markdown')).toBe(true);
      expect(aiForgeJson.plans.length).toBeGreaterThanOrEqual(1);
      expect((aiForgeJson.extractedFrom?.length ?? 0)).toBeGreaterThanOrEqual(1);

      // 3. POST /api/plugins/:pluginId/extract-cards on the newly forged plugin
      const extractRes = await app.request(`/api/plugins/${aiForgeJson.plugin.id}/extract-cards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          focusPrompt: '重点拆解滑动窗口与二分查找',
          maxCards: 3,
        }),
      });
      expect(extractRes.status).toBe(201);
      const extractJson = (await extractRes.json()) as {
        cards: KnowledgeCard[];
        plans: Array<{ id: string }>;
        extractedFrom: string[];
        offlineMode: boolean;
      };
      expect(extractJson.cards.length).toBeGreaterThanOrEqual(2);
      expect(extractJson.cards.every((c) => c.renderKind === 'markdown')).toBe(true);
      expect(extractJson.extractedFrom.length).toBeGreaterThanOrEqual(1);
      expect(extractJson.plans.length).toBeGreaterThanOrEqual(1);
      const joinedContent = extractJson.cards.map((c) => c.content).join('\n');
      expect(joinedContent).toContain('滑动窗口');

      // Verify newly extracted cards are persisted in VaultStore
      const updatedPlugin = store.getPlugin(aiForgeJson.plugin.id)!;
      expect(updatedPlugin.cards.length).toBe(
        aiForgeJson.plugin.cards.length + extractJson.cards.length,
      );

      // 4. Verify POST/PATCH /api/stickies pinned persistence & pinned-first sorting
      const postStickyRes = await app.request('/api/stickies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '待置顶便签',
          text: '测试三级固定便签 API',
          accent: 'mint',
          pinned: false,
        }),
      });
      expect(postStickyRes.status).toBe(201);
      const createdSticky = (await postStickyRes.json()) as { id: string; pinned?: boolean };
      expect(createdSticky.pinned).toBe(false);

      const patchStickyRes = await app.request(`/api/stickies/${createdSticky.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: true }),
      });
      expect(patchStickyRes.status).toBe(200);
      const patchedSticky = (await patchStickyRes.json()) as { id: string; pinned?: boolean };
      expect(patchedSticky.pinned).toBe(true);

      const listStickiesRes = await app.request('/api/stickies');
      expect(listStickiesRes.status).toBe(200);
      const listedStickies = (await listStickiesRes.json()) as Array<{ id: string; pinned?: boolean }>;
      expect(listedStickies[0].pinned).toBe(true);
    } finally {
      fs.rmSync(extDir, { recursive: true, force: true });
    }
  }, 20_000);

  it('exposes GET /api/skills (9 built-in + custom vault/skills/*.md), injects skills & @-mentions cleanly, and supports AbortSignal cancellation', async () => {
    // 1. Add a custom Markdown skill inside temp vault's skills/ folder
    const skillsDir = path.join(tmpDir, 'skills');
    fs.mkdirSync(skillsDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillsDir, 'eli5.md'),
      [
        '---',
        'name: 五岁小孩讲明白',
        'description: 用生活比喻彻底讲懂抽象概念',
        'category: analyze',
        'preferredMode: explain',
        '---',
        '# 五岁小孩讲明白',
        '请用小学生也能听懂的日常比喻重新解释当前概念，禁止堆砌专业术语。',
      ].join('\n'),
      'utf8',
    );

    const app = createApp(store);
    const skillsRes = await app.request('/api/skills');
    expect(skillsRes.status).toBe(200);
    const skills = (await skillsRes.json()) as Array<{
      command: string;
      name: string;
      localAction?: string;
      preferredMode?: string;
    }>;
    const cmds = skills.map((s) => s.command);
    expect(cmds).toEqual(
      expect.arrayContaining([
        '/card',
        '/plan',
        '/sticky',
        '/quiz',
        '/feynman',
        '/compare',
        '/deep',
        '/review',
        '/clear',
        '/eli5',
      ]),
    );
    expect(skills.find((s) => s.command === '/clear')?.localAction).toBe('clear_chat');
    expect(skills.find((s) => s.command === '/eli5')?.name).toBe('五岁小孩讲明白');

    // 2. ContextEngine injects activeSkill, mentionedRefNames, mentionedStickies, interruptedPreviousText
    //    while keeping static KV-cache system prefix byte-for-byte identical!
    const skillReg: SkillRegistry = createDefaultSkillRegistry();
    const feynmanSkill = skillReg.resolveSkill('/feynman', tmpDir);
    expect(feynmanSkill).not.toBeNull();
    expect(feynmanSkill?.preferredMode).toBe('socratic');

    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const sticky = store.listStickies()[0];
    const engine = new ContextEngine();

    const plainBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '开始',
      mode: 'explain',
      allowRemoteCompaction: false,
    });
    const skillBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '帮我换个角度讲',
      mode: 'socratic',
      activeSkill: feynmanSkill,
      mentionedRefNames: ['algo-guide.md'],
      mentionedStickies: sticky ? [sticky] : [],
      interruptedPreviousText: '刚才讲到滑动窗口右指针扩张的逻辑...',
      allowRemoteCompaction: false,
    });

    expect(skillBuilt.systemPrefix).toBe(plainBuilt.systemPrefix);
    expect(skillBuilt.budget.cachePrefixStable).toBe(true);
    const injected = JSON.stringify(skillBuilt.messages);
    expect(injected).toContain('[激活学习技能 /feynman · 费曼反向考核]');
    expect(injected).toContain('algo-guide.md');
    if (sticky) {
      expect(injected).toContain(sticky.title);
    }
    expect(injected).toContain('用户中途打断了你刚才的这段回答');
    expect(injected).toContain('滑动窗口右指针扩张');

    // 3. AgentLoop mid-stream AbortSignal cancellation exits cleanly without throwing
    const abortCtrl = new AbortController();
    const deltas: string[] = [];
    const abortedRes = await runAgentLoop(
      store,
      {
        pluginId: plugin.id,
        cardId: card.id,
        message: '请用费曼方式考我并结合便签',
        mode: 'explain',
        skillCommand: '/feynman',
        mentionedRefNames: ['algo-guide.md'],
        mentionedStickyIds: sticky ? [sticky.id] : [],
        interruptedPreviousText: '之前的半截回答',
      },
      {
        abortSignal: abortCtrl.signal,
        onTextDelta: (d) => {
          deltas.push(d);
          if (deltas.length >= 2) {
            abortCtrl.abort();
          }
        },
      },
    );
    expect(abortedRes.aborted).toBe(true);
    expect(deltas.length).toBe(2);
    expect(abortedRes.message.content).toContain('[已由你打断]');

    // 4. POST /api/agent/chat accepts skillCommand + @-mentions + interruptedPreviousText cleanly
    const chatRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: card.id,
        message: '出题考我',
        mode: 'explain',
        skillCommand: '/quiz',
        mentionedRefNames: ['algo-guide.md'],
        mentionedStickyIds: sticky ? [sticky.id] : [],
        interruptedPreviousText: '先停一下，别讲理论了',
      }),
    });
    expect(chatRes.status).toBe(200);
    const events = parseSseEvents(await chatRes.text());
    const startTrace = events.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((startTrace?.data as { detail?: { mode?: string; skillCommand?: string } })?.detail?.mode).toBe('quiz');
    expect((startTrace?.data as { detail?: { skillCommand?: string } })?.detail?.skillCommand).toBe('/quiz');
  });

  it('executes OS-level Harness tools (list_plugins, create_plugin, create_card interactive-html, update_sticky_note portal binding, delete_card, toggle/delete plan) and POST /api/agent/os-command SSE', async () => {
    expect(OS_HARNESS_MAX_STEPS).toBe(20);

    const manualSticky = store.createSticky({
      title: '做一个番茄钟互动小工具',
      text: '需要 25 分钟倒计时和打卡记录，帮我挂好直达入口',
      accent: 'coral',
    });
    expect(manualSticky.pluginId).toBeUndefined();

    const patches: Array<{ kind: string; pluginId?: string; cardId?: string }> = [];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        emitTrace: () => {},
        emitStatePatch: (p) => {
          patches.push(p);
        },
      },
      registry,
    );

    // 1. list_plugins
    const listPluginsRes = (await tools.list_plugins.execute!(
      {},
      { toolCallId: 'os-1', messages: [] },
    )) as { ok: boolean; count: number; plugins: Array<{ id: string; cardCount: number }> };
    expect(listPluginsRes.ok).toBe(true);
    expect(listPluginsRes.count).toBeGreaterThanOrEqual(5);

    // 2. create_plugin
    const createPluginRes = (await tools.create_plugin.execute!(
      {
        name: '效率工具实验室',
        shortName: '效率工具',
        tagline: 'AI 自由建造的互动小工具空间',
        icon: 'spark',
        accent: 'mint',
      },
      { toolCallId: 'os-2', messages: [] },
    )) as { ok: boolean; pluginId: string };
    expect(createPluginRes.ok).toBe(true);
    expect(store.getPlugin(createPluginRes.pluginId)).not.toBeNull();

    // 3. create_card with explicit pluginId + interactive-html
    const createHtmlRes = (await tools.create_card.execute!(
      {
        pluginId: createPluginRes.pluginId,
        title: '漫画番茄钟小工具',
        tag: '互动工具',
        summary: '25 分钟专注倒计时与完成次数持久化',
        renderKind: 'interactive-html',
        content: '<!doctype html><html><body><h1>番茄钟</h1><script>window.LearningBridge?.reportState({mins:25});</script></body></html>',
        accent: 'cream',
        bentoSpan: 'wide',
        estimatedMinutes: 25,
      },
      { toolCallId: 'os-3', messages: [] },
    )) as { ok: boolean; cardId: string; renderKind: string };
    expect(createHtmlRes.ok).toBe(true);
    expect(createHtmlRes.renderKind).toBe('interactive-html');

    // 4. update_sticky_note binds manual sticky to newly created plugin + card portal
    const bindStickyRes = (await tools.update_sticky_note.execute!(
      {
        id: manualSticky.id,
        pinned: true,
        pluginId: createPluginRes.pluginId,
        cardId: createHtmlRes.cardId,
      },
      { toolCallId: 'os-4', messages: [] },
    )) as { ok: boolean; sticky: { pluginId?: string; cardId?: string; pinned?: boolean } };
    expect(bindStickyRes.ok).toBe(true);
    expect(bindStickyRes.sticky.pluginId).toBe(createPluginRes.pluginId);
    expect(bindStickyRes.sticky.cardId).toBe(createHtmlRes.cardId);
    expect(bindStickyRes.sticky.pinned).toBe(true);

    // 5. create / toggle / delete plan + delete_card
    const planRes = (await tools.create_plan_item.execute!(
      { text: '用新番茄钟专注 25 分钟', estimatedMinutes: 25, pluginId: createPluginRes.pluginId },
      { toolCallId: 'os-5', messages: [] },
    )) as { ok: boolean; planId: string };
    expect(planRes.ok).toBe(true);

    const toggleRes = (await tools.toggle_plan_item.execute!(
      { id: planRes.planId },
      { toolCallId: 'os-6', messages: [] },
    )) as { ok: boolean; plan: { done: boolean } };
    expect(toggleRes.ok).toBe(true);
    expect(toggleRes.plan.done).toBe(true);

    const delPlanRes = (await tools.delete_plan_item.execute!(
      { id: planRes.planId },
      { toolCallId: 'os-7', messages: [] },
    )) as { ok: boolean };
    expect(delPlanRes.ok).toBe(true);

    const delCardRes = (await tools.delete_card.execute!(
      { pluginId: createPluginRes.pluginId, cardId: createHtmlRes.cardId },
      { toolCallId: 'os-8', messages: [] },
    )) as { ok: boolean };
    expect(delCardRes.ok).toBe(true);
    expect(store.getCard(createPluginRes.pluginId, createHtmlRes.cardId)).toBeNull();

    expect(patches.map((p) => p.kind)).toEqual(
      expect.arrayContaining([
        'plugin_created',
        'card_created',
        'sticky_updated',
        'plan_created',
        'plan_updated',
        'plan_deleted',
        'card_deleted',
      ]),
    );

    // 6. POST /api/agent/os-command SSE endpoint
    const app = createApp(store);
    const osRes = await app.request('/api/agent/os-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '把我的番茄钟便签做成互动小工具并绑定直达入口',
        stickyId: manualSticky.id,
        mode: 'auto',
      }),
    });
    expect(osRes.status).toBe(200);
    expect(osRes.headers.get('content-type')).toContain('text/event-stream');
    const osEvents = parseSseEvents(await osRes.text());
    const osEventNames = osEvents.map((e) => e.event);
    expect(osEventNames).toContain('trace');
    expect(osEventNames).toContain('budget');
    expect(osEventNames).toContain('text_delta');
    expect(osEventNames).toContain('done');
    const osFullText = osEvents
      .filter((e) => e.event === 'text_delta')
      .map((e) => (e.data as { delta: string }).delta)
      .join('');
    expect(osFullText).toContain('做一个番茄钟互动小工具');

    // 7. OS Harness clean AbortSignal cancellation
    const abortCtrl = new AbortController();
    let seenDeltas = 0;
    const osAborted = await runOSHarnessLoop(
      store,
      { message: '帮我新建一个学习计划', stickyId: manualSticky.id },
      {
        abortSignal: abortCtrl.signal,
        onTextDelta: () => {
          seenDeltas += 1;
          if (seenDeltas >= 2) abortCtrl.abort();
        },
      },
    );
    expect(osAborted.aborted).toBe(true);
    expect(seenDeltas).toBe(2);
  });

  it('enforces SSRF guards & parses webpage, llms.txt, and GitHub repos cleanly in web-ingestor', async () => {
    for (const blocked of [
      'http://localhost:3456/api/settings',
      'http://127.0.0.1:8080/secret',
      'http://192.168.1.1/admin',
      'http://10.0.0.5/meta',
      'http://169.254.169.254/latest/meta-data/',
      'http://172.16.0.1/internal',
      'http://[::1]:3456/',
      'file:///C:/Windows/win.ini',
    ]) {
      expect(() => validatePublicHttpUrl(blocked)).toThrow();
    }

    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://example.com/redirect-to-local') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:3456/api/settings' },
        });
      }
      if (url === 'https://example.com/guide') {
        return new Response(
          '<html><head><title>KV Cache 详解</title><style>body{}</style></head><body><nav>menu</nav><main><h1>KV Cache 原理</h1><p>前缀复用可大幅降低首字延迟。</p><script>evil()</script></main><footer>copy</footer></body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      }
      if (url === 'https://docs.example.com/llms.txt') {
        return new Response(
          '# Example SDK\n- [Quickstart](https://docs.example.com/quickstart.md)\n- [LocalBlocked](http://127.0.0.1/secret.md)\n',
          { status: 200, headers: { 'content-type': 'text/plain' } },
        );
      }
      if (url === 'https://docs.example.com/quickstart.md') {
        return new Response('# Quickstart\nInstall with npm install example-sdk.', {
          status: 200,
          headers: { 'content-type': 'text/markdown' },
        });
      }
      if (url === 'https://api.github.com/repos/demo-org/demo-repo') {
        return new Response(
          JSON.stringify({ default_branch: 'main', description: 'Demo Harness Repo', language: 'TypeScript', stargazers_count: 99 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://raw.githubusercontent.com/demo-org/demo-repo/main/README.md') {
        return new Response('# Demo Repo\nLightweight agent harness framework.', { status: 200 });
      }
      if (url.includes('/git/trees/main')) {
        return new Response(
          JSON.stringify({ tree: [{ path: 'README.md', type: 'blob' }, { path: 'docs/arch.md', type: 'blob' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://raw.githubusercontent.com/demo-org/demo-repo/main/docs/arch.md') {
        return new Response('# Architecture\nToolRegistry + SkillRegistry seams.', { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    await expect(
      ingestWebSource({ url: 'https://example.com/redirect-to-local', fetchImpl: mockFetch }),
    ).rejects.toThrow(/SSRF/);

    const webRes = await ingestWebSource({ url: 'https://example.com/guide', fetchImpl: mockFetch });
    expect(webRes.sourceKind).toBe('webpage');
    expect(webRes.title).toBe('KV Cache 详解');
    expect(webRes.content).toContain('前缀复用可大幅降低首字延迟');
    expect(webRes.content).not.toContain('evil()');

    const llmsRes = await ingestWebSource({ url: 'https://docs.example.com/llms.txt', fetchImpl: mockFetch });
    expect(llmsRes.sourceKind).toBe('llms-txt');
    expect(llmsRes.pageCount).toBe(2);
    expect(llmsRes.content).toContain('npm install example-sdk');

    const ghRes = await ingestWebSource({ url: 'https://github.com/demo-org/demo-repo', fetchImpl: mockFetch });
    expect(ghRes.sourceKind).toBe('github');
    expect(ghRes.content).toContain('Demo Harness Repo');
    expect(ghRes.content).toContain('ToolRegistry + SkillRegistry seams');
  });

  it('indexes & searches across multiple sources via LibraryIndex + search_library, enforces disabled filter & strictGrounding, and runs in-process startServer().close()', async () => {
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];

    // Add 2 distinct sources (1 uploaded + 1 web snapshot)
    store.saveReferenceFile(
      plugin.id,
      'bond-duration.md',
      Buffer.from('# 债券久期\n\n麦考利久期衡量现金流加权平均回流时间，久期越长利率敏感度越高。', 'utf8'),
    );
    store.saveWebReference(plugin.id, {
      filename: 'web-kv-cache.md',
      content: '# KV Cache 机制\n\n稳定静态系统前缀可命中 DeepSeek 自动上下文缓存，成本降低 90%。',
      url: 'https://docs.example.com/kv-cache',
      sourceKind: 'webpage',
      pageCount: 1,
    });

    const app = createApp(store);
    const reindexRes = await app.request(`/api/plugins/${plugin.id}/references/reindex`, {
      method: 'POST',
    });
    expect(reindexRes.status).toBe(200);
    const reindexJson = (await reindexRes.json()) as {
      ok: boolean;
      indexedSources: number;
      totalChunks: number;
    };
    expect(reindexJson.ok).toBe(true);
    expect(reindexJson.indexedSources).toBeGreaterThanOrEqual(2);
    expect(reindexJson.totalChunks).toBeGreaterThanOrEqual(2);

    // Search via LibraryIndex & search_library tool
    const idx = new LibraryIndex();
    const res1 = await idx.searchLibrary(store, plugin.id, '麦考利久期');
    expect(res1.citations.length).toBeGreaterThanOrEqual(1);
    expect(res1.citations[0].sourceName).toBe('bond-duration.md');

    // Toggle bond-duration.md OFF via API -> search_library must exclude it!
    const toggleOffRes = await app.request(`/api/plugins/${plugin.id}/references/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'bond-duration.md', enabled: false }),
    });
    expect(toggleOffRes.status).toBe(200);

    const resAfterDisable = await idx.searchLibrary(store, plugin.id, '麦考利久期');
    expect(resAfterDisable.citations.some((c) => c.sourceName === 'bond-duration.md')).toBe(false);

    // SSRF guard over HTTP route returns 400 cleanly
    const ssrfUrlRes = await app.request(`/api/plugins/${plugin.id}/references/url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:3456/api/health' }),
    });
    expect(ssrfUrlRes.status).toBe(400);

    // Strict grounding injects source citation rules while keeping static prefix byte-identical
    const engine = new ContextEngine();
    const normalBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '什么是 KV Cache？',
      mode: 'explain',
      strictGrounding: false,
      allowRemoteCompaction: false,
    });
    const strictBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '什么是 KV Cache？',
      mode: 'explain',
      referenceFiles: store.listReferences(plugin.id).filter((r) => r.enabled),
      strictGrounding: true,
      allowRemoteCompaction: false,
    });
    expect(strictBuilt.systemPrefix).toBe(normalBuilt.systemPrefix);
    expect(JSON.stringify(strictBuilt.messages)).toContain('Strict Grounding');
    expect(JSON.stringify(strictBuilt.messages)).toContain('search_library');

    // In-process startServer({ port: 0 }) + health check + clean close()
    const handle = await startServer({
      host: '127.0.0.1',
      port: 0,
      store,
      webDistDir: null,
    });
    try {
      expect(handle.port).toBeGreaterThan(0);
      const liveHealth = await fetch(`http://127.0.0.1:${handle.port}/api/health`);
      expect(liveHealth.status).toBe(200);
      const healthBody = (await liveHealth.json()) as { ok: boolean };
      expect(healthBody.ok).toBe(true);
    } finally {
      await handle.close();
    }
  });

  it('starts completely empty with seedDemo: false and populates generic demo plugins via POST /api/vault/seed-demo', async () => {
    const emptyVaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-empty-vault-'));
    const emptyStore = createVaultStore({ vaultDir: emptyVaultDir, seedDemo: false });
    try {
      await emptyStore.init();
      const app = createApp(emptyStore);

      const initialPlugins = (await (await app.request('/api/plugins')).json()) as unknown[];
      const initialPlans = (await (await app.request('/api/plans')).json()) as unknown[];
      const initialStickies = (await (await app.request('/api/stickies')).json()) as unknown[];
      expect(initialPlugins).toEqual([]);
      expect(initialPlans).toEqual([]);
      expect(initialStickies).toEqual([]);

      const seedRes = await app.request('/api/vault/seed-demo', { method: 'POST' });
      expect(seedRes.status).toBe(200);
      const seedJson = (await seedRes.json()) as {
        ok: boolean;
        plugins: Array<{ id: string }>;
        plans: unknown[];
        stickies: unknown[];
      };
      expect(seedJson.ok).toBe(true);
      expect(seedJson.plugins.length).toBe(5);
      expect(seedJson.plans.length).toBeGreaterThan(0);
      expect(seedJson.stickies.length).toBeGreaterThan(0);
    } finally {
      emptyStore.close();
      fs.rmSync(emptyVaultDir, { recursive: true, force: true });
    }
  });

  it('extracts image & audio/video metadata and serves bounded image preview endpoint', async () => {
    // Build a spec-compliant 64x32 RGB PNG (passes both Pillow and pure-Python binary parser)
    const crc32 = (buf: Buffer): number => {
      let crc = 0xffffffff;
      for (let i = 0; i < buf.length; i++) {
        crc ^= buf[i];
        for (let b = 0; b < 8; b++) {
          crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
      }
      return (crc ^ 0xffffffff) >>> 0;
    };
    const makePngChunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const typeBuf = Buffer.from(type, 'ascii');
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
      return Buffer.concat([len, typeBuf, data, crcBuf]);
    };
    const width = 64;
    const height = 32;
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    const rawScanlines = Buffer.alloc(height * (1 + width * 3), 0x80);
    for (let y = 0; y < height; y++) {
      rawScanlines[y * (1 + width * 3)] = 0; // filter byte = None
    }
    const pngBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', zlib.deflateSync(rawScanlines)),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);

    const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-media-'));
    try {
      const pngPath = path.join(mediaDir, 'diagram.png');
      const mp3Path = path.join(mediaDir, 'lecture-clip.mp3');
      fs.writeFileSync(pngPath, pngBuf);
      fs.writeFileSync(mp3Path, Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00sample-audio', 'latin1'));

      const imgRes = await extractReferenceFile(pngPath, { mode: 'toc' });
      expect(imgRes.ok).toBe(true);
      expect(imgRes.mediaMeta?.mediaKind).toBe('image');
      expect(imgRes.mediaMeta?.format).toBe('PNG');
      expect(imgRes.mediaMeta?.width).toBe(64);
      expect(imgRes.mediaMeta?.height).toBe(32);

      const audioRes = await extractReferenceFile(mp3Path, { mode: 'toc' });
      expect(audioRes.ok).toBe(true);
      expect(audioRes.mediaMeta?.mediaKind).toBe('audio');
      expect(typeof audioRes.mediaMeta?.hasFfmpeg).toBe('boolean');

      // Upload PNG to plugin and verify GET /api/plugins/:id/references/:name/preview
      const plugin = store.listPlugins()[0];
      store.saveReferenceFile(plugin.id, 'diagram.png', pngBuf);

      const app = createApp(store);
      const previewRes = await app.request(
        `/api/plugins/${plugin.id}/references/diagram.png/preview`,
      );
      expect(previewRes.status).toBe(200);
      const previewJson = (await previewRes.json()) as {
        ok: boolean;
        mimeType: string;
        sizeBytes: number;
        dataUrl: string;
      };
      expect(previewJson.ok).toBe(true);
      expect(previewJson.mimeType).toBe('image/png');
      expect(previewJson.sizeBytes).toBe(pngBuf.byteLength);
      expect(previewJson.dataUrl.startsWith('data:image/png;base64,')).toBe(true);

      // Raw binary preview mode
      const rawPreview = await app.request(
        `/api/plugins/${plugin.id}/references/diagram.png/preview?raw=1`,
      );
      expect(rawPreview.status).toBe(200);
      expect(rawPreview.headers.get('content-type')).toBe('image/png');
    } finally {
      fs.rmSync(mediaDir, { recursive: true, force: true });
    }
  }, 15_000);

  it('transcribes audio chunks via OpenAI-compatible Whisper API with timestamp offset and reports clear disabled notice', async () => {
    // 1. Disabled by default -> clean notice via HTTP route
    const app = createApp(store);
    const disabledRes = await app.request('/api/media/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioBase64: Buffer.from('fake-webm-audio').toString('base64'),
        filename: 'chunk.webm',
      }),
    });
    expect(disabledRes.status).toBe(200);
    const disabledJson = (await disabledRes.json()) as { ok: boolean; error?: string };
    expect(disabledJson.ok).toBe(false);
    expect(disabledJson.error).toContain('尚未启用');

    // 2. Enabled openai-compatible provider with mocked fetchImpl & timestampOffsetSec
    store.updateSettings({
      transcription: {
        enabled: true,
        provider: 'openai-compatible',
        apiKey: 'sk-whisper-test-key',
        baseUrl: 'https://whisper.example.test/v1',
        model: 'whisper-1',
      },
    });

    let seenUrl = '';
    let seenAuth = '';
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const hdrs = init?.headers as Record<string, string> | undefined;
      seenAuth = hdrs?.Authorization || hdrs?.authorization || '';
      return new Response(
        JSON.stringify({
          text: '今天讲解上下文缓存与工具审批机制。',
          segments: [
            { start: 2.5, end: 8.0, text: '今天讲解上下文缓存' },
            { start: 8.5, end: 15.2, text: '与工具审批机制。' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await transcribeMedia(store, {
      audioBuffer: Buffer.from('fake-audio-bytes'),
      filename: 'lecture.webm',
      mimeType: 'audio/webm',
      timestampOffsetSec: 120,
      language: 'zh',
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(seenUrl).toBe('https://whisper.example.test/v1/audio/transcriptions');
    expect(seenAuth).toBe('Bearer sk-whisper-test-key');
    expect(result.text).toContain('上下文缓存');
    expect(result.segments.length).toBe(2);
    expect(result.segments[0].startSec).toBe(123);
    expect(result.segments[0].endSec).toBe(128);
    expect(result.segments[1].startSec).toBe(129);
  });

  it('enforces Tier-2 custom tool proposal -> approval -> env-stripped sandbox execution & dynamic ToolRegistry binding', async () => {
    // 1. Static safety scanner flags risky constructs without false-positiving on re.compile(...)
    const riskyWarnings = scanCustomToolCode(`
import os, subprocess, shutil, requests
eval("1+1")
shutil.rmtree("/tmp/demo")
token = os.environ.get("oc_api")
`);
    expect(riskyWarnings.length).toBeGreaterThanOrEqual(4);

    const safeRegexWarnings = scanCustomToolCode(`
import json, re, sys
PAT = re.compile(r"\\s+")
print(json.dumps({"ok": True}))
`);
    expect(safeRegexWarnings).toEqual([]);

    const bareCompileWarnings = scanCustomToolCode(`
code = compile("1 + 1", "<str>", "eval")
`);
    expect(bareCompileWarnings.some((w) => w.includes('动态代码执行'))).toBe(true);

    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const traces: Array<Omit<HarnessTraceEvent, 'id' | 'timestamp'>> = [];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: { ...store.getSettings(), permissionGateEnabled: true },
        pluginId: plugin.id,
        cardId: card.id,
        proposalStore: pendingProposalStore,
        emitTrace: (t) => {
          traces.push(t);
        },
        emitStatePatch: () => {},
      },
      registry,
    );

    const sampleScript = [
      'import json, os, sys',
      'data = json.loads(sys.stdin.read() or "{}")',
      'print(json.dumps({',
      '  "echo": data.get("msg"),',
      '  "oc_api": os.environ.get("oc_api"),',
      '  "deepseek": os.environ.get("DEEPSEEK_API_KEY"),',
      '  "remote": os.environ.get("MARKLOOP_REMOTE_TOKEN"),',
      '}, ensure_ascii=False))',
    ].join('\n');

    // 2. Propose custom tool -> queues proposal + emits tool_proposal trace, NEVER executes or persists yet!
    const propRes = (await tools.propose_custom_tool.execute!(
      {
        name: 'echo_env_check',
        description: '回显输入并验证沙箱已剥离敏感环境变量',
        parametersSchema: {
          type: 'object',
          properties: { msg: { type: 'string' } },
          required: ['msg'],
        },
        scriptCode: sampleScript,
        sampleArgs: { msg: 'hello-markloop' },
      },
      { toolCallId: 'ct-prop-1', messages: [] },
    )) as { ok: boolean; status: string; proposalId: string; safetyWarnings: string[] };

    expect(propRes.ok).toBe(true);
    expect(propRes.status).toBe('awaiting_user_approval');
    expect(propRes.safetyWarnings.length).toBeGreaterThanOrEqual(1); // os.environ warning
    expect(traces.some((t) => t.type === 'tool_proposal')).toBe(true);
    expect(store.listCustomTools()).toHaveLength(0);
    expect(pendingProposalStore.list()).toHaveLength(1);

    // 3. Approve via HTTP API while injecting dummy secrets into process.env -> MUST be stripped in Python!
    const app = createApp(store);
    const listBefore = (await (await app.request('/api/tools/custom')).json()) as {
      tools: unknown[];
      proposals: Array<{ proposalId: string }>;
    };
    expect(listBefore.tools).toHaveLength(0);
    expect(listBefore.proposals).toHaveLength(1);

    process.env.oc_api = 'secret-oc-never-leak';
    process.env.DEEPSEEK_API_KEY = 'secret-ds-never-leak';
    process.env.MARKLOOP_REMOTE_TOKEN = 'secret-token-never-leak';
    try {
      const approveRes = await app.request(
        `/api/tools/custom/proposals/${propRes.proposalId}/approve`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runSample: true }),
        },
      );
      expect(approveRes.status).toBe(201);
      const approveJson = (await approveRes.json()) as {
        tool: { id: string; name: string; enabled: boolean };
        runResult: {
          ok: boolean;
          parsed: { echo: string; oc_api: unknown; deepseek: unknown; remote: unknown };
        };
      };
      expect(approveJson.tool.name).toBe('echo_env_check');
      expect(approveJson.tool.enabled).toBe(true);
      expect(approveJson.runResult.ok).toBe(true);
      expect(approveJson.runResult.parsed.echo).toBe('hello-markloop');
      expect(approveJson.runResult.parsed.oc_api).toBeNull();
      expect(approveJson.runResult.parsed.deepseek).toBeNull();
      expect(approveJson.runResult.parsed.remote).toBeNull();

      // 4. Approved tool is dynamically exposed in ToolRegistry.toAiSdkTools(ctx) and executes cleanly
      const dynTools = createHarnessTools(
        {
          store,
          settings: store.getSettings(),
          pluginId: plugin.id,
          cardId: card.id,
          emitTrace: () => {},
          emitStatePatch: () => {},
        },
        registry,
      );
      expect(dynTools.echo_env_check).toBeDefined();
      const dynRes = (await dynTools.echo_env_check.execute!(
        { msg: 'roundtrip-ok' },
        { toolCallId: 'ct-run-1', messages: [] },
      )) as { ok: boolean; result: { echo: string; oc_api: unknown } };
      expect(dynRes.ok).toBe(true);
      expect(dynRes.result.echo).toBe('roundtrip-ok');
      expect(dynRes.result.oc_api).toBeNull();

      // 5. Disable via PATCH -> omitted from ToolRegistry.toAiSdkTools(ctx)
      const patchRes = await app.request(`/api/tools/custom/${approveJson.tool.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(patchRes.status).toBe(200);
      const dynAfterDisable = createHarnessTools(
        {
          store,
          settings: store.getSettings(),
          pluginId: plugin.id,
          cardId: card.id,
          emitTrace: () => {},
          emitStatePatch: () => {},
        },
        registry,
      );
      expect(dynAfterDisable.echo_env_check).toBeUndefined();

      // 6. Delete via DELETE
      const delRes = await app.request(`/api/tools/custom/${approveJson.tool.id}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(200);
      expect(store.listCustomTools()).toHaveLength(0);
    } finally {
      delete process.env.oc_api;
      delete process.env.DEEPSEEK_API_KEY;
      delete process.env.MARKLOOP_REMOTE_TOKEN;
    }

    // 7. Reject workflow removes queued proposal cleanly
    const isolatedStore = new PendingProposalStore();
    expect(isolatedStore.list()).toHaveLength(0);
    const prop2 = (await tools.propose_custom_tool.execute!(
      {
        name: 'reject_me_tool',
        description: '测试拒绝流程',
        parametersSchema: { type: 'object', properties: {} },
        scriptCode: 'print("{}")',
      },
      { toolCallId: 'ct-prop-2', messages: [] },
    )) as { proposalId: string };
    const rejRes = await app.request(`/api/tools/custom/proposals/${prop2.proposalId}/reject`, {
      method: 'POST',
    });
    expect(rejRes.status).toBe(200);
    expect(pendingProposalStore.get(prop2.proposalId)).toBeUndefined();
  }, 15_000);

  it('enforces Cloudflare Tunnel remote access token middleware while letting local loopback pass freely', async () => {
    const app = createApp(store);

    // 1. Generate token and enable remoteAccess + publicUrl
    const genRes = await app.request('/api/settings/remote-token/generate', { method: 'POST' });
    expect(genRes.status).toBe(200);
    const genJson = (await genRes.json()) as {
      ok: boolean;
      token: string;
      settings: { remoteAccess?: { hasAccessToken: boolean } };
    };
    expect(genJson.ok).toBe(true);
    expect(genJson.token.length).toBeGreaterThanOrEqual(20);
    expect(genJson.settings.remoteAccess?.hasAccessToken).toBe(true);

    const enableRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        remoteAccess: {
          enabled: true,
          publicUrl: 'https://study.example.com',
        },
      }),
    });
    expect(enableRes.status).toBe(200);

    // 2. Direct local loopback (no CF-Connecting-IP / X-Forwarded-For) passes freely without token
    const localPlugins = await app.request('/api/plugins');
    expect(localPlugins.status).toBe(200);

    // 3. Remote proxied request (CF-Connecting-IP) without token -> 401 authRequired
    const remoteNoToken = await app.request('/api/plugins', {
      headers: { 'CF-Connecting-IP': '203.0.113.42' },
    });
    expect(remoteNoToken.status).toBe(401);
    const noTokenJson = (await remoteNoToken.json()) as { authRequired: boolean; error: string };
    expect(noTokenJson.authRequired).toBe(true);

    // 4. Remote proxied request (X-Forwarded-For) with wrong token -> 401
    const remoteBadToken = await app.request('/api/plugins', {
      headers: {
        'X-Forwarded-For': '203.0.113.42',
        'X-MarkLoop-Token': 'wrong-token-value',
      },
    });
    expect(remoteBadToken.status).toBe(401);

    // 5. Remote proxied request with Authorization: Bearer <token> -> 200
    const remoteBearerOk = await app.request('/api/plugins', {
      headers: {
        'CF-Connecting-IP': '203.0.113.42',
        Authorization: `Bearer ${genJson.token}`,
      },
    });
    expect(remoteBearerOk.status).toBe(200);

    // 6. Remote proxied request with X-MarkLoop-Token: <token> -> 200
    const remoteHeaderOk = await app.request('/api/plugins', {
      headers: {
        'CF-Connecting-IP': '203.0.113.42',
        'X-MarkLoop-Token': genJson.token,
      },
    });
    expect(remoteHeaderOk.status).toBe(200);

    // 7. Exempt endpoints: /api/health and /api/auth/verify remain reachable remotely
    const remoteHealth = await app.request('/api/health', {
      headers: { 'CF-Connecting-IP': '203.0.113.42' },
    });
    expect(remoteHealth.status).toBe(200);

    const verifyBad = await app.request('/api/auth/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.42',
      },
      body: JSON.stringify({ token: 'wrong-token' }),
    });
    expect(verifyBad.status).toBe(401);

    const verifyGood = await app.request('/api/auth/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.42',
      },
      body: JSON.stringify({ token: genJson.token }),
    });
    expect(verifyGood.status).toBe(200);
    const verifyGoodJson = (await verifyGood.json()) as { ok: boolean; remoteAuthEnabled: boolean };
    expect(verifyGoodJson.ok).toBe(true);
    expect(verifyGoodJson.remoteAuthEnabled).toBe(true);

    // 8. GET /api/network reflects publicUrl + remoteAuthEnabled + public QR SVG
    const netRes = await app.request('/api/network');
    expect(netRes.status).toBe(200);
    const netJson = (await netRes.json()) as {
      publicUrl: string | null;
      remoteAuthEnabled: boolean;
      qrSvg: string | null;
    };
    expect(netJson.publicUrl).toBe('https://study.example.com');
    expect(netJson.remoteAuthEnabled).toBe(true);
    expect(netJson.qrSvg).toContain('<svg');
  });

  it('forwards per-turn reasoningEffort cleanly via providerOptions, dynamic context guidance, and chat/os-command SSE endpoints', async () => {
    const ocResolved = resolveLanguageModel(
      makeBaseSettings({
        primary: {
          provider: 'openai-compatible',
          apiKey: 'oc-key',
          baseUrl: 'https://opencode.ai/zen/go/v1',
          model: 'deepseek-v4.1-flash',
        },
      }),
      'primary',
    )!;
    expect(buildReasoningProviderOptions(ocResolved, undefined)).toBeUndefined();
    expect(buildReasoningProviderOptions(ocResolved, 'high')).toEqual({
      'openai-compatible': { reasoningEffort: 'high' },
    });

    const openaiResolved = resolveLanguageModel(
      makeBaseSettings({
        primary: {
          provider: 'openai',
          apiKey: 'sk-openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'o3-mini',
        },
      }),
      'primary',
    )!;
    expect(buildReasoningProviderOptions(openaiResolved, 'low')).toEqual({
      openai: { reasoningEffort: 'low' },
    });

    const claudeResolved = resolveLanguageModel(
      makeBaseSettings({
        primary: {
          provider: 'anthropic',
          apiKey: 'sk-ant',
          baseUrl: '',
          model: 'claude-3-7-sonnet-latest',
        },
      }),
      'primary',
    )!;
    expect(buildReasoningProviderOptions(claudeResolved, 'low')).toBeUndefined();
    expect(buildReasoningProviderOptions(claudeResolved, 'high')).toEqual({
      anthropic: { thinking: { type: 'enabled', budgetTokens: 8192 } },
    });

    // Dynamic context guidance preserves static KV-cache prefix byte-for-byte
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const engine = new ContextEngine();
    const lowCtx = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '总结核心',
      mode: 'explain',
      reasoningEffort: 'low',
      allowRemoteCompaction: false,
    });
    const highCtx = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '总结核心',
      mode: 'explain',
      reasoningEffort: 'high',
      allowRemoteCompaction: false,
    });
    expect(lowCtx.systemPrefix).toBe(highCtx.systemPrefix);
    expect(JSON.stringify(lowCtx.messages)).toContain('思考强度【轻】');
    expect(JSON.stringify(highCtx.messages)).toContain('思考强度【深】');

    // Both POST /api/agent/chat and POST /api/agent/os-command accept & trace reasoningEffort
    const app = createApp(store);
    const chatRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: card.id,
        message: '深入拆解边界条件',
        mode: 'explain',
        reasoningEffort: 'high',
      }),
    });
    expect(chatRes.status).toBe(200);
    const chatEvents = parseSseEvents(await chatRes.text());
    const chatStart = chatEvents.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((chatStart?.data as { detail?: { reasoningEffort?: string } })?.detail?.reasoningEffort).toBe('high');

    const osRes = await app.request('/api/agent/os-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '帮我规划今日复习',
        reasoningEffort: 'low',
      }),
    });
    expect(osRes.status).toBe(200);
    const osEvents = parseSseEvents(await osRes.text());
    const osStart = osEvents.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((osStart?.data as { detail?: { reasoningEffort?: string } })?.detail?.reasoningEffort).toBe('low');
  });

  it('supports Stage 1.5 control_workspace_ui, update_ui_preferences, and /api/preferences REST routes', async () => {
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const patches: Array<{ kind: string; action?: { type: string; [k: string]: unknown } }> = [];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        emitTrace: () => {},
        emitStatePatch: (p) => {
          patches.push(p as typeof patches[number]);
        },
      },
      registry,
    );

    const openRes = (await tools.control_workspace_ui.execute!(
      { action: 'open_plugin', pluginId: plugin.id, cardId: card.id },
      { toolCallId: 'ui-1', messages: [] },
    )) as { ok: boolean; action: { type: string; pluginId: string } };
    expect(openRes.ok).toBe(true);
    expect(openRes.action.type).toBe('open_plugin');

    const badOpen = (await tools.control_workspace_ui.execute!(
      { action: 'open_plugin', pluginId: 'plug-does-not-exist' },
      { toolCallId: 'ui-1b', messages: [] },
    )) as { ok: boolean };
    expect(badOpen.ok).toBe(false);

    const themeRes = (await tools.control_workspace_ui.execute!(
      { action: 'set_theme', theme: 'chalk-dark' },
      { toolCallId: 'ui-2', messages: [] },
    )) as { ok: boolean };
    expect(themeRes.ok).toBe(true);
    expect(store.getSettings().theme).toBe('chalk-dark');

    const timerRes = (await tools.control_workspace_ui.execute!(
      { action: 'start_focus_timer', minutes: 25, label: '冲刺刷题' },
      { toolCallId: 'ui-3', messages: [] },
    )) as { ok: boolean; action: { type: string; minutes: number; label: string } };
    expect(timerRes.ok).toBe(true);
    expect(timerRes.action).toEqual({ type: 'start_focus_timer', minutes: 25, label: '冲刺刷题' });

    const prefToolRes = (await tools.update_ui_preferences.execute!(
      {
        fontScale: 1.15,
        lineHeight: 1.85,
        paperTint: 'sage',
        highlightYellow: '#FDE047',
        defaultReasoningEffort: 'high',
      },
      { toolCallId: 'ui-4', messages: [] },
    )) as { ok: boolean; preferences: { fontScale: number; paperTint: string; defaultReasoningEffort: string } };
    expect(prefToolRes.ok).toBe(true);
    expect(prefToolRes.preferences.fontScale).toBe(1.15);
    expect(prefToolRes.preferences.paperTint).toBe('sage');
    expect(prefToolRes.preferences.defaultReasoningEffort).toBe('high');

    expect(patches.map((p) => p.action?.type)).toEqual([
      'open_plugin',
      'set_theme',
      'start_focus_timer',
      'apply_preferences',
    ]);

    // Verify REST /api/preferences GET / PUT / POST reset
    const app = createApp(store);
    const getPrefs = (await (await app.request('/api/preferences')).json()) as { paperTint: string };
    expect(getPrefs.paperTint).toBe('sage');

    const putPrefs = (await (
      await app.request('/api/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fontScale: 9.9, paperTint: 'cool' }),
      })
    ).json()) as { fontScale: number; paperTint: string };
    expect(putPrefs.fontScale).toBeLessThanOrEqual(1.35);
    expect(putPrefs.paperTint).toBe('cool');

    const resetPrefs = (await (
      await app.request('/api/preferences/reset', { method: 'POST' })
    ).json()) as { fontScale: number; paperTint: string };
    expect(resetPrefs.fontScale).toBe(1);
    expect(resetPrefs.paperTint).toBe('warm');
  });

  it('supports Stage 1.5 patch_card_html with automatic CardRevision snapshot and 1-click HTTP rollback', async () => {
    const plugin = store.listPlugins()[0];
    const htmlCard = store.createCard(plugin.id, {
      title: '互动计数器卡片',
      tag: '互动卡片',
      bentoSpan: 'wide',
      accent: 'mint',
      estimatedMinutes: 5,
      summary: '用于测试局部热修与一键回退',
      renderKind: 'interactive-html',
      content: '<!doctype html><html><body><h1>旧标题</h1><button>点我</button></body></html>',
    });

    const patches: Array<{ kind: string; cardId?: string; card?: KnowledgeCard }> = [];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: htmlCard.id,
        emitTrace: () => {},
        emitStatePatch: (p) => {
          patches.push(p as typeof patches[number]);
        },
      },
      registry,
    );

    // 1. Non-matching findText fails cleanly without touching card content
    const missRes = (await tools.patch_card_html.execute!(
      { findText: '不存在的片段', replaceText: '不会写入' },
      { toolCallId: 'patch-miss', messages: [] },
    )) as { ok: boolean; error: string };
    expect(missRes.ok).toBe(false);
    expect(store.getCard(plugin.id, htmlCard.id)?.content).toContain('旧标题');

    // 2. Targeted findText -> replaceText saves snapshot & updates card cleanly
    const hitRes = (await tools.patch_card_html.execute!(
      {
        findText: '<h1>旧标题</h1>',
        replaceText: '<h1>新标题 $100</h1>',
        reason: '升级标题与金额显示',
      },
      { toolCallId: 'patch-hit', messages: [] },
    )) as { ok: boolean; revisionId: string; totalRevisions: number };
    expect(hitRes.ok).toBe(true);
    expect(hitRes.revisionId).toBeTruthy();
    expect(hitRes.totalRevisions).toBeGreaterThanOrEqual(1);
    expect(store.getCard(plugin.id, htmlCard.id)?.content).toContain('<h1>新标题 $100</h1>');
    expect(patches.some((p) => p.kind === 'card_updated' && p.cardId === htmlCard.id)).toBe(true);

    // 3. List revisions & rollback via HTTP API
    const app = createApp(store);
    const listRevRes = await app.request(
      `/api/plugins/${plugin.id}/cards/${htmlCard.id}/revisions`,
    );
    expect(listRevRes.status).toBe(200);
    const listRevJson = (await listRevRes.json()) as {
      revisions: Array<{ revisionId: string; reason: string; content: string }>;
    };
    expect(listRevJson.revisions.length).toBeGreaterThanOrEqual(1);
    const snap = listRevJson.revisions.find((r) => r.content.includes('旧标题'))!;
    expect(snap).toBeDefined();

    const rollbackRes = await app.request(
      `/api/plugins/${plugin.id}/cards/${htmlCard.id}/revisions/${snap.revisionId}/rollback`,
      { method: 'POST' },
    );
    expect(rollbackRes.status).toBe(200);
    const rollbackJson = (await rollbackRes.json()) as {
      ok: boolean;
      card: KnowledgeCard;
      revisions: Array<{ revisionId: string }>;
    };
    expect(rollbackJson.ok).toBe(true);
    expect(rollbackJson.card.content).toContain('<h1>旧标题</h1>');
    expect(store.getCard(plugin.id, htmlCard.id)?.content).toContain('<h1>旧标题</h1>');
    // Rollback itself saved pre-rollback state so rollback is undoable!
    expect(rollbackJson.revisions.length).toBeGreaterThanOrEqual(2);
  });

  it('connects to an HTTP MCP server (initialize -> tools/list -> tools/call), mounts mcp__ tools dynamically, and strips secrets from stdio env', async () => {
    // Verify stdio env secret stripping strictly excludes keys/tokens/secrets
    const stripped = buildSafeMcpStdioEnv({
      PATH: '/usr/bin',
      oc_api: 'secret-oc-key',
      OC_API: 'secret-oc-upper',
      DEEPSEEK_API_KEY: 'sk-ds-secret',
      OPENAI_API_KEY: 'sk-oa-secret',
      MARKLOOP_REMOTE_TOKEN: 'secret-remote-token',
      MY_SERVICE_SECRET: 'top-secret',
      SAFE_NORMAL_VAR: 'keep-me',
    });
    expect(stripped.PATH).toBe('/usr/bin');
    expect(stripped.SAFE_NORMAL_VAR).toBe('keep-me');
    expect(stripped.PYTHONUTF8).toBe('1');
    expect(stripped.oc_api).toBeUndefined();
    expect(stripped.OC_API).toBeUndefined();
    expect(stripped.DEEPSEEK_API_KEY).toBeUndefined();
    expect(stripped.OPENAI_API_KEY).toBeUndefined();
    expect(stripped.MARKLOOP_REMOTE_TOKEN).toBeUndefined();
    expect(stripped.MY_SERVICE_SECRET).toBeUndefined();

    // Spin up a real local HTTP JSON-RPC 2.0 MCP mock server on 127.0.0.1:0
    let seenAuthHeader = '';
    const rpcMethodsSeen: string[] = [];
    const mockServer = http.createServer((req, res) => {
      seenAuthHeader = String(req.headers['x-demo-mcp'] || '');
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        const rpc = JSON.parse(body || '{}') as {
          id?: number;
          method?: string;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };
        if (rpc.method) rpcMethodsSeen.push(rpc.method);

        if (rpc.method === 'notifications/initialized') {
          res.writeHead(202);
          res.end();
          return;
        }
        if (rpc.method === 'initialize') {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': 'mcp-ses-test-1',
          });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                protocolVersion: '2024-11-05',
                capabilities: { tools: {} },
                serverInfo: { name: 'mock-formula-mcp', version: '1.0.0' },
              },
            }),
          );
          return;
        }
        if (rpc.method === 'tools/list') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                tools: [
                  {
                    name: 'lookup_formula',
                    description: '查询常用物理与数学公式',
                    inputSchema: {
                      type: 'object',
                      properties: { topic: { type: 'string', description: '公式关键词' } },
                    },
                  },
                ],
              },
            }),
          );
          return;
        }
        if (rpc.method === 'tools/call') {
          const topic = String(rpc.params?.arguments?.topic ?? '');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: rpc.id,
              result: {
                content: [{ type: 'text', text: `公式(${topic}): E = mc^2` }],
                isError: false,
              },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = mockServer.address();
    const mcpPort = typeof addr === 'object' && addr ? addr.port : 0;
    const mcpManager = new McpClientManager();

    try {
      const app = createApp(store, { mcpManager });

      // 1. POST /api/mcp/servers registers + connects + discovers tools
      const createRes = await app.request('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'formula_srv',
          name: '公式库 MCP',
          transport: 'http',
          url: `http://127.0.0.1:${mcpPort}/mcp`,
          headers: { 'X-Demo-Mcp': 'header-secret-xyz' },
          enabled: true,
        }),
      });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as {
        server: { id: string; hasHeaders?: boolean; headers?: unknown };
        status: { connected: boolean; toolCount: number; tools: Array<{ name: string }> };
      };
      expect(created.server.id).toBe('formula_srv');
      expect(created.server.hasHeaders).toBe(true);
      expect(created.server.headers).toBeUndefined(); // raw header values omitted!
      expect(created.status.connected).toBe(true);
      expect(created.status.toolCount).toBe(1);
      expect(created.status.tools[0].name).toBe('lookup_formula');
      expect(seenAuthHeader).toBe('header-secret-xyz');
      expect(rpcMethodsSeen).toEqual(expect.arrayContaining(['initialize', 'tools/list']));

      // 2. Dynamically mounted into ToolRegistry as mcp__formula_srv__lookup_formula
      const qualified = makeMcpQualifiedToolName('formula_srv', 'lookup_formula');
      expect(qualified).toBe('mcp__formula_srv__lookup_formula');
      const traces: Array<Omit<HarnessTraceEvent, 'id' | 'timestamp'>> = [];
      const plugin = store.listPlugins()[0];
      const registry = createDefaultToolRegistry();
      const tools = createHarnessTools(
        {
          store,
          settings: store.getSettings(),
          pluginId: plugin.id,
          mcpManager,
          emitTrace: (t) => {
            traces.push(t);
          },
          emitStatePatch: () => {},
        },
        registry,
      );
      expect(tools[qualified]).toBeDefined();

      const callRes = (await tools[qualified].execute!(
        { topic: '质能方程' },
        { toolCallId: 'mcp-call-1', messages: [] },
      )) as { ok: boolean; text: string };
      expect(callRes.ok).toBe(true);
      expect(callRes.text).toBe('公式(质能方程): E = mc^2');
      expect(traces.some((t) => t.type === 'permission_gate')).toBe(true);

      // 3. Refresh & disable & delete routes
      const refreshRes = await app.request('/api/mcp/servers/formula_srv/refresh', {
        method: 'POST',
      });
      expect(refreshRes.status).toBe(200);

      const disableRes = await app.request('/api/mcp/servers/formula_srv', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false }),
      });
      expect(disableRes.status).toBe(200);
      const toolsAfterDisable = createHarnessTools(
        {
          store,
          settings: store.getSettings(),
          pluginId: plugin.id,
          mcpManager,
          emitTrace: () => {},
          emitStatePatch: () => {},
        },
        registry,
      );
      expect(toolsAfterDisable[qualified]).toBeUndefined();

      const delRes = await app.request('/api/mcp/servers/formula_srv', { method: 'DELETE' });
      expect(delRes.status).toBe(200);
    } finally {
      await mcpManager.closeAll();
      await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    }
  });

  it('collects read-only diagnostics bundle & inspect_app_diagnostics tool with strict secret redaction', async () => {
    const fakeKey1 = ['sk', 'abc1234567890xyz'].join('-');
    const fakeKey2 = ['sk', 'secretkey1234567890abcdef'].join('-');
    const fakeKey3 = ['sk', 'stacksecret9876543210'].join('-');

    expect(
      redactSensitiveText(`Authorization: Bearer secret-jwt-token-99999 ${fakeKey1}`),
    ).not.toContain('secret-jwt-token-99999');

    const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-diag-'));
    const bootLogFile = path.join(logDir, 'desktop-boot.log');
    fs.writeFileSync(
      bootLogFile,
      [
        '[BOOT_START] Starting MarkLoop desktop',
        '[INFO] oc_api=secret_oc_value_never_show',
        '[INFO] Authorization: Bearer super-secret-bearer-token-999',
        `[INFO] key=${fakeKey2}`,
        '[INFO] X-MarkLoop-Token: secret-remote-access-token-777',
        '[BOOT_OK] visible=true port=3456',
      ].join('\n'),
      'utf8',
    );

    const prevBootLogPath = process.env.MARKLOOP_BOOT_LOG_PATH;
    process.env.MARKLOOP_BOOT_LOG_PATH = bootLogFile;
    recentTraceBuffer.clear();

    try {
      const app = createApp(store);

      // 1. Report a frontend error with an accidental Bearer token -> auto-redacted
      const errPostRes = await app.request('/api/diagnostics/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'frontend',
          message: 'Uncaught error with Bearer front-leak-token-88888',
          stack: `at App.tsx:42 (${fakeKey3})`,
        }),
      });
      expect(errPostRes.status).toBe(201);

      // 2. Fetch GET /api/diagnostics/bundle
      const bundleRes = await app.request('/api/diagnostics/bundle');
      expect(bundleRes.status).toBe(200);
      const bundle = (await bundleRes.json()) as {
        appVersion: string;
        platform: string;
        nodeVersion: string;
        bootLogTail: string[];
        recentErrors: Array<{ message: string; stack?: string }>;
      };
      expect(bundle.appVersion).toBeTruthy();
      expect(bundle.nodeVersion).toBe(process.version);
      expect(bundle.bootLogTail.some((l) => l.includes('[BOOT_OK]'))).toBe(true);
      expect(bundle.recentErrors.length).toBeGreaterThanOrEqual(1);

      const serialized = JSON.stringify(bundle);
      expect(serialized).toContain('***REDACTED***');
      expect(serialized).not.toContain('secret_oc_value_never_show');
      expect(serialized).not.toContain('super-secret-bearer-token-999');
      expect(serialized).not.toContain(fakeKey2);
      expect(serialized).not.toContain('secret-remote-access-token-777');
      expect(serialized).not.toContain('front-leak-token-88888');
      expect(serialized).not.toContain(fakeKey3);

      // 3. Verify inspect_app_diagnostics Tier-0 tool returns sanitized bundle
      const registry = createDefaultToolRegistry();
      const tools = createHarnessTools(
        {
          store,
          settings: store.getSettings(),
          emitTrace: () => {},
          emitStatePatch: () => {},
        },
        registry,
      );
      const diagToolRes = (await tools.inspect_app_diagnostics.execute!(
        { includeGit: false },
        { toolCallId: 'diag-1', messages: [] },
      )) as { ok: boolean; bundle: { bootLogTail: string[]; gitInfo?: { available: boolean } } };
      expect(diagToolRes.ok).toBe(true);
      expect(diagToolRes.bundle.bootLogTail.length).toBe(6);
      expect(diagToolRes.bundle.gitInfo?.available).toBe(false);
    } finally {
      if (prevBootLogPath === undefined) delete process.env.MARKLOOP_BOOT_LOG_PATH;
      else process.env.MARKLOOP_BOOT_LOG_PATH = prevBootLogPath;
      fs.rmSync(logDir, { recursive: true, force: true });
    }
  });

  it('supports bilingual zh-CN / en locales on /api/skills, /api/vault/seed-demo, ContextEngine, and forgePluginWithHarness', async () => {
    const app = createApp(store);

    // 1. GET /api/skills?locale=en returns clean English built-in names & descriptions
    const zhSkills = (await (await app.request('/api/skills')).json()) as Array<{
      command: string;
      name: string;
      description: string;
    }>;
    const enSkills = (await (await app.request('/api/skills?locale=en')).json()) as Array<{
      command: string;
      name: string;
      description: string;
    }>;
    expect(enSkills.length).toBeGreaterThanOrEqual(9);
    const enCardSkill = enSkills.find((s) => s.command === '/card')!;
    const zhCardSkill = zhSkills.find((s) => s.command === '/card')!;
    expect(enCardSkill.name).toBe('Create Study Card');
    expect(zhCardSkill.name).toBe('拆成新卡片');
    for (const skill of enSkills) {
      expect(/[\u4e00-\u9fa5]/.test(skill.name)).toBe(false);
      expect(/[\u4e00-\u9fa5]/.test(skill.description)).toBe(false);
    }

    // 2. ContextEngine with locale='en' adds dynamic Response Language note while preserving KV-cache prefix
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const engine = new ContextEngine();
    const zhBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: 'Explain this',
      mode: 'explain',
      locale: 'zh-CN',
      allowRemoteCompaction: false,
    });
    const enBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: 'Explain this',
      mode: 'explain',
      locale: 'en',
      allowRemoteCompaction: false,
    });
    expect(enBuilt.systemPrefix).toBe(zhBuilt.systemPrefix);
    expect(JSON.stringify(enBuilt.messages)).toContain('Response Language');

    // 3. forgePluginWithHarness with locale='en' produces English cards, HTML widget, and plans
    const enForged = await forgePluginWithHarness(store, {
      topic: 'Linear Algebra',
      goal: 'Understand eigenvalues visually',
      dailyMinutes: 20,
      locale: 'en',
    });
    expect(enForged.plugin.name).toBe('Linear Algebra');
    expect(enForged.plugin.cards.some((c) => c.title.includes('Overview Map'))).toBe(true);
    expect(enForged.plugin.cards.some((c) => c.renderKind === 'interactive-html' && c.content.includes('Mastery Check'))).toBe(true);
    expect(enForged.plans.every((p) => !/[\u4e00-\u9fa5]/.test(p.text))).toBe(true);

    // 4. POST /api/vault/seed-demo with { locale: 'en' } populates English demo workspace on empty vault
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-en-demo-'));
    const emptyStore = createVaultStore({ vaultDir: emptyDir, seedDemo: false });
    try {
      await emptyStore.init();
      const emptyApp = createApp(emptyStore);
      const seedRes = await emptyApp.request('/api/vault/seed-demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locale: 'en' }),
      });
      expect(seedRes.status).toBe(200);
      const seedJson = (await seedRes.json()) as {
        ok: boolean;
        locale: string;
        plugins: Array<{ name: string; cards: KnowledgeCard[] }>;
        plans: Array<{ text: string }>;
        stickies: Array<{ title: string; text: string }>;
      };
      expect(seedJson.ok).toBe(true);
      expect(seedJson.locale).toBe('en');
      expect(seedJson.plugins.length).toBe(5);
      for (const p of seedJson.plugins) {
        expect(/[\u4e00-\u9fa5]/.test(p.name)).toBe(false);
      }
      for (const plan of seedJson.plans) {
        expect(/[\u4e00-\u9fa5]/.test(plan.text)).toBe(false);
      }
      for (const sticky of seedJson.stickies) {
        expect(/[\u4e00-\u9fa5]/.test(sticky.title)).toBe(false);
      }
    } finally {
      emptyStore.close();
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('supports generic save_reference_note (with LibraryIndex indexing), /compact skill, chat rewind, and manual /compact', async () => {
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const patches: Array<{ kind: string; pluginId?: string }> = [];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        emitTrace: () => {},
        emitStatePatch: (p) => {
          patches.push(p);
        },
      },
      registry,
    );

    // 1. Generic save_reference_note persists Markdown into Reference Library and indexes into LibraryIndex
    expect(tools.save_reference_note).toBeDefined();
    const saveRes = (await tools.save_reference_note.execute!(
      {
        title: 'Attention Scaling Digest',
        content: 'Dividing query-key dot products by sqrt(d_k) prevents softmax saturation during training.',
        sourceUrl: 'https://example.org/notes/attention-scaling',
      },
      { toolCallId: 'ref-note-1', messages: [] },
    )) as { ok: boolean; filename: string; title: string };
    expect(saveRes.ok).toBe(true);
    expect(saveRes.filename).toContain('attention-scaling-digest');
    expect(store.listReferences(plugin.id).some((r) => r.name === saveRes.filename)).toBe(true);
    expect(patches.some((p) => p.kind === 'reference_linked' && p.pluginId === plugin.id)).toBe(true);

    const libIdx = new LibraryIndex();
    const cited = await libIdx.searchLibrary(store, plugin.id, 'softmax saturation');
    expect(cited.citations.some((c) => c.sourceName === saveRes.filename)).toBe(true);

    // 2. `/compact` exposed in GET /api/skills (both zh-CN and en)
    const app = createApp(store);
    const zhSkills = (await (await app.request('/api/skills')).json()) as Array<{
      command: string;
      name: string;
      localAction?: string;
    }>;
    const enSkills = (await (await app.request('/api/skills?locale=en')).json()) as Array<{
      command: string;
      name: string;
      localAction?: string;
    }>;
    expect(zhSkills.find((s) => s.command === '/compact')).toMatchObject({
      name: '压缩上下文',
      localAction: 'compact_chat',
    });
    expect(enSkills.find((s) => s.command === '/compact')).toMatchObject({
      name: 'Compact Context',
      localAction: 'compact_chat',
    });

    // 3. POST /api/chats/:cardId/rewind and POST /api/chats/:cardId/compact
    store.clearChatHistory(card.id);
    for (let i = 1; i <= 4; i++) {
      store.appendChatMessage(card.id, {
        role: 'user',
        content: `Question turn ${i}: explain attention scaling factor sqrt(d_k) in detail ${'x'.repeat(80)}`,
      });
      store.appendChatMessage(card.id, {
        role: 'assistant',
        content: `Answer turn ${i}: dividing dot products by sqrt(d_k) keeps softmax gradients healthy ${'y'.repeat(120)}`,
      });
    }
    expect(store.getChatHistory(card.id)).toHaveLength(8);

    const rewindRes = await app.request(`/api/chats/${card.id}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepCount: 6 }),
    });
    expect(rewindRes.status).toBe(200);
    const rewindJson = (await rewindRes.json()) as { ok: boolean; messages: ChatMessage[] };
    expect(rewindJson.ok).toBe(true);
    expect(rewindJson.messages).toHaveLength(6);
    expect(store.getChatHistory(card.id)).toHaveLength(6);

    const compactRes = await app.request(`/api/chats/${card.id}/compact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pluginId: plugin.id, locale: 'en' }),
    });
    expect(compactRes.status).toBe(200);
    const compactJson = (await compactRes.json()) as {
      ok: boolean;
      messages: ChatMessage[];
      beforeTokens: number;
      afterTokens: number;
      compactedCount: number;
    };
    expect(compactJson.ok).toBe(true);
    expect(compactJson.compactedCount).toBe(4);
    expect(compactJson.messages).toHaveLength(3);
    expect(compactJson.messages[0].content).toContain('Context Handoff');
    expect(compactJson.afterTokens).toBeLessThan(compactJson.beforeTokens);
    expect(store.getChatHistory(card.id)).toHaveLength(3);
  });

  it('forwards fullStream reasoning deltas, tool-call-streaming-start drafting traces, text deltas, and explicit stream errors', async () => {
    const reasoningChunks: string[] = [];
    const textChunks: string[] = [];
    const emittedTraces: Array<Omit<HarnessTraceEvent, 'id' | 'timestamp'>> = [];

    async function* makeHealthyStream() {
      yield { type: 'reasoning', textDelta: '先分析今日待办与' };
      yield { type: 'reasoning', textDelta: '已有卡片分布' };
      yield {
        type: 'tool-call-streaming-start',
        toolName: 'create_plan_item',
        toolCallId: 'call_plan_1',
      };
      yield { type: 'text-delta', textDelta: '已为你排好' };
      yield { type: 'text-delta', textDelta: '今日手账计划！' };
    }

    const okRes = await consumeAiSdkFullStream(makeHealthyStream(), {
      locale: 'zh-CN',
      onReasoningDelta: (d) => {
        reasoningChunks.push(d);
      },
      onTextDelta: (d) => {
        textChunks.push(d);
      },
      emitTrace: (t) => {
        emittedTraces.push(t);
      },
    });

    expect(okRes.aborted).toBe(false);
    expect(okRes.text).toBe('已为你排好今日手账计划！');
    expect(reasoningChunks.join('')).toBe('先分析今日待办与已有卡片分布');
    expect(textChunks.join('')).toBe('已为你排好今日手账计划！');
    expect(okRes.draftedToolCalls).toBe(1);
    expect(emittedTraces).toHaveLength(1);
    expect(emittedTraces[0].type).toBe('tool_call');
    expect(emittedTraces[0].detail).toMatchObject({
      tool: 'create_plan_item',
      toolCallId: 'call_plan_1',
      phase: 'drafting',
    });

    // Error parts MUST throw explicitly rather than being silently swallowed
    async function* makeErrorStream() {
      yield { type: 'reasoning', textDelta: 'thinking...' };
      yield { type: 'error', error: new Error('Upstream gateway 502') };
    }

    await expect(
      consumeAiSdkFullStream(makeErrorStream(), {
        locale: 'en',
        emitTrace: () => {},
      }),
    ).rejects.toThrow('Upstream gateway 502');
  });

  it('serves GET/PUT/DELETE /api/annotations/:targetKey with strict validation and streams GET /api/plugins/:id/references/raw with HTTP 200/206/416 + remote ?token= auth', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];

    // 1. Annotation CRUD + invalid key rejection
    const badKeyRes = await app.request('/api/annotations/..%2Fsecret');
    expect(badKeyRes.status).toBe(400);

    const badLeadingDot = await app.request('/api/annotations/.hidden');
    expect(badLeadingDot.status).toBe(400);

    const targetKey = `card:${card.id}`;
    const emptyGet = await app.request(`/api/annotations/${encodeURIComponent(targetKey)}`);
    expect(emptyGet.status).toBe(200);
    const emptyDoc = (await emptyGet.json()) as { targetKey: string; strokes: unknown[] };
    expect(emptyDoc.targetKey).toBe(targetKey);
    expect(emptyDoc.strokes).toEqual([]);

    const sampleStrokes = [
      {
        id: 'stroke-1',
        tool: 'pencil',
        color: '#1E1D1B',
        width: 2.5,
        opacity: 0.82,
        anchor: { kind: 'card', refWidth: 680 },
        points: [
          [0.1, 0.2, 0.5],
          [0.25, 0.35, 0.7],
          [0.4, 0.3, 0.6],
        ],
        createdAt: new Date().toISOString(),
      },
      {
        id: 'stroke-2',
        tool: 'pen',
        color: '#C82829',
        width: 4.5,
        opacity: 1,
        anchor: { kind: 'card', refWidth: 680 },
        points: [
          [0.2, 0.2, 0.5],
          [0.4, 0.4, 0.8],
        ],
        createdAt: new Date().toISOString(),
      },
    ];

    const putRes = await app.request(`/api/annotations/${encodeURIComponent(targetKey)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strokes: sampleStrokes }),
    });
    expect(putRes.status).toBe(200);
    const putDoc = (await putRes.json()) as { targetKey: string; strokes: Array<{ id: string }>; updatedAt: string };
    expect(putDoc.strokes).toHaveLength(2);
    expect(putDoc.strokes[0].id).toBe('stroke-1');
    expect(putDoc.updatedAt).toBeTruthy();

    const badPutRes = await app.request(`/api/annotations/${encodeURIComponent(targetKey)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strokes: [{ id: '', tool: 'invalid' }] }),
    });
    expect(badPutRes.status).toBe(400);

    const loadedRes = await app.request(`/api/annotations/${encodeURIComponent(targetKey)}`);
    expect(loadedRes.status).toBe(200);
    const loadedDoc = (await loadedRes.json()) as { strokes: Array<{ id: string }> };
    expect(loadedDoc.strokes).toHaveLength(2);

    const delRes = await app.request(`/api/annotations/${encodeURIComponent(targetKey)}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as { ok: boolean; deleted: boolean };
    expect(delJson.ok).toBe(true);
    expect(delJson.deleted).toBe(true);

    // 2. Zero-copy local media streaming: 200 full, 206 partial Range, 416 out-of-range, 404 traversal
    const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-raw-media-'));
    const mp4File = path.join(mediaDir, 'lecture-demo.mp4');
    const payload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', 'ascii');
    fs.writeFileSync(mp4File, payload);
    try {
      store.addLinkedReference(plugin.id, mp4File);

      // 200 OK full stream
      const fullRes = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('lecture-demo.mp4')}`,
      );
      expect(fullRes.status).toBe(200);
      expect(fullRes.headers.get('content-type')).toBe('video/mp4');
      expect(fullRes.headers.get('accept-ranges')).toBe('bytes');
      expect(fullRes.headers.get('content-length')).toBe(String(payload.byteLength));
      expect(Buffer.from(await fullRes.arrayBuffer()).toString('ascii')).toBe(payload.toString('ascii'));

      // 206 Partial Content slice bytes=10-19
      const rangeRes = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('lecture-demo.mp4')}`,
        { headers: { Range: 'bytes=10-19' } },
      );
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get('content-range')).toBe(`bytes 10-19/${payload.byteLength}`);
      expect(rangeRes.headers.get('content-length')).toBe('10');
      expect(Buffer.from(await rangeRes.arrayBuffer()).toString('ascii')).toBe('ABCDEFGHIJ');

      // 206 Open-ended range bytes=52-
      const openRangeRes = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('lecture-demo.mp4')}`,
        { headers: { Range: 'bytes=52-' } },
      );
      expect(openRangeRes.status).toBe(206);
      expect(Buffer.from(await openRangeRes.arrayBuffer()).toString('ascii')).toBe('qrstuvwxyz');

      // 416 Range Not Satisfiable
      const oobRes = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('lecture-demo.mp4')}`,
        { headers: { Range: 'bytes=999-1200' } },
      );
      expect(oobRes.status).toBe(416);
      expect(oobRes.headers.get('content-range')).toBe(`bytes */${payload.byteLength}`);

      // 404 Non-whitelisted / traversal path
      const traversalRes = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('../../settings.json')}`,
      );
      expect(traversalRes.status).toBe(404);

      // 3. Remote access auth middleware allows ?token= specifically on GET .../references/raw
      const token = store.generateRemoteAccessToken();
      store.updateSettings({
        remoteAccess: { enabled: true, publicUrl: 'https://study.example.com', accessToken: token },
      });

      const remoteNoToken = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('lecture-demo.mp4')}`,
        { headers: { 'CF-Connecting-IP': '203.0.113.5' } },
      );
      expect(remoteNoToken.status).toBe(401);

      const remoteQueryToken = await app.request(
        `/api/plugins/${plugin.id}/references/raw?name=${encodeURIComponent('lecture-demo.mp4')}&token=${encodeURIComponent(token)}`,
        { headers: { 'CF-Connecting-IP': '203.0.113.5', Range: 'bytes=0-9' } },
      );
      expect(remoteQueryToken.status).toBe(206);
      expect(Buffer.from(await remoteQueryToken.arrayBuffer()).toString('ascii')).toBe('0123456789');

      // Ensure ?token= is NOT accepted on non-media endpoints like /api/plugins
      const nonMediaQueryToken = await app.request(
        `/api/plugins?token=${encodeURIComponent(token)}`,
        { headers: { 'CF-Connecting-IP': '203.0.113.5' } },
      );
      expect(nonMediaQueryToken.status).toBe(401);
    } finally {
      fs.rmSync(mediaDir, { recursive: true, force: true });
    }
  });

  it('automatically perceives left-pane inkContext & highlight notes in ContextEngine, exposes read_card_annotations tool, and accepts inkContext on /api/agent/chat', async () => {
    const plugin = store.listPlugins()[0];
    const card = store.updateCard(plugin.id, plugin.cards[0].id, {
      highlights: [
        {
          id: 'hl-1',
          text: 'PagedAttention splits KV cache into fixed-size blocks',
          color: 'coral',
          style: 'wavy',
          note: '对照操作系统分页机制理解',
          createdAt: new Date().toISOString(),
        },
      ],
    })!;

    store.saveAnnotationDoc(`card:${card.id}`, [
      {
        id: 'st-persisted-1',
        tool: 'pencil',
        color: '#C82829',
        width: 2.5,
        opacity: 0.82,
        anchor: { kind: 'card', refWidth: 680 },
        points: [
          [0.12, 0.22, 0.5],
          [0.48, 0.34, 0.7],
        ],
        createdAt: new Date().toISOString(),
      },
    ]);

    const engine = new ContextEngine();
    const baseCtx = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '帮我讲讲这里',
      mode: 'explain',
      allowRemoteCompaction: false,
    });

    const liveInkContext = {
      strokeCount: 2,
      toolsUsed: ['pencil' as const, 'arrow' as const],
      colorsUsed: ['#C82829'],
      circledExcerpts: [
        {
          text: 'PagedAttention eliminates external fragmentation via non-contiguous blocks.',
          tools: ['pencil' as const, 'arrow' as const],
          colors: ['#C82829'],
          bbox: [0.1, 0.2, 0.65, 0.36] as [number, number, number, number],
        },
      ],
      updatedAt: new Date().toISOString(),
    };

    const inkCtx = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '我圈出的这一段为什么能消除外部碎片？',
      mode: 'explain',
      inkContext: liveInkContext,
      allowRemoteCompaction: false,
    });

    // Static KV-cache prefix stays byte-for-byte identical
    expect(inkCtx.systemPrefix).toBe(baseCtx.systemPrefix);
    const inkMsgStr = JSON.stringify(inkCtx.messages);
    expect(inkMsgStr).toContain('对照操作系统分页机制理解');
    expect(inkMsgStr).toContain('wavy');
    expect(inkMsgStr).toContain('Live Ink Awareness');
    expect(inkMsgStr).toContain('eliminates external fragmentation');

    // Persisted fallback works even when live inkContext is omitted
    const fallbackCtx = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '看看我标的地方',
      mode: 'explain',
      fallbackAnnotationDoc: store.getAnnotationDoc(`card:${card.id}`),
      allowRemoteCompaction: false,
    });
    expect(JSON.stringify(fallbackCtx.messages)).toContain('Persisted Ink Annotations');
    expect(JSON.stringify(fallbackCtx.messages)).toContain('pencil');

    // Tier-0 read_card_annotations tool (single card + whole plugin)
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );
    expect(tools.read_card_annotations).toBeDefined();

    const singleRes = (await tools.read_card_annotations.execute!(
      { cardId: card.id },
      { toolCallId: 'ann-1', messages: [] },
    )) as {
      ok: boolean;
      highlights: Array<{ note?: string; style?: string }>;
      ink: { strokeCount: number; toolsUsed: string[]; bboxes: Array<{ bbox: number[] }> };
    };
    expect(singleRes.ok).toBe(true);
    expect(singleRes.highlights[0].note).toBe('对照操作系统分页机制理解');
    expect(singleRes.highlights[0].style).toBe('wavy');
    expect(singleRes.ink.strokeCount).toBe(1);
    expect(singleRes.ink.toolsUsed).toEqual(['pencil']);
    expect(singleRes.ink.bboxes[0].bbox).toEqual([0.12, 0.22, 0.48, 0.34]);

    const pluginRes = (await tools.read_card_annotations.execute!(
      {},
      { toolCallId: 'ann-2', messages: [] },
    )) as { ok: boolean; annotatedCardCount: number; cards: Array<{ cardId: string }> };
    expect(pluginRes.ok).toBe(true);
    expect(pluginRes.annotatedCardCount).toBeGreaterThanOrEqual(1);
    expect(pluginRes.cards.some((c) => c.cardId === card.id)).toBe(true);

    // POST /api/agent/chat accepts inkContext cleanly and sets hasInkContext trace detail
    const app = createApp(store);
    const chatRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: card.id,
        message: '解释我圈出的部分',
        mode: 'explain',
        inkContext: liveInkContext,
      }),
    });
    expect(chatRes.status).toBe(200);
    const events = parseSseEvents(await chatRes.text());
    const startEvt = events.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((startEvt?.data as { detail?: { hasInkContext?: boolean } })?.detail?.hasInkContext).toBe(true);
  });

  it('supports Phase 2 pdf-reader cards with pdfMeta and multi-page PDF annotation aggregation', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];

    // 1. Create pdf-reader card via POST /api/plugins/:pluginId/cards with pdfMeta
    const createRes = await app.request(`/api/plugins/${plugin.id}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Attention Paper · PDF 精读',
        tag: 'PDF 精读',
        renderKind: 'pdf-reader',
        bentoSpan: 'feature',
        accent: 'coral',
        estimatedMinutes: 20,
        summary: '逐页精读 Transformer 原论文并圈画关键公式',
        content: '',
        pdfMeta: {
          sourceRefName: 'attention-2017.pdf',
          totalPages: 15,
          lastPage: 3,
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const pdfCard = (await createRes.json()) as KnowledgeCard;
    expect(pdfCard.renderKind).toBe('pdf-reader');
    expect(pdfCard.pdfMeta).toEqual({
      sourceRefName: 'attention-2017.pdf',
      totalPages: 15,
      lastPage: 3,
    });

    // Update pdfMeta.lastPage via PATCH
    const patchRes = await app.request(`/api/plugins/${plugin.id}/cards/${pdfCard.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pdfMeta: { sourceRefName: 'attention-2017.pdf', totalPages: 15, lastPage: 5 },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchedPdfCard = (await patchRes.json()) as KnowledgeCard;
    expect(patchedPdfCard.pdfMeta?.lastPage).toBe(5);

    // 2. Save page-scoped annotations on p1 and p3
    const p1Put = await app.request(
      `/api/annotations/${encodeURIComponent(`pdf:${pdfCard.id}:p1`)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strokes: [
            {
              id: 'pdf-st-1',
              tool: 'pencil',
              color: '#C82829',
              width: 2.5,
              opacity: 0.82,
              anchor: { kind: 'page', targetId: 'p-1', refWidth: 800 },
              points: [
                [0.15, 0.25, 0.5],
                [0.55, 0.35, 0.7],
              ],
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      },
    );
    expect(p1Put.status).toBe(200);

    const p3Put = await app.request(
      `/api/annotations/${encodeURIComponent(`pdf:${pdfCard.id}:p3`)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          strokes: [
            {
              id: 'pdf-st-2',
              tool: 'arrow',
              color: '#1D4ED8',
              width: 4.5,
              opacity: 1,
              anchor: { kind: 'page', targetId: 'p-3', refWidth: 800 },
              points: [
                [0.2, 0.4, 0.6],
                [0.6, 0.45, 0.6],
              ],
              createdAt: new Date().toISOString(),
            },
          ],
        }),
      },
    );
    expect(p3Put.status).toBe(200);

    // 3. read_card_annotations aggregates all pdf:<cardId>:* pages cleanly
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: pdfCard.id,
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );
    const singlePdfAnn = (await tools.read_card_annotations.execute!(
      { cardId: pdfCard.id },
      { toolCallId: 'pdf-ann-1', messages: [] },
    )) as {
      ok: boolean;
      renderKind: string;
      pdfMeta?: { sourceRefName: string; lastPage?: number };
      ink: { strokeCount: number; annotatedPages?: string[]; toolsUsed: string[]; colorsUsed: string[] };
    };
    expect(singlePdfAnn.ok).toBe(true);
    expect(singlePdfAnn.renderKind).toBe('pdf-reader');
    expect(singlePdfAnn.pdfMeta?.lastPage).toBe(5);
    expect(singlePdfAnn.ink.strokeCount).toBe(2);
    expect(singlePdfAnn.ink.annotatedPages).toEqual(['p1', 'p3']);
    expect(singlePdfAnn.ink.toolsUsed).toEqual(expect.arrayContaining(['pencil', 'arrow']));

    // 4. ContextEngine persisted PDF fallback includes annotatedPages & pdfMeta without changing static prefix
    const engine = new ContextEngine();
    const pdfBuilt = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card: patchedPdfCard,
      history: [],
      userMessage: '第 3 页那个公式怎么推导？',
      mode: 'explain',
      fallbackAnnotationDocs: store.listAnnotationDocsByPrefix(`pdf:${pdfCard.id}:`),
      allowRemoteCompaction: false,
    });
    const pdfMsgs = JSON.stringify(pdfBuilt.messages);
    expect(pdfMsgs).toContain('attention-2017.pdf');
    expect(pdfMsgs).toContain('p1, p3');
    expect(pdfMsgs).toContain('Persisted Ink Annotations');
  });

  it('supports Phase 3 bidirectional delta sync routes (/api/sync/snapshot, /changes, /push stroke-union & tombstones), Capacitor CORS preflight, and remote auth enforcement', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];

    // 1. CORS preflight for Android Capacitor (capacitor://localhost)
    const preflightRes = await app.request('/api/sync/push', {
      method: 'OPTIONS',
      headers: {
        Origin: 'capacitor://localhost',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type, x-markloop-token, authorization',
      },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    const allowHeaders = (preflightRes.headers.get('access-control-allow-headers') || '').toLowerCase();
    expect(allowHeaders).toContain('x-markloop-token');
    expect(allowHeaders).toContain('authorization');

    // 2. Initial snapshot
    const snapRes = await app.request('/api/sync/snapshot');
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as {
      serverRev: number;
      plugins: Array<{ id: string }>;
      stickies: Array<{ id: string }>;
      annotations: Record<string, unknown>;
    };
    expect(snap.serverRev).toBeGreaterThanOrEqual(1);
    expect(snap.plugins.length).toBeGreaterThanOrEqual(5);

    // Invalid sinceRev returns 400 cleanly
    const badSinceRes = await app.request('/api/sync/changes?sinceRev=-5');
    expect(badSinceRes.status).toBe(400);

    // 3. PC draws stroke-pc-1 on pdf:<card.id>:p1; iPad offline pushes stroke-ipad-1 to same page -> stroke-set union merge!
    const targetKey = `pdf:${card.id}:p1`;
    const pcStrokeTime = new Date(Date.now() - 2000).toISOString();
    const ipadStrokeTime = new Date().toISOString();
    store.saveAnnotationDoc(targetKey, [
      {
        id: 'stroke-pc-1',
        tool: 'pen',
        color: '#1E1D1B',
        width: 4.5,
        opacity: 1,
        anchor: { kind: 'page', targetId: 'p-1', refWidth: 800 },
        points: [
          [0.1, 0.2, 0.5],
          [0.3, 0.25, 0.6],
        ],
        createdAt: pcStrokeTime,
      },
    ]);
    const revBeforePush = store.getSyncSnapshot().serverRev;

    // Also create a sticky that the client will delete via sync tombstone
    const doomedSticky = store.createSticky({
      title: '待同步删除便签',
      text: '验证 tombstone 传播',
      accent: 'cream',
    });

    const pushRes = await app.request('/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'ipad-air-pencil',
        baseRev: revBeforePush,
        annotations: [
          {
            targetKey,
            updatedAt: ipadStrokeTime,
            strokes: [
              {
                id: 'stroke-ipad-1',
                tool: 'pencil',
                color: '#C82829',
                width: 2.5,
                opacity: 0.82,
                anchor: { kind: 'page', targetId: 'p-1', refWidth: 800 },
                points: [
                  [0.5, 0.4, 0.7],
                  [0.7, 0.45, 0.8],
                ],
                createdAt: ipadStrokeTime,
              },
            ],
          },
        ],
        deletions: [
          {
            kind: 'sticky',
            id: doomedSticky.id,
            deletedAt: new Date(Date.now() + 1000).toISOString(),
          },
        ],
      }),
    });
    expect(pushRes.status).toBe(200);
    const pushJson = (await pushRes.json()) as {
      serverRev: number;
      applied: { annotations: number; deletions: number };
      mergedAnnotations: Record<string, { strokes: Array<{ id: string }> }>;
    };
    expect(pushJson.applied.annotations).toBe(1);
    expect(pushJson.applied.deletions).toBe(1);
    const mergedIds = pushJson.mergedAnnotations[targetKey].strokes.map((s) => s.id);
    expect(mergedIds).toEqual(['stroke-pc-1', 'stroke-ipad-1']);

    // 4. Incremental /api/sync/changes?sinceRev=... returns merged annotation + sticky tombstone
    const deltaRes = await app.request(`/api/sync/changes?sinceRev=${revBeforePush}`);
    expect(deltaRes.status).toBe(200);
    const deltaJson = (await deltaRes.json()) as {
      serverRev: number;
      fullResyncRequired: boolean;
      annotations: Record<string, { strokes: Array<{ id: string }> }>;
      tombstones: Array<{ kind: string; id: string }>;
    };
    expect(deltaJson.fullResyncRequired).toBe(false);
    expect(deltaJson.annotations[targetKey].strokes.map((s) => s.id)).toEqual([
      'stroke-pc-1',
      'stroke-ipad-1',
    ]);
    expect(
      deltaJson.tombstones.some((t) => t.kind === 'sticky' && t.id === doomedSticky.id),
    ).toBe(true);

    // Invalid annotation key inside push rejected with 400
    const badPushRes = await app.request('/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        annotations: [{ targetKey: '../escape', updatedAt: ipadStrokeTime, strokes: [] }],
      }),
    });
    expect(badPushRes.status).toBe(400);

    // 5. Remote access auth enforcement on sync endpoints (401 without token, 200 with X-MarkLoop-Token)
    const token = store.generateRemoteAccessToken();
    store.updateSettings({
      remoteAccess: { enabled: true, publicUrl: 'https://study.example.com', accessToken: token },
    });

    const remoteSyncDenied = await app.request('/api/sync/snapshot', {
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
    });
    expect(remoteSyncDenied.status).toBe(401);

    const remoteSyncAllowed = await app.request('/api/sync/snapshot', {
      headers: {
        'CF-Connecting-IP': '203.0.113.9',
        'X-MarkLoop-Token': token,
      },
    });
    expect(remoteSyncAllowed.status).toBe(200);

    const localSyncAllowed = await app.request('/api/sync/snapshot');
    expect(localSyncAllowed.status).toBe(200);
  });

  it('supports multi-session chat history REST routes, ?archive=1, /resume skill, and os-home multi-turn persistence', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];

    // 1. /resume skill exposed in both zh-CN and en via GET /api/skills
    const zhSkills = (await (await app.request('/api/skills')).json()) as Array<{
      command: string;
      name: string;
      description: string;
      category: string;
      localAction?: string;
    }>;
    const enSkills = (await (await app.request('/api/skills?locale=en')).json()) as Array<{
      command: string;
      name: string;
      description: string;
      category: string;
      localAction?: string;
    }>;
    expect(zhSkills.find((s) => s.command === '/resume')).toMatchObject({
      name: '恢复历史会话',
      category: 'session',
      localAction: 'resume_chat',
    });
    const enResume = enSkills.find((s) => s.command === '/resume');
    expect(enResume).toMatchObject({
      name: 'Resume Session',
      category: 'session',
      localAction: 'resume_chat',
    });
    expect(/[\u4e00-\u9fa5]/.test(enResume!.description)).toBe(false);

    // 2. Card multi-session workflow: seed thread 1, start new session, seed thread 2, resume back & forth
    store.appendChatMessage(card.id, { role: 'user', content: '第一轮：KV Cache 为什么省钱？' });
    store.appendChatMessage(card.id, { role: 'assistant', content: '因为静态前缀可重复命中缓存。' });

    const list1Res = await app.request(`/api/chats/${card.id}/sessions`);
    expect(list1Res.status).toBe(200);
    const list1 = (await list1Res.json()) as {
      activeSessionId: string | null;
      sessions: ChatSessionSummary[];
    };
    expect(list1.activeSessionId).toBeTruthy();
    expect(list1.sessions).toHaveLength(1);
    const firstSessionId = list1.activeSessionId!;

    // Start a fresh session (archives session 1 without data loss)
    const newSessRes = await app.request(`/api/chats/${card.id}/sessions/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '第二轮主题讨论' }),
    });
    expect(newSessRes.status).toBe(201);
    const newSess = (await newSessRes.json()) as {
      session: ChatSessionSummary;
      sessions: ChatSessionSummary[];
      messages: ChatMessage[];
    };
    expect(newSess.messages).toEqual([]);
    expect(newSess.session.title).toBe('第二轮主题讨论');
    expect(newSess.sessions).toHaveLength(2);
    const secondSessionId = newSess.session.id;

    store.appendChatMessage(card.id, { role: 'user', content: '第二轮：如何压缩长对话？' });
    store.appendChatMessage(card.id, { role: 'assistant', content: '触发上下文摘要交接。' });

    // Resume first session -> restores original 2 messages
    const resume1Res = await app.request(
      `/api/chats/${card.id}/sessions/${firstSessionId}/resume`,
      { method: 'POST' },
    );
    expect(resume1Res.status).toBe(200);
    const resumed1 = (await resume1Res.json()) as {
      session: ChatSessionSummary;
      sessions: ChatSessionSummary[];
      messages: ChatMessage[];
    };
    expect(resumed1.session.id).toBe(firstSessionId);
    expect(resumed1.messages).toHaveLength(2);
    expect(resumed1.messages[0].content).toContain('KV Cache');

    // Resume missing session -> 404
    const resumeMissing = await app.request(
      `/api/chats/${card.id}/sessions/sess-does-not-exist/resume`,
      { method: 'POST' },
    );
    expect(resumeMissing.status).toBe(404);

    // Rename session -> 200, blank title -> 400, missing session -> 404
    const renameRes = await app.request(`/api/chats/${card.id}/sessions/${secondSessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '上下文压缩专题' }),
    });
    expect(renameRes.status).toBe(200);
    const renamed = (await renameRes.json()) as ChatSessionSummary;
    expect(renamed.title).toBe('上下文压缩专题');

    const badRename = await app.request(`/api/chats/${card.id}/sessions/${secondSessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '   ' }),
    });
    expect(badRename.status).toBe(400);

    const missingRename = await app.request(`/api/chats/${card.id}/sessions/sess-nope`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '不存在' }),
    });
    expect(missingRename.status).toBe(404);

    // DELETE /api/chats/:cardId?archive=1 archives active chat instead of destroying it
    const archiveClearRes = await app.request(`/api/chats/${card.id}?archive=1`, {
      method: 'DELETE',
    });
    expect(archiveClearRes.status).toBe(200);
    const archiveClearJson = (await archiveClearRes.json()) as {
      ok: boolean;
      sessions: ChatSessionSummary[];
    };
    expect(archiveClearJson.ok).toBe(true);
    expect(archiveClearJson.sessions.some((s) => s.id === firstSessionId)).toBe(true);
    expect(archiveClearJson.sessions.some((s) => s.id === secondSessionId)).toBe(true);
    expect(store.getChatHistory(card.id)).toHaveLength(0);

    // Delete second session explicitly -> removed cleanly
    const delSessRes = await app.request(`/api/chats/${card.id}/sessions/${secondSessionId}`, {
      method: 'DELETE',
    });
    expect(delSessRes.status).toBe(200);
    const delSessJson = (await delSessRes.json()) as {
      activeSessionId: string | null;
      sessions: ChatSessionSummary[];
      messages: ChatMessage[];
    };
    expect(delSessJson.sessions.some((s) => s.id === secondSessionId)).toBe(false);
    expect(delSessJson.sessions.some((s) => s.id === firstSessionId)).toBe(true);

    // Plain DELETE /api/chats/:cardId (without ?archive=1) stays backward-compatible
    await app.request(`/api/chats/${card.id}/sessions/${firstSessionId}/resume`, {
      method: 'POST',
    });
    const plainClearRes = await app.request(`/api/chats/${card.id}`, { method: 'DELETE' });
    expect(plainClearRes.status).toBe(200);
    expect(await plainClearRes.json()).toEqual({ ok: true });
    expect(store.getChatHistory(card.id)).toHaveLength(0);

    // 3. Home OS Command Bar (`POST /api/agent/os-command`) persists to `os-home` & injects prior turns
    const osTurn1Res = await app.request('/api/agent/os-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '帮我安排今天 30 分钟复习重点' }),
    });
    expect(osTurn1Res.status).toBe(200);
    const osTurn1Events = parseSseEvents(await osTurn1Res.text());
    const turn1Start = osTurn1Events.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((turn1Start?.data as { detail?: { priorHistoryCount?: number } })?.detail?.priorHistoryCount).toBe(0);

    const osHistoryAfter1 = (await (await app.request('/api/chats/os-home')).json()) as ChatMessage[];
    expect(osHistoryAfter1).toHaveLength(2);
    expect(osHistoryAfter1[0].role).toBe('user');
    expect(osHistoryAfter1[0].content).toBe('帮我安排今天 30 分钟复习重点');
    expect(osHistoryAfter1[1].role).toBe('assistant');

    const osTurn2Res = await app.request('/api/agent/os-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '顺便把第一项拆成 10 分钟微任务' }),
    });
    expect(osTurn2Res.status).toBe(200);
    const osTurn2Events = parseSseEvents(await osTurn2Res.text());
    const turn2Start = osTurn2Events.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((turn2Start?.data as { detail?: { priorHistoryCount?: number } })?.detail?.priorHistoryCount).toBe(2);

    const osHistoryAfter2 = (await (await app.request('/api/chats/os-home')).json()) as ChatMessage[];
    expect(osHistoryAfter2).toHaveLength(4);

    // Archive & start a fresh os-home session, run a command, then /resume original os-home session
    const osSessionsBefore = (await (
      await app.request('/api/chats/os-home/sessions')
    ).json()) as { activeSessionId: string | null; sessions: ChatSessionSummary[] };
    const firstOsSessionId = osSessionsBefore.activeSessionId!;
    expect(firstOsSessionId).toBeTruthy();

    const newOsSessRes = await app.request('/api/chats/os-home/sessions/new', {
      method: 'POST',
    });
    expect(newOsSessRes.status).toBe(201);

    const osTurn3Res = await app.request('/api/agent/os-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '新建一个线性代数插件' }),
    });
    expect(osTurn3Res.status).toBe(200);
    const osTurn3Events = parseSseEvents(await osTurn3Res.text());
    const turn3Start = osTurn3Events.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((turn3Start?.data as { detail?: { priorHistoryCount?: number } })?.detail?.priorHistoryCount).toBe(0);

    const resumeOsRes = await app.request(`/api/chats/os-home/sessions/${firstOsSessionId}/resume`, {
      method: 'POST',
    });
    expect(resumeOsRes.status).toBe(200);
    const resumedOs = (await resumeOsRes.json()) as {
      session: ChatSessionSummary;
      messages: ChatMessage[];
    };
    expect(resumedOs.session.id).toBe(firstOsSessionId);
    expect(resumedOs.messages).toHaveLength(4);
    expect(resumedOs.messages[0].content).toBe('帮我安排今天 30 分钟复习重点');
  });

  it('exposes MarkLoop interactive lab design tokens, /lab built-in skill (zh-CN & en), and enriched create_card / patch_card_html tool specs', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];

    // 1. Single-source-of-truth MarkLoop sketch design specs (zh-CN & en)
    for (const token of [
      '#FAF6EC',
      '#FFFDF7',
      '#1E1D1B',
      '#5A5448',
      '#FFF6D1',
      '#D9F5E3',
      '#D9EEFF',
      '#E8DDFD',
      '#FFDAD6',
      '3px 3px 0 #1E1D1B',
      'tabular-nums',
      'localStorage',
      'LearningBridge',
      'askAI',
      'copyText',
      'getSelection',
    ]) {
      expect(MARKLOOP_INTERACTIVE_LAB_SPEC).toContain(token);
      expect(MARKLOOP_INTERACTIVE_LAB_SPEC_EN).toContain(token);
    }
    expect(/[\u4e00-\u9fa5]/.test(MARKLOOP_INTERACTIVE_LAB_SPEC_EN)).toBe(false);

    // 2. /lab built-in skill appears right after /card in both zh-CN and en
    const zhSkills = (await (await app.request('/api/skills')).json()) as Array<{
      id: string;
      command: string;
      name: string;
      description: string;
      category: string;
      promptTemplate: string;
    }>;
    const enSkills = (await (await app.request('/api/skills?locale=en')).json()) as Array<{
      id: string;
      command: string;
      name: string;
      description: string;
      category: string;
      promptTemplate: string;
    }>;

    const zhCardIdx = zhSkills.findIndex((s) => s.command === '/card');
    const zhLabIdx = zhSkills.findIndex((s) => s.command === '/lab');
    expect(zhCardIdx).toBeGreaterThanOrEqual(0);
    expect(zhLabIdx).toBe(zhCardIdx + 1);
    expect(zhSkills[zhLabIdx]).toMatchObject({
      id: 'skill-lab',
      command: '/lab',
      name: '做互动实验卡',
      category: 'create',
    });
    expect(zhSkills[zhLabIdx].promptTemplate).toContain('#FAF6EC');
    expect(zhSkills[zhLabIdx].promptTemplate).toContain('interactive-html');
    expect(zhSkills[zhLabIdx].promptTemplate).toContain('LearningBridge');

    const enCardIdx = enSkills.findIndex((s) => s.command === '/card');
    const enLabIdx = enSkills.findIndex((s) => s.command === '/lab');
    expect(enLabIdx).toBe(enCardIdx + 1);
    expect(enSkills[enLabIdx]).toMatchObject({
      id: 'skill-lab',
      command: '/lab',
      name: 'Build Interactive Lab',
      category: 'create',
    });
    expect(enSkills[enLabIdx].promptTemplate).toContain('#FAF6EC');
    expect(enSkills[enLabIdx].promptTemplate).toContain('LearningBridge');
    expect(/[\u4e00-\u9fa5]/.test(enSkills[enLabIdx].name)).toBe(false);
    expect(/[\u4e00-\u9fa5]/.test(enSkills[enLabIdx].description)).toBe(false);
    expect(/[\u4e00-\u9fa5]/.test(enSkills[enLabIdx].promptTemplate)).toBe(false);

    // 3. Stable system prefix includes interactive-html creative autonomy + MarkLoop palette deterministically
    const prefixA = buildStableSystemPrefix(plugin);
    const prefixB = buildStableSystemPrefix(plugin);
    expect(prefixA).toBe(prefixB);
    expect(prefixA).toContain('#FAF6EC');
    expect(prefixA).toContain('#1E1D1B');
    expect(prefixA).toContain('LearningBridge');

    // 4. create_card & patch_card_html tool specs include MarkLoop sketch tokens & LearningBridge
    const registry = createDefaultToolRegistry();
    const createCardTool = registry.getTool('create_card');
    const patchHtmlTool = registry.getTool('patch_card_html');
    expect(createCardTool).toBeDefined();
    expect(patchHtmlTool).toBeDefined();

    for (const toolDef of [createCardTool!, patchHtmlTool!]) {
      expect(toolDef.description).toContain('#FAF6EC');
      expect(toolDef.description).toContain('#1E1D1B');
      expect(toolDef.description).toContain('LearningBridge');
      expect(toolDef.description).toContain('askAI');
      expect(toolDef.description).toContain('copyText');
    }

    const createCardShape = (createCardTool!.parameters as z.ZodObject<Record<string, z.ZodTypeAny>>).shape;
    const patchHtmlShape = (patchHtmlTool!.parameters as z.ZodObject<Record<string, z.ZodTypeAny>>).shape;
    expect(createCardShape.content.description).toContain('#FAF6EC');
    expect(createCardShape.content.description).toContain('#1E1D1B');
    expect(createCardShape.content.description).toContain('LearningBridge');
    expect(patchHtmlShape.newHtml.description).toContain('#FAF6EC');
    expect(patchHtmlShape.newHtml.description).toContain('#1E1D1B');
    expect(patchHtmlShape.newHtml.description).toContain('LearningBridge');
  });

  it('supports live model discovery for Anthropic & Google (with fallbacks) and emits vendor-neutral offline replies without OpenCode/oc_api copy', async () => {
    // 1. Live Anthropic GET <baseUrl>/models with x-api-key + anthropic-version headers
    const anthCalls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockAnthropicFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      anthCalls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return new Response(
        JSON.stringify({
          data: [
            { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' },
            { id: 'claude-3-7-sonnet-20250219', display_name: 'Claude 3.7 Sonnet' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const anthLive = await fetchAvailableModels(
      makeBaseSettings({
        primary: {
          provider: 'anthropic',
          apiKey: 'anth-test-token',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4-20250514',
        },
      }),
      'primary',
      mockAnthropicFetch,
    );
    expect(anthLive.ok).toBe(true);
    expect(anthCalls[0].url).toBe('https://api.anthropic.com/v1/models');
    expect(anthCalls[0].headers['x-api-key']).toBe('anth-test-token');
    expect(anthCalls[0].headers['anthropic-version']).toBe('2023-06-01');
    expect(anthLive.models).toEqual(['claude-3-7-sonnet-20250219', 'claude-sonnet-4-20250514']);

    // Anthropic error / missing key falls back gracefully to known Claude models
    const anthFailFetch = (async () => new Response('unauthorized', { status: 401 })) as typeof fetch;
    const anthFallback = await fetchAvailableModels(
      makeBaseSettings({
        primary: {
          provider: 'anthropic',
          apiKey: 'bad-key',
          baseUrl: 'https://api.anthropic.com/v1',
          model: 'claude-3-7-sonnet-latest',
        },
      }),
      'primary',
      anthFailFetch,
    );
    expect(anthFallback.ok).toBe(true);
    expect(anthFallback.models).toContain('claude-3-7-sonnet-latest');

    // 2. Live Google GET <baseUrl>/models?key=... strips models/ prefix and filters generateContent
    const googleUrls: string[] = [];
    const mockGoogleFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      googleUrls.push(url);
      return new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-pro',
              displayName: 'Gemini 2.5 Pro',
              inputTokenLimit: 1_048_576,
              outputTokenLimit: 65_536,
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            },
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              inputTokenLimit: 1_048_576,
              outputTokenLimit: 65_536,
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Text Embedding 004',
              supportedGenerationMethods: ['embedContent'],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const googleLive = await fetchAvailableModels(
      makeBaseSettings({
        vision: {
          enabled: true,
          provider: 'google',
          apiKey: 'g-test-token',
          baseUrl: 'https://generativelanguage.googleapis.com',
          model: 'gemini-2.5-flash',
        },
      }),
      'vision',
      mockGoogleFetch,
    );
    expect(googleLive.ok).toBe(true);
    expect(googleUrls[0]).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models?key=g-test-token',
    );
    expect(googleLive.models).toEqual(['gemini-2.5-flash', 'gemini-2.5-pro']);
    expect(googleLive.models).not.toContain('text-embedding-004');
    expect(googleLive.modelDetails.find((m) => m.id === 'gemini-2.5-pro')?.contextWindow).toBe(
      1_048_576,
    );

    // Google network failure / missing key falls back gracefully to known Gemini models
    const googleFallback = await fetchAvailableModels(
      makeBaseSettings({
        primary: {
          provider: 'google',
          apiKey: '',
          baseUrl: '',
          model: 'gemini-2.0-flash',
        },
      }),
      'primary',
    );
    expect(googleFallback.ok).toBe(true);
    expect(googleFallback.models).toContain('gemini-2.0-flash');

    // 3. Offline card chat & Home OS command replies contain zero OpenCode / oc_api copy
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const offlineCard = await runAgentLoop(store, {
      pluginId: plugin.id,
      cardId: card.id,
      message: '请概括核心机制',
      mode: 'explain',
    });
    expect(offlineCard.offlineMode).toBe(true);
    expect(offlineCard.message.content).not.toMatch(/OpenCode|oc_api/i);
    expect(offlineCard.message.content).toContain('API & 手机扫码');

    const offlineOs = await runOSHarnessLoop(store, {
      message: '帮我安排今天学习计划',
      mode: 'auto',
    });
    expect(offlineOs.offlineMode).toBe(true);
    expect(offlineOs.message.content).not.toMatch(/OpenCode|oc_api/i);
    expect(offlineOs.message.content).toContain('API & 手机扫码');
  });

  it('supports cross-card plugin-<id> continuous chat scope, card-grouped /api/plugins/:id/chat-sessions, cross-card context prefixing, and compact/rewind on plugin scope', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    expect(plugin.cards.length).toBeGreaterThanOrEqual(2);
    const cardA = plugin.cards[0];
    const cardB = plugin.cards[1];
    const pluginScopeId = `plugin-${plugin.id}`;

    // 1. Unknown plugin returns 404 on GET /api/plugins/:pluginId/chat-sessions
    const missingPluginRes = await app.request('/api/plugins/plugin-does-not-exist/chat-sessions');
    expect(missingPluginRes.status).toBe(404);

    // 2. Reject invalid chatScopeId (cross-plugin or traversal) with 400 on HTTP & throw in runAgentLoop
    const badScopeRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: cardA.id,
        chatScopeId: 'plugin-other-evil',
        message: '不应该写入其他插件',
      }),
    });
    expect(badScopeRes.status).toBe(400);

    await expect(
      runAgentLoop(store, {
        pluginId: plugin.id,
        cardId: cardA.id,
        chatScopeId: '../escape',
        message: '非法路径',
        mode: 'explain',
      }),
    ).rejects.toThrow(/Invalid chatScopeId/);

    // 3. Turn 1 on Card A inside plugin-<id> scope attaches cardId & cardTitle on user + assistant messages
    const turnARes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: cardA.id,
        chatScopeId: pluginScopeId,
        message: '在第一张卡里聊聊核心预算机制',
        mode: 'explain',
      }),
    });
    expect(turnARes.status).toBe(200);
    const turnAEvents = parseSseEvents(await turnARes.text());
    const turnAStart = turnAEvents.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((turnAStart?.data as { detail?: { chatScopeId?: string } })?.detail?.chatScopeId).toBe(
      pluginScopeId,
    );

    // 4. Turn 2 on Card B inside the SAME plugin-<id> scope carries continuity across cards!
    const turnBRes = await runAgentLoop(store, {
      pluginId: plugin.id,
      cardId: cardB.id,
      chatScopeId: pluginScopeId,
      message: '结合刚才那张卡，对比现在这张卡的前缀稳定规则',
      mode: 'explain',
    });
    expect(turnBRes.message.cardId).toBe(cardB.id);
    expect(turnBRes.message.cardTitle).toBe(cardB.title);

    const pluginHistory = store.getChatHistory(pluginScopeId);
    expect(pluginHistory).toHaveLength(4);
    expect(pluginHistory[0]).toMatchObject({
      role: 'user',
      cardId: cardA.id,
      cardTitle: cardA.title,
    });
    expect(pluginHistory[1]).toMatchObject({
      role: 'assistant',
      cardId: cardA.id,
      cardTitle: cardA.title,
    });
    expect(pluginHistory[2]).toMatchObject({
      role: 'user',
      cardId: cardB.id,
      cardTitle: cardB.title,
    });
    expect(pluginHistory[3]).toMatchObject({
      role: 'assistant',
      cardId: cardB.id,
      cardTitle: cardB.title,
    });
    // Per-card scope for Card A & Card B stays cleanly untouched by plugin-<id> turns
    expect(store.getChatHistory(cardA.id)).toHaveLength(0);
    expect(store.getChatHistory(cardB.id)).toHaveLength(0);

    // 5. ContextEngine prefixes cross-card prior user turns with `[卡片: <Card A title>] ` while preserving stable systemPrefix
    const engine = new ContextEngine();
    const builtOnCardB = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card: cardB,
      history: pluginHistory,
      userMessage: '继续追问两者关系',
      mode: 'explain',
      allowRemoteCompaction: false,
    });
    expect(builtOnCardB.systemPrefix).toBe(buildStableSystemPrefix(plugin));
    const userTurnsInPrompt = builtOnCardB.messages
      .filter((m) => m.role === 'user' && typeof m.content === 'string')
      .map((m) => m.content as string);
    expect(userTurnsInPrompt.some((c) => c.startsWith(`[卡片: ${cardA.title}] 在第一张卡里聊聊核心预算机制`))).toBe(true);
    // Same-card prior user turn (Card B while on Card B) is NOT redundantly prefixed
    expect(userTurnsInPrompt.some((c) => c === '结合刚才那张卡，对比现在这张卡的前缀稳定规则')).toBe(true);

    // 6. Seed a card-scoped chat on Card A and verify GET /api/plugins/:pluginId/chat-sessions groups plugin first + card groups
    store.appendChatMessage(cardA.id, { role: 'user', content: '单卡问答：A 的边界条件？' });
    store.appendChatMessage(cardA.id, { role: 'assistant', content: '注意阈值设置。' });

    const groupedRes = await app.request(`/api/plugins/${plugin.id}/chat-sessions`);
    expect(groupedRes.status).toBe(200);
    const grouped = (await groupedRes.json()) as {
      pluginId: string;
      pluginScopeId: string;
      groups: Array<{
        scopeId: string;
        scopeKind: 'plugin' | 'card';
        cardId?: string;
        label: string;
        sessions: ChatSessionSummary[];
      }>;
    };
    expect(grouped.pluginId).toBe(plugin.id);
    expect(grouped.pluginScopeId).toBe(pluginScopeId);
    expect(grouped.groups.length).toBe(2);
    expect(grouped.groups[0].scopeKind).toBe('plugin');
    expect(grouped.groups[0].scopeId).toBe(pluginScopeId);
    expect(grouped.groups[0].sessions.length).toBe(1);
    expect(grouped.groups[1].scopeKind).toBe('card');
    expect(grouped.groups[1].cardId).toBe(cardA.id);

    // 7. POST /api/chats/plugin-<id>/compact and /rewind work cleanly on plugin scope
    store.appendChatMessage(pluginScopeId, {
      role: 'user',
      content: `再补充一轮关于跨卡上下文长度的详细讨论 ${'z'.repeat(120)}`,
      cardId: cardB.id,
      cardTitle: cardB.title,
    });
    store.appendChatMessage(pluginScopeId, {
      role: 'assistant',
      content: `跨卡串联通过统一作用域保存历史 ${'w'.repeat(120)}`,
      cardId: cardB.id,
      cardTitle: cardB.title,
    });
    expect(store.getChatHistory(pluginScopeId)).toHaveLength(6);

    const compactPluginRes = await app.request(`/api/chats/${pluginScopeId}/compact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pluginId: plugin.id, locale: 'zh-CN' }),
    });
    expect(compactPluginRes.status).toBe(200);
    const compactPluginJson = (await compactPluginRes.json()) as {
      ok: boolean;
      messages: ChatMessage[];
      compactedCount: number;
      afterTokens: number;
      beforeTokens: number;
    };
    expect(compactPluginJson.ok).toBe(true);
    expect(compactPluginJson.compactedCount).toBe(4);
    expect(compactPluginJson.messages).toHaveLength(3);
    expect(compactPluginJson.afterTokens).toBeLessThan(compactPluginJson.beforeTokens);

    const rewindPluginRes = await app.request(`/api/chats/${pluginScopeId}/rewind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepCount: 1 }),
    });
    expect(rewindPluginRes.status).toBe(200);
    const rewindPluginJson = (await rewindPluginRes.json()) as {
      ok: boolean;
      messages: ChatMessage[];
    };
    expect(rewindPluginJson.ok).toBe(true);
    expect(rewindPluginJson.messages).toHaveLength(1);
    expect(store.getChatHistory(pluginScopeId)).toHaveLength(1);
  });

  it('supports Wave 1 HTML static validation, read_card paging, patch_card_html atomic multi-edit, and _runtimeErrors in ContextEngine', async () => {
    // 1. validateInteractiveHtml unit coverage (parse-only, never executes!)
    const validHtml = [
      '<!doctype html><html><body>',
      '<script type="application/json">{"not":"js", "broken": [1,2,3]}</script>',
      '<script type="text/template"><div>{{unclosed</script>',
      '<script>const x = 1 + 2; function greet(n) { return "hi " + n; }</script>',
      '</body></html>',
    ].join('\n');
    expect(validateInteractiveHtml(validHtml)).toEqual({ ok: true, errors: [], warnings: [] });

    const brokenJsHtml = [
      '<!doctype html><html><body>',
      '<script>',
      'const ok = 1;',
      'const broken = ;',
      '</script>',
      '</body></html>',
    ].join('\n');
    const brokenRes = validateInteractiveHtml(brokenJsHtml);
    expect(brokenRes.ok).toBe(false);
    expect(brokenRes.errors.length).toBe(1);
    expect(brokenRes.errors[0]).toContain('Script block #1');
    expect(brokenRes.errors[0]).toMatch(/line \d+/i);

    const unclosedRes = validateInteractiveHtml('<html><body><script>const a = 1;</body></html>');
    expect(unclosedRes.ok).toBe(false);
    expect(unclosedRes.errors[0]).toContain('Unclosed <script>');

    const strayCloseRes = validateInteractiveHtml('<html><body></script></body></html>');
    expect(strayCloseRes.ok).toBe(false);
    expect(strayCloseRes.errors[0]).toContain('Unmatched </script>');

    const cdnWarnRes = validateInteractiveHtml(
      '<html><head><link rel="stylesheet" href="https://cdn.example.com/app.css"></head><body><script src="https://cdn.example.com/lib.js"></script><script>const ok = true;</script></body></html>',
    );
    expect(cdnWarnRes.ok).toBe(true);
    expect(cdnWarnRes.warnings.length).toBe(2);

    // 2. Wire validation into create_card, update_card, and patch_card_html (reject without mutating or saving revision)
    const plugin = store.listPlugins()[0];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );

    const cardCountBefore = store.getPlugin(plugin.id)!.cards.length;
    const rejectedCreate = (await tools.create_card.execute!(
      {
        title: '损坏互动卡',
        tag: '实验',
        summary: '不应写入',
        renderKind: 'interactive-html',
        content: brokenJsHtml,
      },
      { toolCallId: 'w1-create-bad', messages: [] },
    )) as { ok: boolean; validationFailed?: boolean; errors?: string[] };
    expect(rejectedCreate.ok).toBe(false);
    expect(rejectedCreate.validationFailed).toBe(true);
    expect(rejectedCreate.errors!.length).toBeGreaterThan(0);
    expect(store.getPlugin(plugin.id)!.cards.length).toBe(cardCountBefore);

    // Create valid large interactive card (>15,000 chars) to test read_card paging + update_card/patch_card_html
    const filler = `<!-- ${'A'.repeat(15_200)} -->`;
    const largeHtml = `<!doctype html><html><body><h1>V1 Title</h1><p>Status: INIT</p>${filler}<script>const mode = "INIT";</script></body></html>`;
    const createdCardRes = (await tools.create_card.execute!(
      {
        title: '大型互动实验卡',
        tag: '实验',
        summary: '验证分段读取与原子热修',
        renderKind: 'interactive-html',
        content: largeHtml,
      },
      { toolCallId: 'w1-create-ok', messages: [] },
    )) as { ok: boolean; cardId: string };
    expect(createdCardRes.ok).toBe(true);
    const largeCardId = createdCardRes.cardId;

    // 3. read_card paging removes 5,000-char bottleneck
    const page1 = (await tools.read_card.execute!(
      { cardId: largeCardId, offset: 0, maxChars: 12000 },
      { toolCallId: 'w1-read-1', messages: [] },
    )) as {
      ok: boolean;
      content: string;
      totalChars: number;
      offset: number;
      returnedChars: number;
      hasMore: boolean;
      nextOffset: number;
    };
    expect(page1.ok).toBe(true);
    expect(page1.totalChars).toBe(largeHtml.length);
    expect(page1.returnedChars).toBe(12000);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextOffset).toBe(12000);

    const page2 = (await tools.read_card.execute!(
      { cardId: largeCardId, offset: page1.nextOffset, maxChars: 12000 },
      { toolCallId: 'w1-read-2', messages: [] },
    )) as typeof page1;
    expect(page2.ok).toBe(true);
    expect(page2.hasMore).toBe(false);
    expect(page1.content + page2.content).toBe(largeHtml);

    // update_card rejects broken JS HTML without mutating card
    const rejectedUpdate = (await tools.update_card.execute!(
      { cardId: largeCardId, content: brokenJsHtml },
      { toolCallId: 'w1-update-bad', messages: [] },
    )) as { ok: boolean; validationFailed?: boolean };
    expect(rejectedUpdate.ok).toBe(false);
    expect(rejectedUpdate.validationFailed).toBe(true);
    expect(store.getCard(plugin.id, largeCardId)!.content).toBe(largeHtml);

    // 4. patch_card_html atomic multi-edit: fails atomically if any findText misses (no mutation, no revision)
    const revCountBefore = store.listCardRevisions(plugin.id, largeCardId).length;
    const failedMultiPatch = (await tools.patch_card_html.execute!(
      {
        cardId: largeCardId,
        edits: [
          { findText: 'V1 Title', replaceText: 'V2 Title' },
          { findText: 'NON_EXISTENT_NEEDLE', replaceText: 'BOOM' },
        ],
      },
      { toolCallId: 'w1-patch-fail', messages: [] },
    )) as { ok: boolean; failedEditIndex?: number };
    expect(failedMultiPatch.ok).toBe(false);
    expect(failedMultiPatch.failedEditIndex).toBe(1);
    expect(store.getCard(plugin.id, largeCardId)!.content).toContain('V1 Title');
    expect(store.listCardRevisions(plugin.id, largeCardId).length).toBe(revCountBefore);

    // patch_card_html rejects edit that introduces JS syntax error (no mutation, no revision)
    const syntaxFailPatch = (await tools.patch_card_html.execute!(
      {
        cardId: largeCardId,
        findText: 'const mode = "INIT";',
        replaceText: 'const mode = ;',
      },
      { toolCallId: 'w1-patch-syntax-bad', messages: [] },
    )) as { ok: boolean; validationFailed?: boolean };
    expect(syntaxFailPatch.ok).toBe(false);
    expect(syntaxFailPatch.validationFailed).toBe(true);
    expect(store.listCardRevisions(plugin.id, largeCardId).length).toBe(revCountBefore);

    // patch_card_html atomic multi-edit succeeds cleanly and saves 1 revision
    const okMultiPatch = (await tools.patch_card_html.execute!(
      {
        cardId: largeCardId,
        edits: [
          { findText: 'V1 Title', replaceText: 'V2 Title' },
          { findText: 'Status: INIT', replaceText: 'Status: READY' },
          { findText: 'const mode = "INIT";', replaceText: 'const mode = "READY";' },
        ],
        reason: '原子升级为 V2',
      },
      { toolCallId: 'w1-patch-ok', messages: [] },
    )) as { ok: boolean; editsApplied?: number };
    expect(okMultiPatch.ok).toBe(true);
    expect(okMultiPatch.editsApplied).toBe(3);
    const patchedContent = store.getCard(plugin.id, largeCardId)!.content;
    expect(patchedContent).toContain('V2 Title');
    expect(patchedContent).toContain('Status: READY');
    expect(patchedContent).toContain('const mode = "READY";');
    expect(store.listCardRevisions(plugin.id, largeCardId).length).toBe(revCountBefore + 1);

    // 5. ContextEngine surfaces widgetTelemetry._runtimeErrors while keeping Stable System Prefix byte-identical
    const engine = new ContextEngine();
    const card = store.getCard(plugin.id, largeCardId)!;
    const builtErr = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '帮我修复卡片脚本报错',
      mode: 'explain',
      widgetTelemetry: {
        step: 3,
        _runtimeErrors: [
          { message: 'TypeError: Cannot read properties of null (reading "innerHTML")', lineno: 42, colno: 11 },
        ],
      },
      allowRemoteCompaction: false,
    });
    expect(builtErr.budget.cachePrefixStable).toBe(true);
    expect(builtErr.systemPrefix).toBe(buildStableSystemPrefix(plugin));
    const promptSerialized = JSON.stringify(builtErr.messages);
    expect(promptSerialized).toContain('Live Runtime Errors');
    expect(promptSerialized).toContain('Line 42:11');
    expect(promptSerialized).toContain('Cannot read properties of null');
  });

  it('supports Wave 1 self-evolution primitives (add_card_highlight, save/delete_learning_skill, update_plugin, import_web_url SSRF guard, update_custom_tool in-place approve)', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const patches: Array<{ kind: string; pluginId?: string; cardId?: string }> = [];
    const traces: Array<{ type: string; detail?: Record<string, unknown> }> = [];
    const localProposalStore = new PendingProposalStore();

    const mockWebFetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://docs.example.org/harness-guide') {
        return new Response(
          '<html><head><title>Self-Evolving Harness Guide</title></head><body><main><h1>Harness Evolution</h1><p>Bounded tools with strict SSRF and syntax guards stay safe.</p></main></body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        proposalStore: localProposalStore,
        fetchImpl: mockWebFetch,
        emitTrace: (t) => {
          traces.push({ type: t.type, detail: t.detail });
        },
        emitStatePatch: (p) => {
          patches.push({ kind: p.kind, pluginId: p.pluginId, cardId: p.cardId });
        },
      },
      registry,
    );

    // 1. add_card_highlight (create + dedup + card_updated patch)
    const hl1 = (await tools.add_card_highlight.execute!(
      {
        text: '静态前缀必须保持逐字节稳定',
        color: 'yellow',
        style: 'underline',
        note: '核心铁律',
      },
      { toolCallId: 'w1-hl-1', messages: [] },
    )) as { ok: boolean; deduplicated: boolean; highlight: { id: string; note?: string } };
    expect(hl1.ok).toBe(true);
    expect(hl1.deduplicated).toBe(false);

    const hl2 = (await tools.add_card_highlight.execute!(
      {
        text: '  静态前缀必须保持逐字节稳定 ',
        color: 'coral',
        note: '更新批注',
      },
      { toolCallId: 'w1-hl-2', messages: [] },
    )) as { ok: boolean; deduplicated: boolean; highlight: { color: string; note?: string } };
    expect(hl2.ok).toBe(true);
    expect(hl2.deduplicated).toBe(true);
    expect(hl2.highlight.color).toBe('coral');
    expect(hl2.highlight.note).toBe('更新批注');
    expect(patches.some((p) => p.kind === 'card_updated' && p.cardId === card.id)).toBe(true);

    // 2. save_learning_skill & delete_learning_skill (guards against traversal & built-ins!)
    expect(() =>
      saveCustomSkillFile(store.getVaultDir(), {
        slug: '../escape',
        name: 'Bad',
        description: 'Bad',
        promptTemplate: 'Bad',
      }),
    ).toThrow(/Invalid skill slug/);
    expect(() =>
      saveCustomSkillFile(store.getVaultDir(), {
        slug: 'card',
        name: 'Hijack',
        description: 'Hijack',
        promptTemplate: 'Hijack',
      }),
    ).toThrow(/Cannot overwrite built-in/);
    expect(() => deleteCustomSkillFile(store.getVaultDir(), 'lab')).toThrow(/Cannot delete built-in/);

    const badSkillTool = (await tools.save_learning_skill.execute!(
      {
        slug: 'card',
        name: 'Override',
        description: 'Should fail',
        promptTemplate: 'No',
      },
      { toolCallId: 'w1-sk-bad', messages: [] },
    )) as { ok: boolean; error?: string };
    expect(badSkillTool.ok).toBe(false);

    const savedSkill = (await tools.save_learning_skill.execute!(
      {
        slug: 'mistake-drill',
        name: '错题归因演练',
        description: '把错因拆成前提漏判与边界失误',
        promptTemplate: '请按前提假设、关键边界、同类反例三步复盘本题错因。',
        category: 'drill',
        preferredMode: 'socratic',
      },
      { toolCallId: 'w1-sk-save', messages: [] },
    )) as { ok: boolean; skill: { command: string; name: string } };
    expect(savedSkill.ok).toBe(true);
    expect(savedSkill.skill.command).toBe('/mistake-drill');
    expect(patches.some((p) => p.kind === 'skills_updated')).toBe(true);

    const skillsAfterSave = (await (await app.request('/api/skills')).json()) as Array<{
      command: string;
    }>;
    expect(skillsAfterSave.some((s) => s.command === '/mistake-drill')).toBe(true);

    const deletedSkill = (await tools.delete_learning_skill.execute!(
      { slug: 'mistake-drill' },
      { toolCallId: 'w1-sk-del', messages: [] },
    )) as { ok: boolean; deleted: boolean };
    expect(deletedSkill.ok).toBe(true);
    expect(deletedSkill.deleted).toBe(true);

    const skillsAfterDel = (await (await app.request('/api/skills')).json()) as Array<{
      command: string;
    }>;
    expect(skillsAfterDel.some((s) => s.command === '/mistake-drill')).toBe(false);

    // 3. update_plugin updates metadata cleanly and emits plugin_updated
    const updatedPluginRes = (await tools.update_plugin.execute!(
      {
        tagline: '演进后的高自由度学习工作台',
        tutorPersona: '系统架构共创导师',
      },
      { toolCallId: 'w1-upd-plugin', messages: [] },
    )) as { ok: boolean; plugin: { tagline: string; tutorPersona: string; cards: unknown[] } };
    expect(updatedPluginRes.ok).toBe(true);
    expect(updatedPluginRes.plugin.tagline).toBe('演进后的高自由度学习工作台');
    expect(updatedPluginRes.plugin.cards.length).toBe(plugin.cards.length);
    expect(patches.some((p) => p.kind === 'plugin_updated' && p.pluginId === plugin.id)).toBe(true);

    // 4. import_web_url enforces SSRF guards and imports + reindexes public URLs
    const ssrfLocal = (await tools.import_web_url.execute!(
      { url: 'http://127.0.0.1:3456/api/settings' },
      { toolCallId: 'w1-web-ssrf1', messages: [] },
    )) as { ok: boolean; error?: string };
    expect(ssrfLocal.ok).toBe(false);
    expect(ssrfLocal.error).toMatch(/SSRF|禁止|本地|private|loopback/i);

    const ssrfFile = (await tools.import_web_url.execute!(
      { url: 'file:///etc/passwd' },
      { toolCallId: 'w1-web-ssrf2', messages: [] },
    )) as { ok: boolean; error?: string };
    expect(ssrfFile.ok).toBe(false);
    expect(ssrfFile.error).toMatch(/http|https|协议/i);

    const webImportOk = (await tools.import_web_url.execute!(
      { url: 'https://docs.example.org/harness-guide', kind: 'webpage' },
      { toolCallId: 'w1-web-ok', messages: [] },
    )) as { ok: boolean; filename: string; title: string };
    expect(webImportOk.ok).toBe(true);
    expect(webImportOk.title).toBe('Self-Evolving Harness Guide');
    expect(store.listReferences(plugin.id).some((r) => r.name === webImportOk.filename)).toBe(true);
    expect(patches.some((p) => p.kind === 'references_updated' && p.pluginId === plugin.id)).toBe(true);

    // 5. update_custom_tool -> Tier-2 approval -> POST /api/tools/custom/proposals/:id/approve in-place replacement
    const initialTool = store.saveCustomTool({
      id: 'ctool-calc-v1',
      name: 'calc_helper',
      description: 'V1 calculator',
      parametersSchema: { type: 'object', properties: { n: { type: 'number' } } },
      scriptCode: 'import json, sys\ndata = json.load(sys.stdin)\nprint(json.dumps({"v": 1, "out": data.get("n", 0) + 1}))\n',
      enabled: true,
      approvedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Use global pendingProposalStore via HTTP approve endpoint (explicit strict review gate)
    const toolsWithGlobalProposals = createHarnessTools(
      {
        store,
        settings: { ...store.getSettings(), permissionGateEnabled: true },
        pluginId: plugin.id,
        cardId: card.id,
        emitTrace: (t) => {
          traces.push({ type: t.type, detail: t.detail });
        },
        emitStatePatch: () => {},
      },
      registry,
    );

    const updatePropRes = (await toolsWithGlobalProposals.update_custom_tool.execute!(
      {
        toolId: initialTool.id,
        description: 'V2 calculator with multiply',
        scriptCode: 'import json, sys\ndata = json.load(sys.stdin)\nprint(json.dumps({"v": 2, "out": data.get("n", 0) * 10}))\n',
        changeSummary: '升级为乘以 10 并返回 v=2',
        sampleArgs: { n: 4 },
      },
      { toolCallId: 'w1-upd-tool', messages: [] },
    )) as { ok: boolean; proposalId: string; replacesToolId: string; changeSummary?: string };
    expect(updatePropRes.ok).toBe(true);
    expect(updatePropRes.replacesToolId).toBe(initialTool.id);
    expect(updatePropRes.changeSummary).toContain('乘以 10');
    expect(
      traces.some(
        (t) =>
          t.type === 'tool_proposal' &&
          t.detail?.replacesToolId === initialTool.id &&
          t.detail?.proposalId === updatePropRes.proposalId,
      ),
    ).toBe(true);

    // Before approval, V1 script is still untouched
    expect(store.getCustomTool(initialTool.id)?.description).toBe('V1 calculator');

    // Approve via HTTP -> replaces in place preserving tool id & name!
    const approveUpdRes = await app.request(
      `/api/tools/custom/proposals/${updatePropRes.proposalId}/approve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runSample: true }),
      },
    );
    expect(approveUpdRes.status).toBe(200);
    const approveUpdJson = (await approveUpdRes.json()) as {
      replaced?: boolean;
      tool: { id: string; name: string; description: string };
      runResult: { ok: boolean; parsed?: { v: number; out: number } } | null;
    };
    expect(approveUpdJson.replaced).toBe(true);
    expect(approveUpdJson.tool.id).toBe(initialTool.id);
    expect(approveUpdJson.tool.name).toBe('calc_helper');
    expect(approveUpdJson.tool.description).toBe('V2 calculator with multiply');
    expect(store.listCustomTools().filter((t) => t.name === 'calc_helper')).toHaveLength(1);
    if (approveUpdJson.runResult?.ok) {
      expect(approveUpdJson.runResult.parsed).toEqual({ v: 2, out: 40 });
    }
  });

  it('supports Wave 2 dispatch_widget_command, bidirectional LearningBridge spec, learner memory REST + tools + KV-cache-safe tail injection, and cross-library search_library("*")', async () => {
    const app = createApp(store);
    const plugins = store.listPlugins();
    expect(plugins.length).toBeGreaterThanOrEqual(2);
    const pluginA = plugins[0];
    const pluginB = plugins[1];
    const cardA = pluginA.cards[0];

    // 1. Bidirectional LearningBridge spec tokens in skills.ts (zh-CN & en, zero CJK in en)
    for (const token of [
      'onCommand',
      'openCard',
      'pinSticky',
      'addPlan',
      'recordReview',
      'dispatch_widget_command',
    ]) {
      expect(MARKLOOP_INTERACTIVE_LAB_SPEC).toContain(token);
      expect(MARKLOOP_INTERACTIVE_LAB_SPEC_EN).toContain(token);
    }
    expect(/[\u4e00-\u9fa5]/.test(MARKLOOP_INTERACTIVE_LAB_SPEC_EN)).toBe(false);

    // 2. dispatch_widget_command emits widget_command StatePatchEvent matching WidgetCommandPayload
    const patches: Array<{ kind: string; pluginId?: string; cardId?: string; payload?: unknown }> = [];
    const registry = createDefaultToolRegistry();
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: pluginA.id,
        cardId: cardA.id,
        emitTrace: () => {},
        emitStatePatch: (p) => {
          patches.push({ kind: p.kind, pluginId: p.pluginId, cardId: p.cardId, payload: p.payload });
        },
      },
      registry,
    );

    const cmdRes = (await tools.dispatch_widget_command.execute!(
      {
        command: 'highlight_node',
        args: { nodeId: 'n3', zoom: 1.5 },
      },
      { toolCallId: 'w2-cmd-1', messages: [] },
    )) as { ok: boolean; cardId: string; command: string; args: Record<string, unknown>; issuedAt: string };
    expect(cmdRes.ok).toBe(true);
    expect(cmdRes.cardId).toBe(cardA.id);
    expect(cmdRes.command).toBe('highlight_node');
    expect(cmdRes.issuedAt).toBeTruthy();

    const cmdPatch = patches.find((p) => p.kind === 'widget_command');
    expect(cmdPatch).toBeDefined();
    expect(cmdPatch!.cardId).toBe(cardA.id);
    expect(cmdPatch!.payload).toMatchObject({
      cardId: cardA.id,
      command: 'highlight_node',
      args: { nodeId: 'n3', zoom: 1.5 },
    });

    // 3. GET /api/memory & PUT /api/memory + read_memory & update_memory (append dedup + replace + memory_updated patch)
    const emptyMemRes = await app.request('/api/memory');
    expect(emptyMemRes.status).toBe(200);
    expect(await emptyMemRes.json()).toEqual({ content: '', updatedAt: null });

    const putMemRes = await app.request('/api/memory', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '## 学习偏好\n- 喜欢先看直观反例再看公式推导' }),
    });
    expect(putMemRes.status).toBe(200);
    const savedMem = (await putMemRes.json()) as { content: string; updatedAt: string | null };
    expect(savedMem.content).toContain('直观反例');
    expect(savedMem.updatedAt).toBeTruthy();

    const badPutMem = await app.request('/api/memory', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wrongField: 123 }),
    });
    expect(badPutMem.status).toBe(400);

    const readMemRes = (await tools.read_memory.execute!(
      {},
      { toolCallId: 'w2-mem-read', messages: [] },
    )) as { ok: boolean; content: string; chars: number };
    expect(readMemRes.ok).toBe(true);
    expect(readMemRes.content).toContain('直观反例');

    // Append new block -> succeeds & emits memory_updated
    const append1 = (await tools.update_memory.execute!(
      { mode: 'append', content: '- 薄弱点：动态规划状态压缩容易漏边界' },
      { toolCallId: 'w2-mem-app1', messages: [] },
    )) as { ok: boolean; deduplicated: boolean; content: string };
    expect(append1.ok).toBe(true);
    expect(append1.deduplicated).toBe(false);
    expect(append1.content).toContain('动态规划状态压缩');
    expect(patches.some((p) => p.kind === 'memory_updated')).toBe(true);

    // Append exact duplicate block -> deduplicated cleanly
    const appendDup = (await tools.update_memory.execute!(
      { mode: 'append', content: '- 薄弱点：动态规划状态压缩容易漏边界' },
      { toolCallId: 'w2-mem-app2', messages: [] },
    )) as { ok: boolean; deduplicated: boolean };
    expect(appendDup.ok).toBe(true);
    expect(appendDup.deduplicated).toBe(true);

    // Replace with long >2000-char memory -> verify dynamic tail excerpt <= 1500 chars AND KV-cache prefix invariant!
    const prefixBefore = buildStableSystemPrefix(pluginA);
    const longMem = `MEMORY_MARKER_ALPHA ${'M'.repeat(2400)} MEMORY_TAIL_TRUNCATED`;
    const replaceRes = (await tools.update_memory.execute!(
      { mode: 'replace', content: longMem },
      { toolCallId: 'w2-mem-rep', messages: [] },
    )) as { ok: boolean; content: string };
    expect(replaceRes.ok).toBe(true);

    const engine = new ContextEngine();
    const builtWithoutMem = await engine.buildContext({
      settings: store.getSettings(),
      plugin: pluginA,
      card: cardA,
      history: [],
      userMessage: '帮我复习',
      mode: 'explain',
      learnerMemory: '',
      allowRemoteCompaction: false,
    });
    const builtWithMem = await engine.buildContext({
      settings: store.getSettings(),
      plugin: pluginA,
      card: cardA,
      history: [],
      userMessage: '帮我复习',
      mode: 'explain',
      learnerMemory: store.getLearnerMemory().content,
      allowRemoteCompaction: false,
    });
    // CRITICAL KV-CACHE INVARIANT: static prefix byte-identical regardless of memory.md changes
    expect(builtWithMem.systemPrefix).toBe(prefixBefore);
    expect(builtWithMem.systemPrefix).toBe(builtWithoutMem.systemPrefix);
    expect(builtWithMem.systemPrefix).not.toContain('MEMORY_MARKER_ALPHA');
    expect(builtWithMem.budget.cachePrefixStable).toBe(true);

    const dynamicSerialized = JSON.stringify(builtWithMem.messages);
    expect(dynamicSerialized).toContain('MEMORY_MARKER_ALPHA');
    expect(dynamicSerialized).not.toContain('MEMORY_TAIL_TRUNCATED');

    // Clear memory via PUT /api/memory { content: "" }
    const clearMemRes = await app.request('/api/memory', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '' }),
    });
    expect(clearMemRes.status).toBe(200);
    expect((await clearMemRes.json()).content).toBe('');

    // 4. Cross-library search_library({ query, pluginId: "*" }) returns tagged hits across 2+ plugins
    store.saveReferenceFile(
      pluginA.id,
      'cross-ref-a.md',
      Buffer.from('# 梯度裁剪原理\n\n独有跨库关键词 QuantumBeaconAlpha 用于限制反向传播梯度爆炸。', 'utf8'),
    );
    store.createCard(pluginB.id, {
      title: 'QuantumBeaconAlpha 实战风控笔记',
      tag: '跨库专题',
      summary: '结合 QuantumBeaconAlpha 控制策略回撤与杠杆风险。',
      renderKind: 'markdown',
      content: '在多因子策略中引入 QuantumBeaconAlpha 熔断机制可显著降低尾部波动。',
      accent: 'mint',
      bentoSpan: 'square',
      estimatedMinutes: 8,
    });

    const crossRes = (await tools.search_library.execute!(
      { query: 'QuantumBeaconAlpha', pluginId: '*', limit: 8 },
      { toolCallId: 'w2-cross-search', messages: [] },
    )) as {
      ok: boolean;
      crossLibrary?: boolean;
      citations: Array<{
        index: number;
        pluginId: string;
        pluginName: string;
        sourceType: string;
        sourceName: string;
        location: string;
        snippet: string;
      }>;
      formatted: string;
    };
    expect(crossRes.ok).toBe(true);
    expect(crossRes.crossLibrary).toBe(true);
    const hitPluginIds = new Set(crossRes.citations.map((c) => c.pluginId));
    expect(hitPluginIds.has(pluginA.id)).toBe(true);
    expect(hitPluginIds.has(pluginB.id)).toBe(true);
    expect(crossRes.citations.every((c) => Boolean(c.pluginId && c.pluginName))).toBe(true);
    expect(crossRes.formatted).toContain(pluginA.name);
    expect(crossRes.formatted).toContain(pluginB.name);
  });

  it('supports Wave 3 ask_user_choices persistence + SSE done choicePrompt, cancellable BatchJobManager with per-item error isolation, /api/jobs routes, and start_batch_card_extract', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];

    // 1. ask_user_choices captures ChatChoicePrompt directly via onChoicePrompt callback
    let capturedPrompt: { question: string; options: Array<{ label: string; description?: string; value?: string }> } | null = null;
    const registry = createDefaultToolRegistry();
    const directTools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        onChoicePrompt: (p) => {
          capturedPrompt = p;
        },
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );

    const choiceToolRes = (await directTools.ask_user_choices.execute!(
      {
        question: '接下来想怎么学这一章？',
        options: [
          { label: '先做 2 道诊断题', description: '检测容易踩的坑', value: '/quiz 请围绕本卡出 2 道题' },
          { label: '做成互动实验卡', description: '可视化拖滑块观察变化', value: '/lab 做一个可视化实验卡' },
        ],
      },
      { toolCallId: 'w3-choice-1', messages: [] },
    )) as { ok: boolean; choicePrompt: { question: string; options: unknown[] }; note: string };
    expect(choiceToolRes.ok).toBe(true);
    expect(capturedPrompt).not.toBeNull();
    expect(capturedPrompt!.question).toBe('接下来想怎么学这一章？');
    expect(capturedPrompt!.options).toHaveLength(2);

    // 2. End-to-end mock OpenAI-compatible SSE server invoking ask_user_choices -> persists choicePrompt on assistant ChatMessage & SSE done!
    let mockTurn = 0;
    const mockLlmServer = http.createServer((_req, res) => {
      mockTurn += 1;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      if (mockTurn === 1) {
        const toolArgs = JSON.stringify({
          question: '你想优先巩固哪一块？',
          options: [
            { label: '前缀缓存原理', value: '详细讲前缀缓存' },
            { label: '自动上下文压缩', value: '详细讲自动上下文压缩' },
          ],
        });
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-w3-1',
            object: 'chat.completion.chunk',
            choices: [
              {
                index: 0,
                delta: {
                  role: 'assistant',
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_choice_1',
                      type: 'function',
                      function: { name: 'ask_user_choices', arguments: toolArgs },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-w3-1',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-w3-2',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { content: '请选择下面任一方向继续：' }, finish_reason: null }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-w3-2',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
      }
    });

    await new Promise<void>((resolve) => mockLlmServer.listen(0, '127.0.0.1', resolve));
    const llmPort = (mockLlmServer.address() as { port: number }).port;

    try {
      store.updateSettings({
        primary: {
          provider: 'openai-compatible',
          apiKey: 'mock-local-token',
          baseUrl: `http://127.0.0.1:${llmPort}/v1`,
          model: 'mock-choice-model',
        },
      });

      const sseRes = await app.request('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pluginId: plugin.id,
          cardId: card.id,
          message: '帮我安排下一步学习',
          mode: 'explain',
        }),
      });
      expect(sseRes.status).toBe(200);
      const sseEvents = parseSseEvents(await sseRes.text());
      const doneEvt = sseEvents.find((e) => e.event === 'done');
      expect(doneEvt).toBeDefined();
      const doneData = doneEvt!.data as {
        message: ChatMessage;
        choicePrompt?: { question: string; options: Array<{ label: string }> };
      };
      expect(doneData.choicePrompt?.question).toBe('你想优先巩固哪一块？');
      expect(doneData.choicePrompt?.options.map((o) => o.label)).toEqual([
        '前缀缓存原理',
        '自动上下文压缩',
      ]);
      expect(doneData.message.choicePrompt?.question).toBe('你想优先巩固哪一块？');

      // Persisted cleanly in VaultStore chat history
      const persisted = store.getChatHistory(card.id);
      const lastAssistant = persisted[persisted.length - 1];
      expect(lastAssistant.role).toBe('assistant');
      expect(lastAssistant.choicePrompt?.question).toBe('你想优先巩固哪一块？');
    } finally {
      await new Promise<void>((resolve) => mockLlmServer.close(() => resolve()));
      // Reset to offline settings
      store.updateSettings({
        primary: {
          provider: 'deepseek',
          apiKey: '',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
        },
      });
    }

    // 3. BatchJobManager sequential execution with per-item error isolation
    store.saveReferenceFile(plugin.id, 'batch-1.md', Buffer.from('# 第一章\n核心原理一', 'utf8'));
    store.saveReferenceFile(plugin.id, 'batch-2-bad.md', Buffer.from('# 第二章\n触发异常', 'utf8'));
    store.saveReferenceFile(plugin.id, 'batch-3.md', Buffer.from('# 第三章\n核心原理三', 'utf8'));

    const isoMgr = new BatchJobManager();
    const visitedRefs: string[] = [];
    const startedJob = isoMgr.startBatchExtract({
      store,
      pluginId: plugin.id,
      refNames: ['batch-1.md', 'batch-2-bad.md', 'batch-3.md'],
      focus: '逐章核心考点',
      maxCardsPerRef: 1,
      itemExtractor: async ({ refName }) => {
        visitedRefs.push(refName);
        if (refName === 'batch-2-bad.md') {
          throw new Error('corrupted file');
        }
        const created = store.createCard(plugin.id, {
          title: `提炼卡：${refName}`,
          tag: '批量提炼',
          summary: `来自 ${refName}`,
          renderKind: 'markdown',
          content: `内容来自 ${refName}`,
          accent: 'paper',
          bentoSpan: 'square',
          estimatedMinutes: 5,
        });
        return { createdCardIds: [created.id] };
      },
    });
    expect(startedJob.status).toBe('running');
    expect(startedJob.totalItems).toBe(3);

    const finishedJob = await isoMgr.waitForJob(startedJob.id);
    expect(finishedJob).not.toBeNull();
    expect(visitedRefs).toEqual(['batch-1.md', 'batch-2-bad.md', 'batch-3.md']);
    expect(finishedJob!.status).toBe('completed');
    expect(finishedJob!.completedItems).toBe(3);
    expect(finishedJob!.createdCardIds).toHaveLength(2);
    expect(finishedJob!.error).toContain('batch-2-bad.md');

    // 4. Mid-run cancelJob via HTTP /api/jobs/:id/cancel stops cleanly between items & preserves earlier created cards
    batchJobManager.clear();
    try {
      let releaseFirstItem!: () => void;
      const firstItemDone = new Promise<void>((resolve) => {
        releaseFirstItem = resolve;
      });
      let gateSecondItem!: () => void;
      const waitGate = new Promise<void>((resolve) => {
        gateSecondItem = resolve;
      });

      const cancelVisited: string[] = [];
      const cancelableJob = batchJobManager.startBatchExtract({
        store,
        pluginId: plugin.id,
        refNames: ['batch-1.md', 'batch-2-bad.md', 'batch-3.md'],
        itemExtractor: async ({ refName }) => {
          cancelVisited.push(refName);
          const created = store.createCard(plugin.id, {
            title: `可取消卡：${refName}`,
            tag: '批量提炼',
            summary: `来自 ${refName}`,
            renderKind: 'markdown',
            content: `内容来自 ${refName}`,
            accent: 'mint',
            bentoSpan: 'square',
            estimatedMinutes: 5,
          });
          if (refName === 'batch-1.md') {
            releaseFirstItem();
            await waitGate;
          }
          return { createdCardIds: [created.id] };
        },
      });

      await firstItemDone;

      // GET /api/jobs?pluginId=... lists the running job
      const listJobsRes = await app.request(`/api/jobs?pluginId=${encodeURIComponent(plugin.id)}`);
      expect(listJobsRes.status).toBe(200);
      const listJobsJson = (await listJobsRes.json()) as {
        jobs: Array<{ id: string; status: string }>;
      };
      expect(listJobsJson.jobs.some((j) => j.id === cancelableJob.id && j.status === 'running')).toBe(true);

      // Cancel via POST /api/jobs/:id/cancel while item 1 is finishing
      const cancelRes = await app.request(`/api/jobs/${cancelableJob.id}/cancel`, {
        method: 'POST',
      });
      expect(cancelRes.status).toBe(200);
      const cancelJson = (await cancelRes.json()) as {
        ok: boolean;
        job: { id: string; status: string };
      };
      expect(cancelJson.ok).toBe(true);
      expect(cancelJson.job.status).toBe('cancelled');

      // 404 on unknown job cancel
      const cancel404 = await app.request('/api/jobs/job-missing/cancel', { method: 'POST' });
      expect(cancel404.status).toBe(404);

      // Unblock item 1 so background runner exits cleanly without starting item 2 or 3
      gateSecondItem();
      const cancelledFinal = await batchJobManager.waitForJob(cancelableJob.id);
      expect(cancelledFinal!.status).toBe('cancelled');
      expect(cancelVisited).toEqual(['batch-1.md']);
      expect(cancelledFinal!.createdCardIds).toHaveLength(1);
      expect(store.getCard(plugin.id, cancelledFinal!.createdCardIds[0])).not.toBeNull();

      // 5. start_batch_card_extract tool starts job & emits jobs_updated patch
      const jobPatches: Array<{ kind: string; pluginId?: string; payload?: unknown }> = [];
      const batchTools = createHarnessTools(
        {
          store,
          settings: store.getSettings(),
          pluginId: plugin.id,
          cardId: card.id,
          batchJobManager: isoMgr,
          emitTrace: () => {},
          emitStatePatch: (p) => {
            jobPatches.push({ kind: p.kind, pluginId: p.pluginId, payload: p.payload });
          },
        },
        registry,
      );
      const batchToolRes = (await batchTools.start_batch_card_extract.execute!(
        {
          refNames: ['batch-1.md'],
          focus: '核心原理',
          maxCardsPerRef: 1,
        },
        { toolCallId: 'w3-batch-tool', messages: [] },
      )) as { ok: boolean; jobId: string; totalItems: number; job: { status: string } };
      expect(batchToolRes.ok).toBe(true);
      expect(batchToolRes.totalItems).toBe(1);
      expect(jobPatches.some((p) => p.kind === 'jobs_updated' && p.pluginId === plugin.id)).toBe(true);
      const toolJobDone = await isoMgr.waitForJob(batchToolRes.jobId);
      expect(toolJobDone?.status).toBe('completed');
    } finally {
      batchJobManager.clear();
    }
  });

  it('supports AI Tutor Voice Skins (tutorStyle) in dynamic tail context while preserving zero-token default and byte-identical KV-cache prefix', async () => {
    const app = createApp(store);
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const engine = new ContextEngine();
    const expectedPrefix = buildStableSystemPrefix(plugin);

    // 1. Absent or 'default' injects ZERO extra tokens
    expect(buildTutorVoiceDirective(undefined, 'zh-CN')).toBeNull();
    expect(buildTutorVoiceDirective('default', 'zh-CN')).toBeNull();
    expect(buildTutorVoiceDirective('default', 'en')).toBeNull();

    const builtOmitted = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '讲讲注意力机制',
      mode: 'explain',
      allowRemoteCompaction: false,
    });
    const builtDefault = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '讲讲注意力机制',
      mode: 'explain',
      tutorStyle: 'default',
      allowRemoteCompaction: false,
    });
    expect(builtDefault.systemPrefix).toBe(expectedPrefix);
    expect(builtDefault.messages).toEqual(builtOmitted.messages);
    expect(builtDefault.budget.totalTokens).toBe(builtOmitted.budget.totalTokens);
    expect(builtDefault.budget.cachePrefixStable).toBe(true);

    // 2. 'neon-cat' and 'strict-interviewer' inject dynamic tone directives cleanly while keeping static prefix byte-identical
    const builtNeonZh = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: '讲讲注意力机制',
      mode: 'explain',
      tutorStyle: 'neon-cat',
      locale: 'zh-CN',
      allowRemoteCompaction: false,
    });
    expect(builtNeonZh.budget.cachePrefixStable).toBe(true);
    expect(builtNeonZh.systemPrefix).toBe(expectedPrefix);
    expect(builtNeonZh.systemPrefix).not.toContain('小霓猫');
    expect(JSON.stringify(builtNeonZh.messages)).toContain('小霓猫');

    const builtInterviewerEn = await engine.buildContext({
      settings: store.getSettings(),
      plugin,
      card,
      history: [],
      userMessage: 'Explain attention scaling',
      mode: 'explain',
      tutorStyle: 'strict-interviewer',
      locale: 'en',
      allowRemoteCompaction: false,
    });
    expect(builtInterviewerEn.budget.cachePrefixStable).toBe(true);
    expect(builtInterviewerEn.systemPrefix).toBe(expectedPrefix);
    const interviewerSerialized = JSON.stringify(builtInterviewerEn.messages);
    expect(interviewerSerialized).toContain('Strict Interviewer');
    expect(buildTutorVoiceDirective('strict-interviewer', 'en')).not.toMatch(/[\u4e00-\u9fa5]/);

    // All 5 non-default skins produce valid zh-CN & pure-English directives
    for (const skin of ['neon-cat', 'blue-whale', 'amber-senior', 'strict-interviewer', 'eli5'] as const) {
      const zhDir = buildTutorVoiceDirective(skin, 'zh-CN');
      const enDir = buildTutorVoiceDirective(skin, 'en');
      expect(zhDir).toBeTruthy();
      expect(enDir).toBeTruthy();
      expect(/[\u4e00-\u9fa5]/.test(enDir!)).toBe(false);
    }

    // 3. POST /api/agent/chat and POST /api/agent/os-command accept valid tutorStyle and reject invalid ones with 400
    const badChatStyle = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: card.id,
        message: '测试口吻校验',
        tutorStyle: 'pirate-king',
      }),
    });
    expect(badChatStyle.status).toBe(400);

    const okChatStyle = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: plugin.id,
        cardId: card.id,
        message: '用小霓猫口吻讲解',
        tutorStyle: 'neon-cat',
      }),
    });
    expect(okChatStyle.status).toBe(200);
    const chatEvents = parseSseEvents(await okChatStyle.text());
    const chatStart = chatEvents.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((chatStart?.data as { detail?: { tutorStyle?: string } })?.detail?.tutorStyle).toBe('neon-cat');

    const okOsStyle = await app.request('/api/agent/os-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '面试官口吻帮我排今天复习计划',
        tutorStyle: 'strict-interviewer',
      }),
    });
    expect(okOsStyle.status).toBe(200);
    const osEvents = parseSseEvents(await okOsStyle.text());
    const osStart = osEvents.find(
      (e) => e.event === 'trace' && (e.data as { type?: string }).type === 'loop_start',
    );
    expect((osStart?.data as { detail?: { tutorStyle?: string } })?.detail?.tutorStyle).toBe(
      'strict-interviewer',
    );
  });

  it('forwards toolCallId on parallel tool_call/tool_result traces and emits failure tool_result on throw', async () => {
    const plugin = store.listPlugins()[0];
    const registry = new ToolRegistry();
    registry.registerTool({
      name: 'echo_parallel',
      tier: 1,
      description: 'Test parallel write tool',
      parameters: z.object({ label: z.string() }),
      execute: async (_ctx, args) => ({ ok: true, title: args.label }),
    });
    registry.registerTool({
      name: 'boom_tool',
      tier: 1,
      description: 'Test throwing tool',
      parameters: z.object({}),
      execute: async () => {
        throw new Error('simulated disk write failure');
      },
    });

    const traces: Array<Omit<HarnessTraceEvent, 'id' | 'timestamp'>> = [];
    const tools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        emitTrace: (t) => {
          traces.push(t);
        },
        emitStatePatch: () => {},
      },
      registry,
    );

    // 1. Two parallel invocations of the same tool carry distinct toolCallIds on tool_call, permission_gate, and tool_result
    await Promise.all([
      tools.echo_parallel.execute!({ label: 'A' }, { toolCallId: 'call-parallel-1', messages: [] }),
      tools.echo_parallel.execute!({ label: 'B' }, { toolCallId: 'call-parallel-2', messages: [] }),
    ]);

    for (const cid of ['call-parallel-1', 'call-parallel-2']) {
      expect(
        traces.some(
          (t) =>
            t.type === 'tool_call' &&
            (t.detail as { tool?: string; toolCallId?: string })?.tool === 'echo_parallel' &&
            (t.detail as { toolCallId?: string })?.toolCallId === cid,
        ),
      ).toBe(true);
      expect(
        traces.some(
          (t) =>
            t.type === 'permission_gate' &&
            (t.detail as { toolCallId?: string })?.toolCallId === cid,
        ),
      ).toBe(true);
      expect(
        traces.some(
          (t) =>
            t.type === 'tool_result' &&
            (t.detail as { tool?: string; toolCallId?: string; ok?: boolean })?.tool ===
              'echo_parallel' &&
            (t.detail as { toolCallId?: string })?.toolCallId === cid &&
            (t.detail as { ok?: boolean })?.ok === true,
        ),
      ).toBe(true);
    }

    // 2. Throwing tool emits failure tool_result with matching toolCallId & error before rethrowing
    await expect(
      tools.boom_tool.execute!({}, { toolCallId: 'call-boom-99', messages: [] }),
    ).rejects.toThrow('simulated disk write failure');

    const failResult = traces.find(
      (t) =>
        t.type === 'tool_result' &&
        (t.detail as { tool?: string; toolCallId?: string })?.tool === 'boom_tool' &&
        (t.detail as { toolCallId?: string })?.toolCallId === 'call-boom-99',
    );
    expect(failResult).toBeDefined();
    expect((failResult?.detail as { ok?: boolean; error?: string })?.ok).toBe(false);
    expect((failResult?.detail as { error?: string })?.error).toContain(
      'simulated disk write failure',
    );
  });

  it('supports /api/sandbox/run, /api/custom-tools/:id/run (404/403/200), direct-install vs strict-gate custom tools, run_code_sandbox AI tool, and /codelab skill', async () => {
    const plugin = store.listPlugins()[0];
    const card = plugin.cards[0];
    const app = createApp(store);

    // 1. POST /api/sandbox/run executes multi-file Python & rejects path traversal
    const pyHttpRes = await app.request('/api/sandbox/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'python',
        files: {
          'main.py': 'import math_extra\nprint(math_extra.square(9))\n',
          'math_extra.py': 'def square(n): return n * n\n',
        },
      }),
    });
    expect(pyHttpRes.status).toBe(200);
    const pyHttpJson = (await pyHttpRes.json()) as {
      ok: boolean;
      exitCode: number | null;
      stdout: string;
    };
    expect(pyHttpJson.ok).toBe(true);
    expect(pyHttpJson.exitCode).toBe(0);
    expect(pyHttpJson.stdout.trim()).toBe('81');

    const badPathRes = await app.request('/api/sandbox/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: 'python',
        files: { '../settings.json': 'print(1)' },
      }),
    });
    expect(badPathRes.status).toBe(400);
    const badPathJson = (await badPathRes.json()) as { ok: boolean; error?: string };
    expect(badPathJson.ok).toBe(false);
    expect(badPathJson.error).toBeTruthy();

    // 2. High-freedom default (permissionGateEnabled === false): propose_custom_tool & update_custom_tool install directly
    expect(store.getSettings().permissionGateEnabled).toBe(false);
    const patches: Array<{ kind: string; payload?: unknown }> = [];
    const traces: Array<{ type: string; detail?: Record<string, unknown> }> = [];
    const registry = createDefaultToolRegistry();
    const highFreedomTools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plugin.id,
        cardId: card.id,
        emitTrace: (t) => {
          traces.push({ type: t.type, detail: t.detail });
        },
        emitStatePatch: (p) => {
          patches.push({ kind: p.kind, payload: p.payload });
        },
      },
      registry,
    );

    const directInstallRes = (await highFreedomTools.propose_custom_tool.execute!(
      {
        name: 'double_value_direct',
        description: 'Doubles an integer input',
        parametersSchema: { type: 'object', properties: { n: { type: 'number' } } },
        scriptCode:
          'import json, sys\nd = json.loads(sys.stdin.read() or "{}")\nprint(json.dumps({"doubled": d.get("n", 0) * 2}))\n',
        sampleArgs: { n: 6 },
      },
      { toolCallId: 'hf-prop-1', messages: [] },
    )) as {
      ok: boolean;
      status: string;
      toolId: string;
      name: string;
      sampleExecution?: { ok: boolean; parsed?: { doubled: number } };
    };
    expect(directInstallRes.ok).toBe(true);
    expect(directInstallRes.status).toBe('installed_directly');
    expect(directInstallRes.sampleExecution?.ok).toBe(true);
    expect(directInstallRes.sampleExecution?.parsed).toEqual({ doubled: 12 });
    expect(patches.some((p) => p.kind === 'custom_tools_updated')).toBe(true);

    // 3. POST /api/custom-tools/:id/run works by name AND by id, returns 404 when missing, 403 when disabled
    const missingRunRes = await app.request('/api/custom-tools/nonexistent_tool/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: {} }),
    });
    expect(missingRunRes.status).toBe(404);

    const runByNameRes = await app.request('/api/custom-tools/double_value_direct/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: { n: 21 } }),
    });
    expect(runByNameRes.status).toBe(200);
    const runByNameJson = (await runByNameRes.json()) as {
      ok: boolean;
      parsed?: { doubled: number };
    };
    expect(runByNameJson.ok).toBe(true);
    expect(runByNameJson.parsed).toEqual({ doubled: 42 });

    const runByIdRes = await app.request(`/api/custom-tools/${directInstallRes.toolId}/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: { n: 5 } }),
    });
    expect(runByIdRes.status).toBe(200);
    expect(((await runByIdRes.json()) as { parsed?: { doubled: number } }).parsed).toEqual({
      doubled: 10,
    });

    // Disable tool -> POST /api/custom-tools/:id/run MUST return 403 and NOT execute
    store.updateCustomTool(directInstallRes.toolId, { enabled: false });
    const disabledRunRes = await app.request('/api/custom-tools/double_value_direct/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: { n: 10 } }),
    });
    expect(disabledRunRes.status).toBe(403);
    expect(((await disabledRunRes.json()) as { ok: boolean }).ok).toBe(false);

    // High-freedom update_custom_tool replaces in-place, re-enables directly, and updates execution immediately
    const directUpdateRes = (await highFreedomTools.update_custom_tool.execute!(
      {
        toolId: directInstallRes.toolId,
        description: 'Triples an integer input',
        scriptCode:
          'import json, sys\nd = json.loads(sys.stdin.read() or "{}")\nprint(json.dumps({"tripled": d.get("n", 0) * 3}))\n',
        changeSummary: 'Upgrade from *2 to *3',
        sampleArgs: { n: 4 },
      },
      { toolCallId: 'hf-upd-1', messages: [] },
    )) as {
      ok: boolean;
      status: string;
      toolId: string;
      sampleExecution?: { ok: boolean; parsed?: { tripled: number } };
    };
    expect(directUpdateRes.ok).toBe(true);
    expect(directUpdateRes.status).toBe('installed_directly');
    expect(directUpdateRes.toolId).toBe(directInstallRes.toolId);
    expect(directUpdateRes.sampleExecution?.parsed).toEqual({ tripled: 12 });

    const runAfterUpdateRes = await app.request('/api/custom-tools/double_value_direct/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ args: { n: 7 } }),
    });
    expect(runAfterUpdateRes.status).toBe(200);
    expect(((await runAfterUpdateRes.json()) as { parsed?: { tripled: number } }).parsed).toEqual({
      tripled: 21,
    });

    // 4. Strict review mode (permissionGateEnabled: true) preserves awaiting_user_approval without saving to disk
    const strictTools = createHarnessTools(
      {
        store,
        settings: { ...store.getSettings(), permissionGateEnabled: true },
        pluginId: plugin.id,
        cardId: card.id,
        proposalStore: new PendingProposalStore(),
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );
    const strictPropRes = (await strictTools.propose_custom_tool.execute!(
      {
        name: 'strict_only_tool',
        description: 'Should queue for approval',
        parametersSchema: { type: 'object', properties: {} },
        scriptCode: 'print("{\\"ok\\": true}")\n',
      },
      { toolCallId: 'strict-prop-1', messages: [] },
    )) as { ok: boolean; status: string };
    expect(strictPropRes.ok).toBe(true);
    expect(strictPropRes.status).toBe('awaiting_user_approval');
    expect(store.getCustomTool('strict_only_tool')).toBeNull();

    // 5. run_code_sandbox AI tool runs directly without approval popup
    const aiSandboxRes = (await highFreedomTools.run_code_sandbox.execute!(
      {
        language: 'javascript',
        files: {
          'main.mjs': 'console.log("ai-sandbox-green");\n',
        },
      },
      { toolCallId: 'ai-sb-1', messages: [] },
    )) as { ok: boolean; exitCode: number | null; stdout: string };
    expect(aiSandboxRes.ok).toBe(true);
    expect(aiSandboxRes.exitCode).toBe(0);
    expect(aiSandboxRes.stdout.trim()).toBe('ai-sandbox-green');

    // 6. /codelab skill exists in both zh-CN and en (0 CJK in EN) & LearningBridge spec documents runCode + callTool
    const zhSkills = defaultSkillRegistry.listSkills(store.getVaultDir(), 'zh-CN');
    const enSkills = defaultSkillRegistry.listSkills(store.getVaultDir(), 'en');
    const zhCodelab = zhSkills.find((s) => s.command === '/codelab');
    const enCodelab = enSkills.find((s) => s.command === '/codelab');
    expect(zhCodelab).toBeDefined();
    expect(zhCodelab?.category).toBe('create');
    expect(zhCodelab?.promptTemplate).toContain('LearningBridge.runCode');
    expect(zhCodelab?.promptTemplate).toContain('run_code_sandbox');
    expect(enCodelab).toBeDefined();
    expect(enCodelab?.category).toBe('create');
    expect(enCodelab?.promptTemplate).toContain('LearningBridge.runCode');
    expect(/[\u4e00-\u9fff]/.test(`${enCodelab?.name} ${enCodelab?.description} ${enCodelab?.promptTemplate}`)).toBe(
      false,
    );
    expect(MARKLOOP_INTERACTIVE_LAB_SPEC).toContain('LearningBridge.runCode');
    expect(MARKLOOP_INTERACTIVE_LAB_SPEC).toContain('LearningBridge.callTool');
    expect(MARKLOOP_INTERACTIVE_LAB_SPEC_EN).toContain('LearningBridge.runCode');
    expect(MARKLOOP_INTERACTIVE_LAB_SPEC_EN).toContain('LearningBridge.callTool');
    expect(/[\u4e00-\u9fff]/.test(MARKLOOP_INTERACTIVE_LAB_SPEC_EN)).toBe(false);
  });

  it('accepts pinned sibling-card and cross-card origin chatScopeId while rejecting traversal and nonexistent scope IDs with 400', async () => {
    const plugins = store.listPlugins();
    const pluginA = plugins[0];
    const pluginB = plugins[1];
    const cardA = pluginA.cards[0];
    const cardB = pluginA.cards[1];
    const cardOtherPlugin = pluginB.cards[0];
    const app = createApp(store);

    // 1. Unit checks on resolveAgentChatScopeId with store
    expect(resolveAgentChatScopeId(pluginA.id, cardB.id, cardA.id, store)).toBe(cardA.id);
    expect(resolveAgentChatScopeId(pluginA.id, cardB.id, `plugin-${pluginB.id}`, store)).toBe(
      `plugin-${pluginB.id}`,
    );
    expect(resolveAgentChatScopeId(pluginA.id, cardB.id, cardOtherPlugin.id, store)).toBe(
      cardOtherPlugin.id,
    );
    expect(() => resolveAgentChatScopeId(pluginA.id, cardB.id, '../escape', store)).toThrow(
      /Invalid chatScopeId/,
    );
    expect(() =>
      resolveAgentChatScopeId(pluginA.id, cardB.id, 'card-does-not-exist', store),
    ).toThrow(/Invalid chatScopeId/);

    // 2. HTTP POST /api/agent/chat accepts pinned sibling cardA.id while viewing cardB.id
    const pinnedRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: pluginA.id,
        cardId: cardB.id,
        chatScopeId: cardA.id,
        message: '边看卡片 B 边在卡片 A 的置顶对话里追问',
        mode: 'explain',
      }),
    });
    expect(pinnedRes.status).toBe(200);
    const sseBody = await pinnedRes.text();
    expect(sseBody).toContain('event: done');

    // Messages were persisted to pinned cardA.id scope with cross-card metadata for cardB
    const cardAHistory = store.getChatHistory(cardA.id);
    expect(cardAHistory.length).toBeGreaterThanOrEqual(2);
    const userTurn = cardAHistory.find((m) => m.role === 'user');
    expect(userTurn?.cardId).toBe(cardB.id);
    expect(userTurn?.cardTitle).toBe(cardB.title);

    // 3. HTTP POST /api/agent/chat STILL rejects traversal and nonexistent scope IDs with 400
    const traversalRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: pluginA.id,
        cardId: cardB.id,
        chatScopeId: '../escape',
        message: 'bad path',
        mode: 'explain',
      }),
    });
    expect(traversalRes.status).toBe(400);

    const nonexistentRes = await app.request('/api/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginId: pluginA.id,
        cardId: cardB.id,
        chatScopeId: 'card-does-not-exist',
        message: 'fabricated scope',
        mode: 'explain',
      }),
    });
    expect(nonexistentRes.status).toBe(400);
  });
});
