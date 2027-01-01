import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVaultStore, VaultStore } from '../src/vault/store.js';

const ENV_KEYS = [
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_BASE_URL',
  'DEEPSEEK_PRIMARY_MODEL',
  'DEEPSEEK_REASONER_MODEL',
  'oc_api',
  'OC_API',
  'OC_BASE_URL',
  'OC_PRIMARY_MODEL',
  'OC_REASONER_MODEL',
  'VISION_PROVIDER',
  'VISION_API_KEY',
  'VISION_BASE_URL',
  'VISION_MODEL',
  'TRANSCRIPTION_PROVIDER',
  'TRANSCRIPTION_API_KEY',
  'TRANSCRIPTION_BASE_URL',
  'TRANSCRIPTION_MODEL',
  'MARKLOOP_REMOTE_TOKEN',
  'MARKLOOP_PUBLIC_URL',
  'VAULT_DIR',
  'LEARNING_OS_VAULT_DIR',
] as const;

describe('VaultStore', () => {
  let tmpDir: string;
  let store: VaultStore;
  let savedEnv: Record<string, string | undefined>;

  beforeEach(async () => {
    savedEnv = {};
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-vault-'));
    store = createVaultStore(tmpDir);
    await store.init();
  });

  afterEach(() => {
    store.close();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('seeds all 5 starter plugins, interactive widgets, video companion, plans, and stickies', async () => {
    const plugins = store.listPlugins();
    expect(plugins.map((p) => p.id)).toEqual([
      'plug-harness',
      'plug-finance',
      'plug-video',
      'plug-english',
      'plug-algo',
    ]);

    const harness = store.getPlugin('plug-harness');
    expect(harness).not.toBeNull();
    expect(harness!.cards.length).toBeGreaterThanOrEqual(6);
    const harnessWidgets = harness!.cards.filter((c) => c.renderKind === 'interactive-html');
    expect(harnessWidgets.length).toBe(2);

    const allWidgets = plugins.flatMap((p) =>
      p.cards.filter((c) => c.renderKind === 'interactive-html'),
    );
    expect(allWidgets.length).toBe(5);
    for (const widget of allWidgets) {
      expect(widget.content).toContain('LearningBridge');
      expect(widget.content).not.toMatch(/https?:\/\/(cdn|unpkg|jsdelivr)/i);
      const match = widget.content.match(/<script>([\s\S]*?)<\/script>/);
      expect(match).not.toBeNull();
      expect(() => new Function(match![1])).not.toThrow();
    }

    const finance = store.getPlugin('plug-finance')!;
    expect(finance.cards.length).toBe(5);
    expect(finance.cards.filter((c) => c.renderKind === 'interactive-html').length).toBe(1);

    const video = store.getPlugin('plug-video')!;
    expect(video.cards.length).toBe(4);
    const videoCard = video.cards.find((c) => c.renderKind === 'video-companion');
    expect(videoCard?.videoMeta?.notes.length).toBeGreaterThanOrEqual(4);
    expect(videoCard?.videoMeta?.transcript?.length).toBeGreaterThanOrEqual(5);

    const english = store.getPlugin('plug-english')!;
    expect(english.cards.length).toBe(4);
    expect(english.cards.filter((c) => c.renderKind === 'interactive-html').length).toBe(1);

    const algo = store.getPlugin('plug-algo')!;
    expect(algo.cards.length).toBe(5);
    expect(algo.cards.filter((c) => c.renderKind === 'interactive-html').length).toBe(1);
    expect(algo.cards[0].id).toBe('card-algo-lru-lab');

    // Demo seed must NOT bind any local personal files on disk
    for (const p of plugins) {
      expect(store.listLinkedReferences(p.id)).toEqual([]);
    }

    expect(store.listPlans().length).toBe(4);
    expect(store.listStickies().length).toBe(2);

    // Verify human-readable JSON files exist on disk
    expect(fs.existsSync(path.join(tmpDir, 'plugins', 'plug-harness', 'manifest.json'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'plans.json'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'stickies.json'))).toBe(true);

    // Re-running init must be idempotent and not overwrite custom cards
    store.createCard('plug-harness', {
      id: 'card-custom-keep',
      title: 'Keep Me',
      tag: 'test',
      bentoSpan: 'square',
      accent: 'paper',
      estimatedMinutes: 3,
      summary: 'Should survive re-init',
      renderKind: 'markdown',
      content: 'Custom body',
    });
    await store.init();
    expect(store.getCard('plug-harness', 'card-custom-keep')?.title).toBe('Keep Me');
  });

  it('supports plugin and card CRUD, saves undo snapshots before update, reorders, and deletes', () => {
    const createdPlugin = store.createPlugin({
      name: 'Rust 系统编程',
      shortName: 'Rust',
      tagline: '所有权、生命周期与零成本抽象',
      icon: 'book',
      accent: 'coral',
      tutorPersona: 'Rust 编译器导师',
      systemPrompt: '用内存布局图讲清所有权与借用检查器。',
    });
    expect(store.getPlugin(createdPlugin.id)?.name).toBe('Rust 系统编程');

    const c1 = store.createCard(createdPlugin.id, {
      title: '所有权三条规则',
      tag: '核心',
      bentoSpan: 'wide',
      accent: 'cream',
      estimatedMinutes: 5,
      summary: '每个值同一时刻只有一个所有者',
      renderKind: 'markdown',
      content: 'Original content v1',
    });
    const c2 = store.createCard(createdPlugin.id, {
      title: '借用检查器',
      tag: '进阶',
      bentoSpan: 'square',
      accent: 'sky',
      estimatedMinutes: 6,
      summary: '可变借用独占，不可变借用共享',
      renderKind: 'markdown',
      content: 'Borrow checker rules',
    });
    expect(c1.order).toBe(0);
    expect(c2.order).toBe(1);

    // Update card -> must snapshot previous state first
    const updated = store.updateCard(createdPlugin.id, c1.id, {
      content: 'Updated content v2',
      title: '所有权与 Move 语义',
    });
    expect(updated?.content).toBe('Updated content v2');
    expect(updated?.title).toBe('所有权与 Move 语义');

    const snapshots = store.listSnapshots(createdPlugin.id, c1.id);
    expect(snapshots.length).toBe(1);
    const snapJson = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'snapshots', snapshots[0]), 'utf8'),
    ) as { card: { content: string; title: string } };
    expect(snapJson.card.content).toBe('Original content v1');
    expect(snapJson.card.title).toBe('所有权三条规则');

    // Reorder cards
    const reordered = store.reorderCards(createdPlugin.id, [c2.id, c1.id]);
    expect(reordered.map((c) => c.id)).toEqual([c2.id, c1.id]);
    expect(reordered[0].order).toBe(0);
    expect(reordered[1].order).toBe(1);
    expect(store.getPlugin(createdPlugin.id)!.cards.map((c) => c.id)).toEqual([c2.id, c1.id]);

    // Delete card
    expect(store.deleteCard(createdPlugin.id, c1.id)).toBe(true);
    expect(store.getCard(createdPlugin.id, c1.id)).toBeNull();
    expect(store.deleteCard(createdPlugin.id, c1.id)).toBe(false);
  });

  it('schedules FSRS reviews via ts-fsrs and persists updated state', () => {
    const before = store.getCard('plug-algo', 'card-algo-lru-lab')!;
    expect(before.fsrs.reps).toBe(0);

    const afterGood = store.reviewCard('plug-algo', 'card-algo-lru-lab', 3)!;
    expect(afterGood.fsrs.reps).toBe(1);
    expect(afterGood.fsrs.lastReview).toBeDefined();
    expect(afterGood.fsrs.stability).toBeGreaterThan(0);

    // Reload from disk to confirm persistence
    const reloaded = store.getCard('plug-algo', 'card-algo-lru-lab')!;
    expect(reloaded.fsrs.reps).toBe(1);
    expect(reloaded.fsrs.due).toBe(afterGood.fsrs.due);

    // Rate Again (1)
    const afterAgain = store.reviewCard('plug-algo', 'card-algo-lru-lab', 1)!;
    expect(afterAgain.fsrs.reps).toBe(2);
    expect(store.reviewCard('plug-algo', 'nonexistent-card', 3)).toBeNull();
  });

  it('handles CRUD for plans, stickies, and chat history', () => {
    const plan = store.createPlan({
      text: '刷完 2 道滑动窗口题',
      done: false,
      estimatedMinutes: 20,
      pluginId: 'plug-algo',
      cardId: 'card-algo-sliding',
    });
    expect(store.listPlans().some((p) => p.id === plan.id)).toBe(true);

    const toggled = store.updatePlan(plan.id, { done: true });
    expect(toggled?.done).toBe(true);
    expect(store.deletePlan(plan.id)).toBe(true);
    expect(store.deletePlan(plan.id)).toBe(false);

    // Starter sticky-1 is pinned and sorts first
    const starterStickies = store.listStickies();
    expect(starterStickies[0].id).toBe('sticky-1');
    expect(starterStickies[0].pinned).toBe(true);

    const unpinnedSticky = store.createSticky({
      title: '红蓝二分不变量',
      text: 'l=-1, r=n, while (l + 1 < r)',
      accent: 'sky',
      pluginId: 'plug-algo',
      cardId: 'card-algo-binary',
    });
    expect(store.listStickies().some((s) => s.id === unpinnedSticky.id)).toBe(true);
    // Pinned starter sticky must stay ahead of newer unpinned sticky
    expect(store.listStickies()[0].id).toBe('sticky-1');

    // Pinning via updateSticky promotes it into the pinned group (newest updatedAt first)
    const promoted = store.updateSticky(unpinnedSticky.id, { title: '二分模板', pinned: true });
    expect(promoted?.title).toBe('二分模板');
    expect(promoted?.pinned).toBe(true);
    expect(store.listStickies()[0].id).toBe(unpinnedSticky.id);
    expect(store.listStickies()[1].id).toBe('sticky-1');

    // Creating a new pinned sticky directly places it at the top
    const createdPinned = store.createSticky({
      title: '滑窗单调性口诀',
      text: '右扩进窗、条件触发左缩、O(n) 不回头',
      accent: 'mint',
      pinned: true,
    });
    expect(store.listStickies()[0].id).toBe(createdPinned.id);

    expect(store.deleteSticky(createdPinned.id)).toBe(true);
    expect(store.deleteSticky(unpinnedSticky.id)).toBe(true);

    expect(store.getChatHistory('card-algo-lru-lab')).toEqual([]);
    const msg1 = store.appendChatMessage('card-algo-lru-lab', {
      role: 'user',
      content: '为什么需要双向链表而不是单向链表？',
    });
    expect(msg1.id).toBeTruthy();
    store.appendChatMessage('card-algo-lru-lab', {
      role: 'assistant',
      content: '因为 O(1) 删除任意命中节点需要直接拿到前驱节点 prev 指针。',
      modelUsed: 'deepseek-chat',
    });
    expect(store.getChatHistory('card-algo-lru-lab').length).toBe(2);
    store.clearChatHistory('card-algo-lru-lab');
    expect(store.getChatHistory('card-algo-lru-lab')).toEqual([]);
  });

  it('masks API keys, preserves keys on blank updates, and supports oc_api env fallback', () => {
    const defaultSettings = store.getSettings();
    expect(defaultSettings.theme).toBe('sketch-light');
    expect(defaultSettings.primary.provider).toBe('deepseek');
    expect(defaultSettings.primary.model).toBe('deepseek-chat');
    expect(defaultSettings.reasoner.model).toBe('deepseek-reasoner');
    expect(defaultSettings.reasoner.enabled).toBe(false);
    expect(store.getPublicSettings().reasoner.enabled).toBe(false);
    expect(defaultSettings.primary.baseUrl).toBe('https://api.deepseek.com/v1');

    // Enabling separate reasoner slot persists and stays enabled across unrelated updates
    const enabledReasoner = store.updateSettings({
      reasoner: {
        enabled: true,
        provider: 'deepseek',
        apiKey: '',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-reasoner',
      },
    });
    expect(enabledReasoner.reasoner.enabled).toBe(true);
    expect(store.updateSettings({ theme: 'sketch-light' }).reasoner.enabled).toBe(true);
    expect(
      store.updateSettings({
        reasoner: {
          enabled: false,
          provider: 'deepseek',
          apiKey: '',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-reasoner',
        },
      }).reasoner.enabled,
    ).toBe(false);
    expect(defaultSettings.compactionThresholdPct).toBe(75);
    expect(defaultSettings.maxContextTokens).toBe(128000);
    expect(defaultSettings.permissionGateEnabled).toBe(false);

    // Save a secret key and verify public masking
    const pub1 = store.updateSettings({
      primary: {
        provider: 'deepseek',
        apiKey: 'sk-live-secret-key-9876',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
    });
    expect(pub1.primary.hasApiKey).toBe(true);
    expect(pub1.primary.apiKeyMasked).toBe('sk-l****9876');
    expect('apiKey' in pub1.primary).toBe(false);

    // Sending empty string preserves saved API key
    const pub2 = store.updateSettings({
      theme: 'chalk-dark',
      primary: {
        provider: 'deepseek',
        apiKey: '',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
    });
    expect(pub2.theme).toBe('chalk-dark');
    expect(pub2.primary.hasApiKey).toBe(true);
    expect(store.getSettings().primary.apiKey).toBe('sk-live-secret-key-9876');

    // Explicit clear removes saved key
    const pub3 = store.updateSettings({
      primary: {
        provider: 'deepseek',
        apiKey: '__CLEAR__',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      },
    });
    expect(pub3.primary.hasApiKey).toBe(false);
    expect(pub3.primary.apiKeyMasked).toBe('');

    // OpenCode Go (oc_api) env fallback on a fresh vault with no saved key
    const ocTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-oc-'));
    const ocStore = createVaultStore(ocTmp);
    try {
      process.env.oc_api = 'oc-test-token-abcd1234';
      const ocSettings = ocStore.getSettings();
      expect(ocSettings.primary.provider).toBe('openai-compatible');
      expect(ocSettings.primary.baseUrl).toBe('https://opencode.ai/zen/go/v1');
      expect(ocSettings.primary.model).toBe('deepseek-v4.1-flash');
      expect(ocSettings.primary.apiKey).toBe('oc-test-token-abcd1234');
      expect(ocSettings.reasoner.provider).toBe('openai-compatible');
      expect(ocSettings.reasoner.model).toBe('deepseek-v4-pro');
      expect(ocSettings.reasoner.apiKey).toBe('oc-test-token-abcd1234');

      const ocPub = ocStore.getPublicSettings();
      expect(ocPub.primary.hasApiKey).toBe(true);
      expect(ocPub.primary.apiKeyMasked).toBe('oc-t****1234');
      expect(JSON.stringify(ocPub)).not.toContain('oc-test-token-abcd1234');
    } finally {
      ocStore.close();
      fs.rmSync(ocTmp, { recursive: true, force: true });
    }
  });

  it('searches cards cleanly across English and Chinese queries via SQLite index', () => {
    const mcpHits = store.searchCards('MCP');
    expect(mcpHits.some((c) => c.id === 'card-harness-mcp-lab')).toBe(true);

    const cjkHits = store.searchCards('久期');
    expect(cjkHits.some((c) => c.id === 'card-fin-bond-duration')).toBe(true);

    const added = store.createCard('plug-harness', {
      title: '量子纠错编码笔记',
      tag: '前沿',
      bentoSpan: 'square',
      accent: 'lilac',
      estimatedMinutes: 6,
      summary: 'Surface Code 逻辑比特容错阈值',
      renderKind: 'markdown',
      content: '表面码通过稳定子测量定位比特翻转错误。',
    });
    expect(store.searchCards('表面码').some((c) => c.id === added.id)).toBe(true);

    store.deleteCard('plug-harness', added.id);
    expect(store.searchCards('表面码').some((c) => c.id === added.id)).toBe(false);
  });

  it('stores, lists, and retrieves uploaded reference files safely per plugin', () => {
    const payload = Buffer.from('# Chapter 1\nAttention is all you need.\n', 'utf8');
    const saved = store.saveReferenceFile('plug-harness', '../../notes/课程讲义.md', payload);
    expect(saved.pluginId).toBe('plug-harness');
    expect(saved.filename).toBe('课程讲义.md');
    expect(saved.ext).toBe('.md');
    expect(saved.sizeBytes).toBe(payload.byteLength);
    expect(fs.existsSync(saved.diskPath)).toBe(true);
    expect(saved.diskPath.startsWith(path.join(tmpDir, 'references', 'plug-harness'))).toBe(true);

    const listed = store.listReferenceFiles('plug-harness');
    expect(listed.length).toBe(1);
    expect(listed[0].id).toBe(saved.id);
    expect(listed[0].filename).toBe('课程讲义.md');
    expect('diskPath' in listed[0]).toBe(false);

    const handle = store.getReferenceFile('plug-harness', saved.id);
    expect(handle).not.toBeNull();
    expect(fs.readFileSync(handle!.diskPath, 'utf8')).toContain('Attention is all you need.');
    expect(store.getReferenceFile('plug-harness', 'missing-id')).toBeNull();
  });

  it('supports zero-copy local file and directory linking, safe resolution, and non-destructive unlink', () => {
    const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-local-ebooks-'));
    try {
      // Create a standalone file + nested directory structure (depth 0, 1, 2, 3 + skipped dirs)
      const standaloneBook = path.join(extDir, 'macro-guide.md');
      fs.writeFileSync(standaloneBook, '# Macro Guide\nReal interest rates.\n', 'utf8');

      const libraryDir = path.join(extDir, 'AiLibrary');
      fs.mkdirSync(path.join(libraryDir, 'ch1', 'notes', 'too-deep'), { recursive: true });
      fs.mkdirSync(path.join(libraryDir, 'node_modules', 'pkg'), { recursive: true });
      fs.writeFileSync(path.join(libraryDir, 'readme.md'), 'Root readme', 'utf8');
      fs.writeFileSync(path.join(libraryDir, 'ch1', 'transformers.html'), '<h1>Transformers</h1>', 'utf8');
      fs.writeFileSync(path.join(libraryDir, 'ch1', 'notes', 'summary.txt'), 'Depth 2 ok', 'utf8');
      fs.writeFileSync(path.join(libraryDir, 'ch1', 'notes', 'too-deep', 'ignored.md'), 'Depth 3 ignored', 'utf8');
      fs.writeFileSync(path.join(libraryDir, 'ch1', 'binary.exe'), 'ignored ext', 'utf8');
      fs.writeFileSync(path.join(libraryDir, 'node_modules', 'pkg', 'dep.md'), 'skipped dir', 'utf8');

      // Missing path must throw
      expect(() =>
        store.addLinkedReference('plug-finance', path.join(extDir, 'does-not-exist.pdf')),
      ).toThrow();

      // Link single file + verify deduplication
      const fileLink = store.addLinkedReference('plug-finance', standaloneBook);
      expect(fileLink.kind).toBe('file');
      expect(fileLink.label).toBe('macro-guide.md');
      const dupLink = store.addLinkedReference('plug-finance', standaloneBook);
      expect(dupLink.id).toBe(fileLink.id);

      // Link directory
      const dirLink = store.addLinkedReference('plug-finance', libraryDir);
      expect(dirLink.kind).toBe('directory');
      expect(dirLink.label).toBe('AiLibrary');

      // Also upload a file to confirm merged listing excludes _links.json / index.json
      const uploaded = store.saveReferenceFile(
        'plug-finance',
        'uploaded-sheet.csv',
        Buffer.from('a,b\n1,2\n', 'utf8'),
      );

      const links = store.listLinkedReferences('plug-finance');
      expect(links.length).toBe(2);

      const refs = store.listReferences('plug-finance');
      const names = refs.map((r) => r.name);
      expect(names).toContain('uploaded-sheet.csv');
      expect(names).toContain('macro-guide.md');
      expect(names).toContain('AiLibrary/readme.md');
      expect(names).toContain('AiLibrary/ch1/transformers.html');
      expect(names).toContain('AiLibrary/ch1/notes/summary.txt');
      expect(names).not.toContain('_links.json');
      expect(names).not.toContain('index.json');
      expect(names).not.toContain('AiLibrary/ch1/notes/too-deep/ignored.md');
      expect(names).not.toContain('AiLibrary/ch1/binary.exe');
      expect(names).not.toContain('AiLibrary/node_modules/pkg/dep.md');

      // Resolve uploaded file by name and id
      const resolvedUpByName = store.resolveReferenceFile('plug-finance', 'uploaded-sheet.csv');
      expect(resolvedUpByName?.source).toBe('uploaded');
      expect(fs.readFileSync(resolvedUpByName!.absPath, 'utf8')).toContain('1,2');
      expect(store.resolveReferenceFile('plug-finance', uploaded.id)?.source).toBe('uploaded');

      // Resolve linked file and linked directory nested file
      const resolvedFile = store.resolveReferenceFile('plug-finance', 'macro-guide.md');
      expect(resolvedFile).toEqual({
        absPath: path.resolve(standaloneBook),
        name: 'macro-guide.md',
        source: 'linked',
      });
      const resolvedNested = store.resolveReferenceFile(
        'plug-finance',
        'AiLibrary/ch1/transformers.html',
      );
      expect(resolvedNested).toEqual({
        absPath: path.resolve(libraryDir, 'ch1', 'transformers.html'),
        name: 'AiLibrary/ch1/transformers.html',
        source: 'linked',
      });

      // Security: block traversal and metadata files
      expect(store.resolveReferenceFile('plug-finance', '../_links.json')).toBeNull();
      expect(store.resolveReferenceFile('plug-finance', '../../plans.json')).toBeNull();
      expect(store.resolveReferenceFile('plug-finance', '_links.json')).toBeNull();
      expect(store.resolveReferenceFile('plug-finance', 'index.json')).toBeNull();

      // Safe unlink removes metadata ONLY; original disk files MUST remain untouched!
      expect(store.removeLinkedReference('plug-finance', fileLink.id)).toBe(true);
      expect(store.removeLinkedReference('plug-finance', fileLink.id)).toBe(false);
      expect(fs.existsSync(standaloneBook)).toBe(true);
      expect(fs.readFileSync(standaloneBook, 'utf8')).toContain('Real interest rates.');
      expect(store.resolveReferenceFile('plug-finance', 'macro-guide.md')).toBeNull();

      expect(store.removeLinkedReference('plug-finance', dirLink.id)).toBe(true);
      expect(fs.existsSync(path.join(libraryDir, 'ch1', 'transformers.html'))).toBe(true);
      expect(store.listLinkedReferences('plug-finance')).toEqual([]);
    } finally {
      fs.rmSync(extDir, { recursive: true, force: true });
    }
  });

  it('boots 100% empty when seedDemo is false and populates clean generic demo on seedDemoWorkspace()', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-empty-vault-'));
    const emptyStore = new VaultStore({ rootDir: emptyDir, seedDemo: false });
    try {
      await emptyStore.init();
      expect(emptyStore.listPlugins()).toEqual([]);
      expect(emptyStore.listPlans()).toEqual([]);
      expect(emptyStore.listStickies()).toEqual([]);
      expect(emptyStore.listLinkedReferences('plug-algo')).toEqual([]);
      expect(emptyStore.listLinkedReferences('plug-harness')).toEqual([]);

      const seeded = emptyStore.seedDemoWorkspace();
      expect(seeded.plugins.length).toBe(5);
      expect(seeded.plans.length).toBe(4);
      expect(seeded.stickies.length).toBe(2);
      for (const p of seeded.plugins) {
        expect(emptyStore.listLinkedReferences(p.id)).toEqual([]);
      }
    } finally {
      emptyStore.close();
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('respects LEARNING_OS_VAULT_DIR and VAULT_DIR env overrides for Electron packaging', async () => {
    const customVault = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-electron-vault-'));
    let envStore: VaultStore | null = null;
    try {
      process.env.LEARNING_OS_VAULT_DIR = customVault;
      envStore = createVaultStore({ seedDemo: false });
      expect(envStore.getVaultDir()).toBe(path.resolve(customVault));
      await envStore.init();
      expect(envStore.listPlugins()).toEqual([]);
      expect(fs.existsSync(path.join(customVault, 'plans.json'))).toBe(true);
    } finally {
      envStore?.close();
      fs.rmSync(customVault, { recursive: true, force: true });
    }
  });

  it('persists 1M+ maxContextTokens, model capability flags, web snapshots, and per-source enable toggles', () => {
    // 1. 1M context budget + capability flags + strictSourceGrounding persistence
    const updatedPub = store.updateSettings({
      maxContextTokens: 1_000_000,
      primaryModelContextLimit: 1_000_000,
      primarySupportsVision: true,
      contextBudgetMode: 'max',
      strictSourceGrounding: true,
    });
    expect(updatedPub.maxContextTokens).toBe(1_000_000);
    expect(updatedPub.primaryModelContextLimit).toBe(1_000_000);
    expect(updatedPub.primarySupportsVision).toBe(true);
    expect(updatedPub.contextBudgetMode).toBe('max');
    expect(updatedPub.strictSourceGrounding).toBe(true);

    // Clamps cleanly at 2_000_000 ceiling
    const cappedPub = store.updateSettings({ maxContextTokens: 5_000_000 });
    expect(cappedPub.maxContextTokens).toBe(2_000_000);
    expect(store.getSettings().maxContextTokens).toBe(2_000_000);

    // 2. Web snapshot persistence via saveWebReference + resolveReferenceFile
    const savedWeb = store.saveWebReference('plug-harness', {
      filename: 'anthropic-llms.md',
      content: '# Anthropic Docs\nPrompt caching keeps static prefixes warm.\n',
      url: 'https://docs.anthropic.com/llms.txt',
      sourceKind: 'llms-txt',
      pageCount: 4,
    });
    expect(savedWeb.source).toBe('web');
    expect(savedWeb.enabled).toBe(true);
    expect(savedWeb.sourceUrl).toBe('https://docs.anthropic.com/llms.txt');
    expect(savedWeb.sourceKind).toBe('llms-txt');
    expect(savedWeb.pageCount).toBe(4);

    // Re-importing same URL updates cleanly without duplicating
    const refreshedWeb = store.saveWebReference('plug-harness', {
      filename: 'anthropic-llms.md',
      content: '# Anthropic Docs v2\nUpdated caching guidance.\n',
      url: 'https://docs.anthropic.com/llms.txt',
      sourceKind: 'llms-txt',
      pageCount: 6,
    });
    expect(refreshedWeb.id).toBe(savedWeb.id);
    expect(refreshedWeb.pageCount).toBe(6);

    // Internal files (_web_sources.json, _sources_state.json, library.sqlite, library-index.json) must never leak into listReferences
    const refDir = store.getReferencesDir('plug-harness');
    fs.writeFileSync(path.join(refDir, 'library-index.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(refDir, 'library.sqlite'), '', 'utf8');

    const refsBeforeToggle = store.listReferences('plug-harness');
    expect(refsBeforeToggle.filter((r) => r.source === 'web').length).toBe(1);
    const refNames = refsBeforeToggle.map((r) => r.name);
    expect(refNames).toContain('anthropic-llms.md');
    expect(refNames).not.toContain('_web_sources.json');
    expect(refNames).not.toContain('_sources_state.json');
    expect(refNames).not.toContain('library-index.json');
    expect(refNames).not.toContain('library.sqlite');

    // resolveReferenceFile resolves web snapshots and blocks internal files
    const resolvedWeb = store.resolveReferenceFile('plug-harness', 'anthropic-llms.md');
    expect(resolvedWeb?.source).toBe('web');
    expect(fs.readFileSync(resolvedWeb!.absPath, 'utf8')).toContain('Anthropic Docs v2');
    expect(store.resolveReferenceFile('plug-harness', '_web_sources.json')).toBeNull();
    expect(store.resolveReferenceFile('plug-harness', '_sources_state.json')).toBeNull();
    expect(store.resolveReferenceFile('plug-harness', 'library.sqlite')).toBeNull();

    // 3. Per-source enable/disable toggle persisted in _sources_state.json
    const afterDisable = store.setReferenceEnabled('plug-harness', 'anthropic-llms.md', false);
    expect(afterDisable.find((r) => r.name === 'anthropic-llms.md')?.enabled).toBe(false);
    expect(
      store.listReferences('plug-harness').find((r) => r.name === 'anthropic-llms.md')?.enabled,
    ).toBe(false);

    const afterReenable = store.setReferenceEnabled('plug-harness', 'anthropic-llms.md', true);
    expect(afterReenable.find((r) => r.name === 'anthropic-llms.md')?.enabled).toBe(true);
  });

  it('recovers gracefully from corrupt JSON files and rejects NUL-byte reference paths', () => {
    // Corrupt plans.json and settings.json must not crash readers
    fs.writeFileSync(path.join(tmpDir, 'plans.json'), '{not valid json', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'settings.json'), '<<<corrupt>>>', 'utf8');
    expect(store.listPlans()).toEqual([]);
    expect(store.getSettings().maxContextTokens).toBe(128000);

    // Corrupt card JSON inside a plugin cards/ dir must be skipped cleanly
    const corruptCardPath = path.join(tmpDir, 'plugins', 'plug-harness', 'cards', 'corrupt.json');
    fs.writeFileSync(corruptCardPath, '{"bad": true}', 'utf8');
    const plugin = store.getPlugin('plug-harness');
    expect(plugin).not.toBeNull();
    expect(plugin!.cards.length).toBeGreaterThanOrEqual(6);

    // NUL byte paths must be rejected
    expect(store.resolveReferenceFile('plug-harness', 'notes.md\0.txt')).toBeNull();
    expect(() => store.addLinkedReference('plug-harness', 'C:\\bad\0path')).toThrow();

    // Atomic JSON writes must not leave .tmp artifacts behind
    store.updatePlan('nonexistent', { done: true });
    store.createPlan({ text: 'Atomic write check', done: false, estimatedMinutes: 5 });
    const tmpFiles = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'));
    expect(tmpFiles).toEqual([]);
  });

  it('supports multimedia extensions, transcription/remoteAccess masking, and vault/tools/ CRUD', () => {
    // 1. Multimedia extensions in linked directories
    const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-media-'));
    try {
      const mediaFiles = [
        'diagram.png',
        'slide.jpg',
        'photo.jpeg',
        'chart.webp',
        'anim.gif',
        'lecture.mp3',
        'voice.wav',
        'podcast.m4a',
        'clip.ogg',
        'lossless.flac',
        'course.mp4',
        'old.avi',
        'hd.mkv',
        'screen.mov',
        'web.webm',
      ];
      for (const name of mediaFiles) {
        fs.writeFileSync(path.join(mediaDir, name), 'dummy', 'utf8');
      }
      store.addLinkedReference('plug-video', mediaDir);
      const refs = store.listReferences('plug-video');
      const dirLabel = path.basename(mediaDir);
      for (const name of mediaFiles) {
        expect(refs.some((r) => r.name === `${dirLabel}/${name}` && r.source === 'linked')).toBe(
          true,
        );
      }
    } finally {
      fs.rmSync(mediaDir, { recursive: true, force: true });
    }

    // 2. transcription & remoteAccess settings persistence, masking, and token generation
    const pub1 = store.updateSettings({
      transcription: {
        enabled: true,
        provider: 'openai-compatible',
        apiKey: 'sk-whisper-secret-4321',
        baseUrl: 'https://api.openai.com/v1',
        model: 'whisper-1',
      },
      remoteAccess: {
        enabled: true,
        publicUrl: 'https://study.example.com',
        accessToken: 'tok-manual-secret-9999',
      },
    });
    expect(pub1.transcription?.enabled).toBe(true);
    expect(pub1.transcription?.hasApiKey).toBe(true);
    expect(pub1.transcription?.apiKeyMasked).toBe('sk-w****4321');
    expect('apiKey' in (pub1.transcription || {})).toBe(false);

    expect(pub1.remoteAccess?.enabled).toBe(true);
    expect(pub1.remoteAccess?.publicUrl).toBe('https://study.example.com');
    expect(pub1.remoteAccess?.hasAccessToken).toBe(true);
    expect(pub1.remoteAccess?.accessTokenMasked).toBe('tok-****9999');
    expect('accessToken' in (pub1.remoteAccess || {})).toBe(false);

    // Blank update preserves existing secrets
    const pub2 = store.updateSettings({
      transcription: {
        enabled: true,
        provider: 'openai-compatible',
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        model: 'whisper-1',
      },
      remoteAccess: {
        enabled: true,
        publicUrl: 'https://study.example.com',
        accessToken: '',
      },
    });
    expect(pub2.transcription?.hasApiKey).toBe(true);
    expect(pub2.remoteAccess?.hasAccessToken).toBe(true);
    expect(store.getSettings().transcription?.apiKey).toBe('sk-whisper-secret-4321');
    expect(store.getSettings().remoteAccess?.accessToken).toBe('tok-manual-secret-9999');

    // generateRemoteAccessToken creates a base64url token, auto-enables remoteAccess, persists it, and masks it publicly
    store.updateSettings({ remoteAccess: { enabled: false } });
    expect(store.getSettings().remoteAccess?.enabled).toBe(false);
    const generatedToken = store.generateRemoteAccessToken();
    expect(generatedToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(store.getSettings().remoteAccess?.enabled).toBe(true);
    expect(store.getSettings().remoteAccess?.accessToken).toBe(generatedToken);
    expect(store.getSettings().remoteAccess?.publicUrl).toBe('https://study.example.com');
    const pub3 = store.getPublicSettings();
    expect(pub3.remoteAccess?.enabled).toBe(true);
    expect(pub3.remoteAccess?.hasAccessToken).toBe(true);
    expect(JSON.stringify(pub3)).not.toContain(generatedToken);

    // 3. vault/tools/ CustomToolDefinition CRUD
    expect(store.listCustomTools()).toEqual([]);
    const now = new Date().toISOString();
    const savedTool = store.saveCustomTool({
      id: 'tool-csv-stats',
      name: 'csv_column_stats',
      description: 'Compute basic min/max/avg stats on a CSV file',
      parametersSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
      scriptCode: 'import sys, json\nprint(json.dumps({"ok": True}))\n',
      allowedPaths: [tmpDir],
      enabled: true,
      approvedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    expect(savedTool.id).toBe('tool-csv-stats');
    expect(fs.existsSync(path.join(tmpDir, 'tools', 'tool-csv-stats.json'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'tools', 'tool-csv-stats.py'))).toBe(true);
    expect(store.listCustomTools().length).toBe(1);
    expect(store.getCustomTool('tool-csv-stats')?.name).toBe('csv_column_stats');
    expect(store.getCustomTool('csv_column_stats')?.id).toBe('tool-csv-stats');

    const updatedTool = store.updateCustomTool('tool-csv-stats', {
      enabled: false,
      description: 'Updated CSV stats helper',
      scriptCode: 'print("updated")\n',
    });
    expect(updatedTool?.enabled).toBe(false);
    expect(updatedTool?.description).toBe('Updated CSV stats helper');
    expect(fs.readFileSync(path.join(tmpDir, 'tools', 'tool-csv-stats.py'), 'utf8')).toBe(
      'print("updated")\n',
    );

    // Invalid ID/name must be rejected
    expect(() =>
      store.saveCustomTool({
        ...savedTool,
        id: '../escape',
      }),
    ).toThrow();
    expect(() =>
      store.saveCustomTool({
        ...savedTool,
        id: 'tool-bad-name',
        name: 'bad name!',
      }),
    ).toThrow();

    expect(store.deleteCustomTool('tool-csv-stats')).toBe(true);
    expect(store.deleteCustomTool('tool-csv-stats')).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'tools', 'tool-csv-stats.json'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'tools', 'tool-csv-stats.py'))).toBe(false);
    expect(store.listCustomTools()).toEqual([]);
  });

  it('manages card revisions (max 15 + undoable rollback), UIPreferences clamping, MCP servers masking, and diagnostic error ring buffer', () => {
    // 1. Card revisions: auto-save on content change + explicit save + max 15 cap + undoable rollback
    const card = store.createCard('plug-harness', {
      id: 'card-rev-test',
      title: '互动测试卡',
      tag: '互动卡片',
      bentoSpan: 'wide',
      accent: 'sky',
      estimatedMinutes: 5,
      summary: 'v0',
      renderKind: 'interactive-html',
      content: '<div>v0</div>',
    });
    expect(store.listCardRevisions('plug-harness', card.id)).toEqual([]);

    // Updating content automatically saves previous version v0
    store.updateCard('plug-harness', card.id, { content: '<div>v1</div>', summary: 'v1' });
    const revsAfterV1 = store.listCardRevisions('plug-harness', card.id);
    expect(revsAfterV1.length).toBe(1);
    expect(revsAfterV1[0].content).toBe('<div>v0</div>');

    // Explicit saveCardRevision + updateCard right after must not duplicate identical revision
    const explicitRev = store.saveCardRevision('plug-harness', card.id, 'AI 热修前备份');
    expect(explicitRev?.content).toBe('<div>v1</div>');
    expect(explicitRev?.reason).toBe('AI 热修前备份');
    store.updateCard('plug-harness', card.id, { content: '<div>v2</div>', summary: 'v2' });
    expect(store.listCardRevisions('plug-harness', card.id).length).toBe(2);

    // Rollback to v0 saves v2 first (undoable!) and restores v0
    const v0RevId = revsAfterV1[0].revisionId;
    const rolledBack = store.rollbackCardRevision('plug-harness', card.id, v0RevId);
    expect(rolledBack?.content).toBe('<div>v0</div>');
    expect(rolledBack?.summary).toBe('v0');
    const revsAfterRollback = store.listCardRevisions('plug-harness', card.id);
    expect(revsAfterRollback[0].content).toBe('<div>v2</div>');

    // Cap at 15 revisions max
    for (let i = 0; i < 20; i++) {
      store.updateCard('plug-harness', card.id, { content: `<div>v-loop-${i}</div>` });
    }
    expect(store.listCardRevisions('plug-harness', card.id).length).toBe(15);

    // 2. UIPreferences defaults, clamping, allowlist, hex validation, closeBehavior, reset
    const defPrefs = store.getPreferences();
    expect(defPrefs.fontScale).toBe(1);
    expect(defPrefs.lineHeight).toBe(1.7);
    expect(defPrefs.paperTint).toBe('warm');
    expect(defPrefs.defaultReasoningEffort).toBe('medium');
    expect(defPrefs.closeBehavior).toBe('ask');

    const clamped = store.updatePreferences({
      fontScale: 2.5,
      lineHeight: 0.9,
      paperTint: 'sage',
      highlightYellow: '#aabbcc',
      defaultReasoningEffort: 'high',
      closeBehavior: 'tray',
    });
    expect(clamped.fontScale).toBe(1.35);
    expect(clamped.lineHeight).toBe(1.45);
    expect(clamped.paperTint).toBe('sage');
    expect(clamped.highlightYellow).toBe('#AABBCC');
    expect(clamped.defaultReasoningEffort).toBe('high');
    expect(clamped.closeBehavior).toBe('tray');
    expect(store.updatePreferences({ closeBehavior: 'quit' }).closeBehavior).toBe('quit');

    // Invalid hex color / tint / closeBehavior must be ignored safely
    const safePrefs = store.updatePreferences({
      highlightYellow: 'red; background:url(x)',
      paperTint: 'neon' as unknown as 'warm',
      closeBehavior: 'minimize' as unknown as 'ask',
    });
    expect(safePrefs.highlightYellow).toBe('#AABBCC');
    expect(safePrefs.paperTint).toBe('sage');
    expect(safePrefs.closeBehavior).toBe('quit');

    const reset = store.resetPreferences();
    expect(reset).toEqual(defPrefs);
    expect(reset.closeBehavior).toBe('ask');

    // 3. MCP server configs CRUD + header masking in listPublicMcpServers
    expect(store.listMcpServers()).toEqual([]);
    const httpMcp = store.saveMcpServer({
      name: 'Docs MCP',
      transport: 'http',
      url: 'https://mcp.example.com/rpc',
      headers: { Authorization: 'Bearer super-secret-mcp-token', 'X-Tenant': 'demo' },
      enabled: true,
    });
    const stdioMcp = store.saveMcpServer({
      name: 'Local Tools',
      transport: 'stdio',
      command: 'python',
      args: ['-m', 'my_mcp'],
      enabled: false,
    });
    expect(store.listMcpServers().length).toBe(2);
    expect(store.getMcpServer(httpMcp.id)?.headers?.Authorization).toBe(
      'Bearer super-secret-mcp-token',
    );

    const publicMcps = store.listPublicMcpServers();
    expect(publicMcps.length).toBe(2);
    const pubHttp = publicMcps.find((m) => m.id === httpMcp.id)!;
    expect(pubHttp.hasHeaders).toBe(true);
    expect(pubHttp.headerKeys).toEqual(['Authorization', 'X-Tenant']);
    expect('headers' in pubHttp).toBe(false);
    expect(JSON.stringify(publicMcps)).not.toContain('super-secret-mcp-token');

    const updatedMcp = store.updateMcpServer(stdioMcp.id, { enabled: true, name: 'Local MCP v2' });
    expect(updatedMcp?.enabled).toBe(true);
    expect(updatedMcp?.name).toBe('Local MCP v2');
    expect(store.deleteMcpServer(httpMcp.id)).toBe(true);
    expect(store.deleteMcpServer(httpMcp.id)).toBe(false);

    // 4. Diagnostic errors ring buffer (max 50 + secret redaction + limit)
    for (let i = 0; i < 60; i++) {
      store.recordDiagnosticError({
        source: i % 2 === 0 ? 'frontend' : 'backend',
        message: `Err #${i} with Bearer secretTokenValue12345 and sk-secretkey999999`,
        stack: 'Error: boom\n    at test.ts:1:1',
      });
    }
    const allErrs = store.listDiagnosticErrors();
    expect(allErrs.length).toBe(50);
    expect(allErrs[0].message).toContain('Err #59');
    expect(allErrs[0].message).not.toContain('secretTokenValue12345');
    expect(allErrs[0].message).not.toContain('sk-secretkey999999');
    expect(store.listDiagnosticErrors(5).length).toBe(5);
  });

  it('persists UIPreferences.locale and generates pure English demo data on seedDemoWorkspace("en")', async () => {
    // 1. Locale persistence and validation
    expect(store.getPreferences().locale).toBe('zh-CN');
    expect(store.updatePreferences({ locale: 'en' }).locale).toBe('en');
    expect(store.getPreferences().locale).toBe('en');
    // Invalid locale must be ignored
    expect(
      store.updatePreferences({ locale: 'fr' as unknown as 'en' }).locale,
    ).toBe('en');
    expect(store.resetPreferences().locale).toBe('zh-CN');

    // 2. Pure English demo seed on fresh empty vault (ZERO Chinese characters!)
    const enDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-os-en-seed-'));
    const enStore = new VaultStore({ rootDir: enDir, seedDemo: false });
    try {
      await enStore.init();
      expect(enStore.listPlugins()).toEqual([]);

      const seeded = enStore.seedDemoWorkspace('en');
      expect(seeded.plugins.map((p) => p.name)).toEqual([
        'Agent Harness',
        'Finance & Economics',
        'Video Courses',
        'English Practice',
        'Algorithms & Code',
      ]);
      expect(seeded.plans.length).toBe(4);
      expect(seeded.stickies.length).toBe(2);
      expect(seeded.stickies[0].pinned).toBe(true);

      // Zero CJK characters anywhere in English seed payload
      const serialized = JSON.stringify(seeded);
      expect(serialized).not.toMatch(/[\u4e00-\u9fff]/);

      // Verify all 5 English interactive HTML widgets have valid JS and call LearningBridge
      const enWidgets = seeded.plugins.flatMap((p) =>
        p.cards.filter((c) => c.renderKind === 'interactive-html'),
      );
      expect(enWidgets.length).toBe(5);
      for (const widget of enWidgets) {
        expect(widget.content).toContain('<html lang="en">');
        expect(widget.content).toContain('LearningBridge');
        expect(widget.content).not.toMatch(/https?:\/\/(cdn|unpkg|jsdelivr)/i);
        const match = widget.content.match(/<script>([\s\S]*?)<\/script>/);
        expect(match).not.toBeNull();
        expect(() => new Function(match![1])).not.toThrow();
      }
    } finally {
      enStore.close();
      fs.rmSync(enDir, { recursive: true, force: true });
    }
  });

  it('supports atomic replaceChatHistory and bounded rewindChatHistory', () => {
    const cardId = 'card-chat-rewind-test';
    const m1 = store.appendChatMessage(cardId, { role: 'user', content: 'Turn 1 Q' });
    const m2 = store.appendChatMessage(cardId, { role: 'assistant', content: 'Turn 1 A' });
    store.appendChatMessage(cardId, { role: 'user', content: 'Turn 2 Q' });
    store.appendChatMessage(cardId, { role: 'assistant', content: 'Turn 2 A' });
    expect(store.getChatHistory(cardId).length).toBe(4);

    // Overflow keepCount clamps cleanly to length
    expect(store.rewindChatHistory(cardId, 99).length).toBe(4);

    // Rewind to keep first 2 messages
    const rewound = store.rewindChatHistory(cardId, 2);
    expect(rewound.map((m) => m.id)).toEqual([m1.id, m2.id]);
    expect(store.getChatHistory(cardId).length).toBe(2);

    // replaceChatHistory overwrites atomically (used by /compact)
    const compacted = store.replaceChatHistory(cardId, [
      { id: 'msg-summary', role: 'assistant', content: 'Compacted summary', timestamp: new Date().toISOString() },
      { id: 'msg-last', role: 'user', content: 'Latest follow-up', timestamp: new Date().toISOString() },
    ]);
    expect(compacted.length).toBe(2);
    expect(store.getChatHistory(cardId)[0].content).toBe('Compacted summary');

    // Negative keepCount clamps to 0
    expect(store.rewindChatHistory(cardId, -5)).toEqual([]);
    expect(store.getChatHistory(cardId)).toEqual([]);
  });

  it('persists CardHighlight style/note, videoMeta.sourceRefName, atomic vault/annotations/, and cleans up on deleteCard', () => {
    // 1. CardHighlight style/note + backward compatibility + videoMeta.sourceRefName
    const card = store.createCard('plug-harness', {
      id: 'card-ink-test',
      title: '标注与视频绑定测试卡',
      tag: '测试',
      bentoSpan: 'wide',
      accent: 'paper',
      estimatedMinutes: 5,
      summary: 'Test highlights and videoMeta.sourceRefName',
      renderKind: 'video-companion',
      content: 'Attention is all you need. Residual connections stabilize deep nets.',
      highlights: [
        { id: 'hl-legacy', text: 'Attention is all you need.', color: 'yellow' },
        {
          id: 'hl-rich',
          text: 'Residual connections',
          color: 'coral',
          style: 'wavy',
          note: '缓解深层梯度消失',
          createdAt: '2026-12-26T00:00:00.000Z',
        },
      ],
      videoMeta: {
        sourceRefName: 'lectures/ch01.mp4',
        durationSec: 1800,
        notes: [],
      },
    });

    const reloaded = store.getCard('plug-harness', card.id)!;
    expect(reloaded.highlights?.length).toBe(2);
    expect(reloaded.highlights![0]).toEqual({
      id: 'hl-legacy',
      text: 'Attention is all you need.',
      color: 'yellow',
    });
    expect(reloaded.highlights![1]).toEqual({
      id: 'hl-rich',
      text: 'Residual connections',
      color: 'coral',
      style: 'wavy',
      note: '缓解深层梯度消失',
      createdAt: '2026-12-26T00:00:00.000Z',
    });
    expect(reloaded.videoMeta?.sourceRefName).toBe('lectures/ch01.mp4');

    // Update highlight style to underline & edit note
    const updatedCard = store.updateCard('plug-harness', card.id, {
      highlights: [
        ...reloaded.highlights!,
        { id: 'hl-under', text: 'stabilize deep nets', color: 'sky', style: 'underline', note: '关键结论' },
      ],
    })!;
    expect(updatedCard.highlights?.length).toBe(3);
    expect(updatedCard.highlights![2].style).toBe('underline');

    // 2. getAnnotationDoc / saveAnnotationDoc / deleteAnnotationDoc (with colon in key on Windows!)
    const targetKey = `card:${card.id}`;
    const emptyDoc = store.getAnnotationDoc(targetKey);
    expect(emptyDoc).toEqual({ targetKey, strokes: [], updatedAt: '' });

    const sampleStroke = {
      id: 'stroke-1',
      tool: 'pen' as const,
      color: '#E11D48',
      width: 3,
      opacity: 1,
      anchor: { kind: 'card' as const, refWidth: 680 },
      points: [
        [0.12, 0.25, 0.5] as [number, number, number],
        [0.34, 0.28, 0.7] as [number, number, number],
      ],
      createdAt: new Date().toISOString(),
    };
    const savedDoc = store.saveAnnotationDoc(targetKey, [sampleStroke]);
    expect(savedDoc.targetKey).toBe(targetKey);
    expect(savedDoc.strokes.length).toBe(1);
    expect(savedDoc.updatedAt).toBeTruthy();
    expect(store.getAnnotationDoc(targetKey).strokes[0].id).toBe('stroke-1');

    // Cap strokes cleanly at 2000
    const manyStrokes = Array.from({ length: 2050 }, (_, idx) => ({
      ...sampleStroke,
      id: `stroke-${idx}`,
    }));
    const cappedDoc = store.saveAnnotationDoc(targetKey, manyStrokes);
    expect(cappedDoc.strokes.length).toBe(2000);
    expect(cappedDoc.strokes[0].id).toBe('stroke-50');
    expect(cappedDoc.strokes[1999].id).toBe('stroke-2049');

    // 3. Strict targetKey validation blocks traversal, leading dot, slashes, empty, overly long
    for (const badKey of [
      '',
      '   ',
      '.hidden',
      '..',
      'card:../escape',
      'a/b',
      'a\\b',
      'card:bad\0key',
      'card:bad space',
      'a'.repeat(161),
    ]) {
      expect(() => store.getAnnotationDoc(badKey)).toThrow(/Invalid annotation targetKey/);
      expect(() => store.saveAnnotationDoc(badKey, [])).toThrow(/Invalid annotation targetKey/);
      expect(() => store.deleteAnnotationDoc(badKey)).toThrow(/Invalid annotation targetKey/);
    }

    // 4. deleteCard automatically cleans up card:<cardId> annotation file
    expect(store.deleteCard('plug-harness', card.id)).toBe(true);
    expect(store.getAnnotationDoc(targetKey).strokes).toEqual([]);
    expect(store.deleteAnnotationDoc(targetKey)).toBe(false);

    // Explicit deleteAnnotationDoc works for standalone keys (e.g. pdf page annotations)
    const pdfKey = 'pdf:book.pdf:p12';
    store.saveAnnotationDoc(pdfKey, [sampleStroke]);
    expect(store.getAnnotationDoc(pdfKey).strokes.length).toBe(1);
    expect(store.deleteAnnotationDoc(pdfKey)).toBe(true);
    expect(store.deleteAnnotationDoc(pdfKey)).toBe(false);
  });

  it('persists pdfMeta on pdf-reader cards, lists page annotations by prefix, and cleans all page docs on deleteCard', () => {
    const pdfCard = store.createCard('plug-harness', {
      id: 'card-pdf-paper',
      title: 'Attention Is All You Need',
      tag: 'PDF 精读',
      bentoSpan: 'wide',
      accent: 'coral',
      estimatedMinutes: 30,
      summary: 'Original Transformer paper',
      renderKind: 'pdf-reader',
      content: 'Paper reading notes',
      pdfMeta: {
        sourceRefName: 'papers/attention.pdf',
        totalPages: 15,
        lastPage: 1,
      },
    });

    const loaded = store.getCard('plug-harness', pdfCard.id)!;
    expect(loaded.renderKind).toBe('pdf-reader');
    expect(loaded.pdfMeta).toEqual({
      sourceRefName: 'papers/attention.pdf',
      totalPages: 15,
      lastPage: 1,
    });

    const updated = store.updateCard('plug-harness', pdfCard.id, {
      pdfMeta: { ...loaded.pdfMeta!, lastPage: 5 },
    })!;
    expect(updated.pdfMeta?.lastPage).toBe(5);

    const stroke = {
      id: 's-pdf',
      tool: 'pencil' as const,
      color: '#C82829',
      width: 2.5,
      opacity: 0.82,
      anchor: { kind: 'page' as const, targetId: 'p-1', refWidth: 800 },
      points: [
        [0.2, 0.3, 0.5] as [number, number, number],
        [0.4, 0.35, 0.6] as [number, number, number],
      ],
      createdAt: new Date().toISOString(),
    };

    store.saveAnnotationDoc(`card:${pdfCard.id}`, [stroke]);
    store.saveAnnotationDoc(`pdf:${pdfCard.id}:p10`, [stroke]);
    store.saveAnnotationDoc(`pdf:${pdfCard.id}:p1`, [stroke]);
    store.saveAnnotationDoc(`pdf:${pdfCard.id}:p2`, [stroke, { ...stroke, id: 's-pdf-2' }]);
    store.saveAnnotationDoc('pdf:other-card:p1', [stroke]);

    const pageDocs = store.listAnnotationDocsByPrefix(`pdf:${pdfCard.id}:`);
    expect(pageDocs.map((d) => d.targetKey)).toEqual([
      `pdf:${pdfCard.id}:p1`,
      `pdf:${pdfCard.id}:p2`,
      `pdf:${pdfCard.id}:p10`,
    ]);
    expect(pageDocs[1].strokes.length).toBe(2);

    // Unsafe prefixes return empty array safely
    expect(store.listAnnotationDocsByPrefix('../bad')).toEqual([]);
    expect(store.listAnnotationDocsByPrefix('')).toEqual([]);

    // deleteCard removes card:<id> AND all pdf:<id>:* docs while keeping other-card intact
    expect(store.deleteCard('plug-harness', pdfCard.id)).toBe(true);
    expect(store.getAnnotationDoc(`card:${pdfCard.id}`).strokes).toEqual([]);
    expect(store.listAnnotationDocsByPrefix(`pdf:${pdfCard.id}:`)).toEqual([]);
    expect(store.getAnnotationDoc('pdf:other-card:p1').strokes.length).toBe(1);
    expect(store.deleteAnnotationDoc('pdf:other-card:p1')).toBe(true);
  });

  it('tracks monotonic rev, incremental getSyncChanges, tombstones, LWW stale guards, and concurrent PC+iPad annotation stroke union merge', () => {
    // 1. Initial snapshot has monotonic serverRev >= 1
    const snap0 = store.getSyncSnapshot();
    expect(snap0.serverRev).toBeGreaterThanOrEqual(1);
    expect(snap0.plugins.length).toBe(5);
    expect(snap0.plans.length).toBe(4);
    expect(snap0.stickies.length).toBe(2);

    // Since latest rev -> zero changes
    const emptyDelta = store.getSyncChanges(snap0.serverRev);
    expect(emptyDelta.fullResyncRequired).toBe(false);
    expect(emptyDelta.plugins).toEqual([]);
    expect(emptyDelta.cards).toEqual([]);
    expect(emptyDelta.plans).toEqual([]);
    expect(emptyDelta.stickies).toEqual([]);
    expect(emptyDelta.tombstones).toEqual([]);

    // Negative sinceRev requires full resync
    expect(store.getSyncChanges(-1).fullResyncRequired).toBe(true);

    // 2. Mutations bump rev monotonically and appear in incremental changes
    const sticky = store.createSticky({
      title: 'Sync Sticky',
      text: 'Initial text',
      accent: 'mint',
    });
    const plan = store.createPlan({
      text: 'Sync Plan Item',
      done: false,
      estimatedMinutes: 10,
    });
    store.appendChatMessage('card-algo-lru-lab', { role: 'user', content: 'Sync chat q1' });

    const delta1 = store.getSyncChanges(snap0.serverRev);
    expect(delta1.serverRev).toBeGreaterThan(snap0.serverRev);
    expect(delta1.stickies.some((s) => s.id === sticky.id)).toBe(true);
    expect(delta1.plans.some((p) => p.id === plan.id)).toBe(true);
    expect(delta1.chatsByCard['card-algo-lru-lab']?.length).toBe(1);

    // 3. Tombstones propagate on deletion
    const revBeforeDelete = delta1.serverRev;
    expect(store.deletePlan(plan.id)).toBe(true);
    const deltaAfterDel = store.getSyncChanges(revBeforeDelete);
    expect(
      deltaAfterDel.tombstones.some((t) => t.kind === 'plan' && t.id === plan.id && t.rev > revBeforeDelete),
    ).toBe(true);

    // 4. LWW protection: stale sticky push must be skipped; newer push applies
    const stalePush = store.applySyncPush({
      clientId: 'ipad-1',
      stickies: [
        {
          ...sticky,
          title: 'Stale Old Title',
          updatedAt: '2020-01-01T00:00:00.000Z',
        },
      ],
    });
    expect(stalePush.applied.stickies).toBe(0);
    expect(stalePush.skippedStale).toBe(1);
    expect(store.listStickies().find((s) => s.id === sticky.id)?.title).toBe('Sync Sticky');

    const newerIso = new Date(Date.now() + 60_000).toISOString();
    const freshPush = store.applySyncPush({
      clientId: 'ipad-1',
      stickies: [
        {
          ...sticky,
          title: 'Updated From iPad',
          updatedAt: newerIso,
        },
      ],
    });
    expect(freshPush.applied.stickies).toBe(1);
    expect(store.listStickies().find((s) => s.id === sticky.id)?.title).toBe('Updated From iPad');

    // Stale deletion older than updatedAt must be skipped; newer deletion applies
    const staleDel = store.applySyncPush({
      deletions: [{ kind: 'sticky', id: sticky.id, deletedAt: '2020-01-01T00:00:00.000Z' }],
    });
    expect(staleDel.applied.deletions).toBe(0);
    expect(staleDel.skippedStale).toBe(1);
    expect(store.listStickies().some((s) => s.id === sticky.id)).toBe(true);

    const validDelIso = new Date(Date.now() + 120_000).toISOString();
    const validDel = store.applySyncPush({
      deletions: [{ kind: 'sticky', id: sticky.id, deletedAt: validDelIso }],
    });
    expect(validDel.applied.deletions).toBe(1);
    expect(store.listStickies().some((s) => s.id === sticky.id)).toBe(false);

    // 5. Concurrent PC + iPad offline ink annotation stroke-set union merge
    const pageKey = 'pdf:card-paper-sync:p1';
    const pcStroke = {
      id: 'stroke-pc-1',
      tool: 'pen' as const,
      color: '#C82829',
      width: 3,
      opacity: 1,
      anchor: { kind: 'page' as const, targetId: 'p-1', refWidth: 800 },
      points: [
        [0.1, 0.2, 0.5] as [number, number, number],
        [0.3, 0.25, 0.6] as [number, number, number],
      ],
      createdAt: '2026-12-26T10:00:00.000Z',
    };
    const ipadStroke = {
      id: 'stroke-ipad-1',
      tool: 'pencil' as const,
      color: '#1D4ED8',
      width: 2.5,
      opacity: 0.82,
      anchor: { kind: 'page' as const, targetId: 'p-1', refWidth: 800 },
      points: [
        [0.5, 0.6, 0.7] as [number, number, number],
        [0.7, 0.65, 0.8] as [number, number, number],
      ],
      createdAt: '2026-12-26T10:01:00.000Z',
    };

    // PC writes stroke-pc-1 locally
    store.saveAnnotationDoc(pageKey, [pcStroke]);

    // iPad offline pushes stroke-ipad-1 (plus a duplicate copy of stroke-pc-1 to test dedupe)
    const mergeRes = store.applySyncPush({
      clientId: 'ipad-pencil',
      annotations: [
        {
          targetKey: pageKey,
          strokes: [ipadStroke, pcStroke],
          updatedAt: '2026-12-26T10:01:05.000Z',
        },
      ],
    });
    expect(mergeRes.applied.annotations).toBe(1);
    expect(mergeRes.mergedAnnotations[pageKey].strokes.map((s) => s.id)).toEqual([
      'stroke-pc-1',
      'stroke-ipad-1',
    ]);
    expect(store.getAnnotationDoc(pageKey).strokes.map((s) => s.id)).toEqual([
      'stroke-pc-1',
      'stroke-ipad-1',
    ]);

    // Deleting annotation creates tombstone that blocks older stale annotation push
    const annDelAt = new Date(Date.now() + 180_000).toISOString();
    const annDelRes = store.applySyncPush({
      deletions: [{ kind: 'annotation', id: pageKey, deletedAt: annDelAt }],
    });
    expect(annDelRes.applied.deletions).toBe(1);
    expect(store.getAnnotationDoc(pageKey).strokes).toEqual([]);

    const staleAnnPush = store.applySyncPush({
      annotations: [
        {
          targetKey: pageKey,
          strokes: [pcStroke],
          updatedAt: new Date(Date.now() + 120_000).toISOString(),
        },
      ],
    });
    expect(staleAnnPush.applied.annotations).toBe(0);
    expect(staleAnnPush.skippedStale).toBe(1);
    expect(store.getAnnotationDoc(pageKey).strokes).toEqual([]);
  });

  it('supports multi-session chat history, legacy adoption, archiving, resume switching, rename/delete, os-home scope, and card cleanup', () => {
    // 1. Legacy vault/chats/<cardId>.json adoption
    const legacyCard = store.createCard('plug-harness', {
      id: 'card-sessions-test',
      title: '多会话测试卡',
      tag: '测试',
      bentoSpan: 'square',
      accent: 'sky',
      estimatedMinutes: 5,
      summary: 'Multi-session test card',
      renderKind: 'markdown',
      content: 'Session body',
    });

    const legacyChatPath = path.join(tmpDir, 'chats', `${legacyCard.id}.json`);
    fs.writeFileSync(
      legacyChatPath,
      JSON.stringify([
        {
          id: 'legacy-1',
          role: 'user',
          content: '第一段历史会话：KV Cache 前缀为什么不能含时间戳？',
          timestamp: '2026-12-26T08:00:00.000Z',
        },
        {
          id: 'legacy-2',
          role: 'assistant',
          content: '因为动态时间戳会让前缀字节变化导致缓存失效。',
          timestamp: '2026-12-26T08:00:05.000Z',
        },
      ]),
      'utf8',
    );

    const adoptedList = store.listChatSessions(legacyCard.id);
    expect(adoptedList.sessions.length).toBe(1);
    expect(adoptedList.activeSessionId).toBe(adoptedList.sessions[0].id);
    expect(adoptedList.sessions[0].active).toBe(true);
    expect(adoptedList.sessions[0].messageCount).toBe(2);
    expect(adoptedList.sessions[0].title).toContain('第一段历史会话');
    expect(adoptedList.sessions[0].preview).toContain('动态时间戳');
    const sess1Id = adoptedList.sessions[0].id;

    // 2. startNewChatSession archives previous non-empty session without data loss
    const started = store.startNewChatSession(legacyCard.id);
    expect(started.messages).toEqual([]);
    expect(store.getChatHistory(legacyCard.id)).toEqual([]);
    expect(started.sessions.length).toBe(2);
    expect(started.sessions.some((s) => s.id === sess1Id && !s.active && s.messageCount === 2)).toBe(
      true,
    );
    const sess2Id = started.session.id;
    expect(sess2Id).not.toBe(sess1Id);

    // Append messages into Session 2
    store.appendChatMessage(legacyCard.id, { role: 'user', content: '第二段会话：讲下 Compaction 阈值' });
    store.appendChatMessage(legacyCard.id, { role: 'assistant', content: '当上下文占比超过阈值时折叠早期轮次。' });
    expect(store.getChatHistory(legacyCard.id).length).toBe(2);

    // 3. resumeChatSession switches back to Session 1 and mirrors legacy chats/<cardId>.json
    const resumed1 = store.resumeChatSession(legacyCard.id, sess1Id)!;
    expect(resumed1).not.toBeNull();
    expect(resumed1.session.id).toBe(sess1Id);
    expect(resumed1.session.active).toBe(true);
    expect(resumed1.messages.map((m) => m.id)).toEqual(['legacy-1', 'legacy-2']);
    expect(store.getChatHistory(legacyCard.id).map((m) => m.id)).toEqual(['legacy-1', 'legacy-2']);
    expect(JSON.parse(fs.readFileSync(legacyChatPath, 'utf8')).length).toBe(2);

    // Switch back to Session 2 -> both threads preserved intact!
    const resumed2 = store.resumeChatSession(legacyCard.id, sess2Id)!;
    expect(resumed2.messages[0].content).toContain('Compaction 阈值');
    expect(store.getChatHistory(legacyCard.id).length).toBe(2);

    // 4. clearChatHistory with archive: true archives Session 2 instead of destroying it
    store.clearChatHistory(legacyCard.id, { archive: true });
    expect(store.getChatHistory(legacyCard.id)).toEqual([]);
    const afterArchiveList = store.listChatSessions(legacyCard.id);
    expect(afterArchiveList.sessions.some((s) => s.id === sess1Id && s.messageCount === 2)).toBe(true);
    expect(afterArchiveList.sessions.some((s) => s.id === sess2Id && s.messageCount === 2)).toBe(true);

    // 5. renameChatSession & deleteChatSession
    const renamed = store.renameChatSession(legacyCard.id, sess1Id, 'KV Cache 专题复盘');
    expect(renamed?.title).toBe('KV Cache 专题复盘');
    expect(store.renameChatSession(legacyCard.id, 'missing-sess', 'Nope')).toBeNull();

    const afterDelete = store.deleteChatSession(legacyCard.id, sess2Id);
    expect(afterDelete.sessions.some((s) => s.id === sess2Id)).toBe(false);
    expect(afterDelete.sessions.some((s) => s.id === sess1Id)).toBe(true);

    // 6. os-home scope works seamlessly
    store.appendChatMessage('os-home', { role: 'user', content: '整理一下今天的复习计划' });
    store.appendChatMessage('os-home', { role: 'assistant', content: '已为你规划 3 项重点复习。' });
    const homeSessions = store.listChatSessions('os-home');
    expect(homeSessions.sessions.length).toBe(1);
    expect(homeSessions.sessions[0].scopeId).toBe('os-home');
    expect(homeSessions.sessions[0].title).toContain('整理一下今天的复习计划');

    const homeNew = store.startNewChatSession('os-home');
    expect(homeNew.messages).toEqual([]);
    expect(homeNew.sessions.length).toBe(2);

    // 7. deleteCard cleans up vault/chat-sessions/<cardId>.json
    const sessionBundleFile = path.join(tmpDir, 'chat-sessions', `${legacyCard.id}.json`);
    expect(fs.existsSync(sessionBundleFile)).toBe(true);
    expect(store.deleteCard('plug-harness', legacyCard.id)).toBe(true);
    expect(fs.existsSync(sessionBundleFile)).toBe(false);
  });

  it('supports cross-card plugin chat scopes, cardId/cardTitle metadata persistence, card-grouped listPluginChatSessions, and deletePlugin cleanup', () => {
    expect(store.listPluginChatSessions('plug-does-not-exist')).toBeNull();
    expect(store.listPluginChatSessions('../bad-id')).toBeNull();

    const plugin = store.createPlugin({
      id: 'plug-cross-chat',
      name: '跨卡串联测试库',
      shortName: '跨卡测试',
      tagline: 'Cross-card chat grouping test',
      icon: 'harness',
      accent: 'sky',
      tutorPersona: '导师',
      systemPrompt: 'Prompt',
    });

    const cardA = store.createCard(plugin.id, {
      id: 'card-cross-a',
      title: '卡片 A：前缀缓存',
      tag: '缓存',
      bentoSpan: 'square',
      accent: 'sky',
      estimatedMinutes: 5,
      summary: 'Card A',
      renderKind: 'markdown',
      content: 'Card A body',
    });

    const cardB = store.createCard(plugin.id, {
      id: 'card-cross-b',
      title: '卡片 B：压缩策略',
      tag: '压缩',
      bentoSpan: 'square',
      accent: 'mint',
      estimatedMinutes: 5,
      summary: 'Card B',
      renderKind: 'markdown',
      content: 'Card B body',
    });

    // Empty card C with no chats should be excluded from grouped results
    store.createCard(plugin.id, {
      id: 'card-cross-c-empty',
      title: '卡片 C：空会话卡',
      tag: '空',
      bentoSpan: 'square',
      accent: 'cream',
      estimatedMinutes: 3,
      summary: 'Card C',
      renderKind: 'markdown',
      content: 'Card C body',
    });

    // Initially no groups since no chats exist yet
    const emptyGrouped = store.listPluginChatSessions(plugin.id)!;
    expect(emptyGrouped).not.toBeNull();
    expect(emptyGrouped.pluginId).toBe(plugin.id);
    expect(emptyGrouped.pluginScopeId).toBe(`plugin-${plugin.id}`);
    expect(emptyGrouped.groups).toEqual([]);

    // 1. Cross-card plugin-level thread persists optional cardId & cardTitle across append, reload, replace & resume
    const pluginScopeId = `plugin-${plugin.id}`;
    const u1 = store.appendChatMessage(pluginScopeId, {
      role: 'user',
      content: '先看卡片 A 的核心原则',
      cardId: cardA.id,
      cardTitle: cardA.title,
    });
    const a1 = store.appendChatMessage(pluginScopeId, {
      role: 'assistant',
      content: '卡片 A 的核心是保持前缀稳定。',
      cardId: cardA.id,
      cardTitle: cardA.title,
      modelUsed: 'deepseek-chat',
    });
    expect(u1.cardId).toBe(cardA.id);
    expect(u1.cardTitle).toBe(cardA.title);
    expect(a1.cardId).toBe(cardA.id);
    expect(a1.cardTitle).toBe(cardA.title);

    store.appendChatMessage(pluginScopeId, {
      role: 'user',
      content: '切到卡片 B，这两张卡怎么配合？',
      cardId: cardB.id,
      cardTitle: cardB.title,
    });

    const pluginHistory = store.getChatHistory(pluginScopeId);
    expect(pluginHistory.length).toBe(3);
    expect(pluginHistory[0].cardId).toBe(cardA.id);
    expect(pluginHistory[0].cardTitle).toBe(cardA.title);
    expect(pluginHistory[2].cardId).toBe(cardB.id);
    expect(pluginHistory[2].cardTitle).toBe(cardB.title);

    // replaceChatHistory preserves cardId & cardTitle
    const replaced = store.replaceChatHistory(pluginScopeId, pluginHistory);
    expect(replaced[0].cardId).toBe(cardA.id);
    expect(replaced[2].cardTitle).toBe(cardB.title);

    // 2. Seed Card A (older timestamp) and Card B (newer timestamp) sessions via legacy chat files
    // so deterministic ordering by newest updatedAt descending is tested cleanly
    fs.writeFileSync(
      path.join(tmpDir, 'chats', `${cardA.id}.json`),
      JSON.stringify([
        {
          id: 'msg-a-old',
          role: 'user',
          content: '卡片 A 的旧问题',
          timestamp: '2026-12-20T10:00:00.000Z',
        },
      ]),
      'utf8',
    );
    fs.writeFileSync(
      path.join(tmpDir, 'chats', `${cardB.id}.json`),
      JSON.stringify([
        {
          id: 'msg-b-new',
          role: 'user',
          content: '卡片 B 的最新问题',
          timestamp: '2026-12-27T11:30:00.000Z',
        },
      ]),
      'utf8',
    );
    // Also backdate pluginScopeId's session file to prove the plugin group STILL comes first
    const pluginSessionsPath = path.join(tmpDir, 'chat-sessions', `${pluginScopeId}.json`);
    const rawPluginBundle = JSON.parse(fs.readFileSync(pluginSessionsPath, 'utf8'));
    rawPluginBundle.sessions[0].updatedAt = '2026-12-19T08:00:00.000Z';
    fs.writeFileSync(pluginSessionsPath, JSON.stringify(rawPluginBundle), 'utf8');

    const grouped = store.listPluginChatSessions(plugin.id)!;
    expect(grouped.pluginId).toBe(plugin.id);
    expect(grouped.pluginScopeId).toBe(pluginScopeId);
    expect(grouped.groups.length).toBe(3);

    // Plugin group MUST be first even when older than card sessions
    expect(grouped.groups[0].scopeKind).toBe('plugin');
    expect(grouped.groups[0].scopeId).toBe(pluginScopeId);
    expect(grouped.groups[0].cardId).toBeUndefined();
    expect(grouped.groups[0].label).toBe(plugin.name);
    expect(grouped.groups[0].sessions.length).toBe(1);

    // Card groups sorted by newest updatedAt descending (Card B before Card A; empty Card C excluded)
    expect(grouped.groups[1].scopeKind).toBe('card');
    expect(grouped.groups[1].scopeId).toBe(cardB.id);
    expect(grouped.groups[1].cardId).toBe(cardB.id);
    expect(grouped.groups[1].label).toBe(cardB.title);

    expect(grouped.groups[2].scopeKind).toBe('card');
    expect(grouped.groups[2].scopeId).toBe(cardA.id);
    expect(grouped.groups[2].cardId).toBe(cardA.id);
    expect(grouped.groups[2].label).toBe(cardA.title);

    // 3. applySyncPush preserves cardId & cardTitle on incoming chat messages
    const pushRes = store.applySyncPush({
      clientId: 'tablet-1',
      chatsByCard: {
        [pluginScopeId]: [
          {
            id: 'msg-sync-cross-1',
            role: 'user',
            content: '平板端继续追问卡片 B',
            timestamp: '2026-12-27T12:00:00.000Z',
            cardId: cardB.id,
            cardTitle: cardB.title,
          },
        ],
      },
    });
    expect(pushRes.applied.chats).toBe(1);
    const syncedHistory = store.getChatHistory(pluginScopeId);
    const syncedMsg = syncedHistory.find((m) => m.id === 'msg-sync-cross-1');
    expect(syncedMsg?.cardId).toBe(cardB.id);
    expect(syncedMsg?.cardTitle).toBe(cardB.title);

    // 4. deletePlugin removes plugin dir + plugin-${id} & card chat-sessions/chats files cleanly
    const pluginChatFile = path.join(tmpDir, 'chats', `${pluginScopeId}.json`);
    const cardASessionsFile = path.join(tmpDir, 'chat-sessions', `${cardA.id}.json`);
    const cardAChatFile = path.join(tmpDir, 'chats', `${cardA.id}.json`);
    expect(fs.existsSync(pluginSessionsPath)).toBe(true);
    expect(fs.existsSync(pluginChatFile)).toBe(true);
    expect(fs.existsSync(cardASessionsFile)).toBe(true);
    expect(fs.existsSync(cardAChatFile)).toBe(true);

    expect(store.deletePlugin(plugin.id)).toBe(true);
    expect(store.deletePlugin(plugin.id)).toBe(false);
    expect(store.getPlugin(plugin.id)).toBeNull();
    expect(store.listPluginChatSessions(plugin.id)).toBeNull();
    expect(fs.existsSync(pluginSessionsPath)).toBe(false);
    expect(fs.existsSync(pluginChatFile)).toBe(false);
    expect(fs.existsSync(cardASessionsFile)).toBe(false);
    expect(fs.existsSync(cardAChatFile)).toBe(false);
  });

  it('supports updatePlugin, addCardHighlight (dedup + revision), replaceCustomTool, learner memory (16KB cap), and ChatMessage.choicePrompt persistence', () => {
    // 1. updatePlugin updates manifest fields atomically & bumps sync rev
    const revBefore = store.getSyncSnapshot().serverRev;
    expect(store.updatePlugin('plug-missing', { name: 'Nope' })).toBeNull();
    expect(store.updatePlugin('../bad-id', { name: 'Nope' })).toBeNull();

    const beforePlug = store.getPlugin('plug-harness')!;
    const updatedPlug = store.updatePlugin('plug-harness', {
      name: '现代 Harness 工程进阶',
      shortName: 'Harness+',
      tagline: '高自由度自进化学习架构',
      icon: 'spark',
      accent: 'mint',
      tutorPersona: '资深 Agent 架构导师',
      systemPrompt: '先给直觉再给代码，重点强调边界与权衡。',
    });
    expect(updatedPlug).not.toBeNull();
    expect(updatedPlug!.id).toBe('plug-harness');
    expect(updatedPlug!.createdAt).toBe(beforePlug.createdAt);
    expect(updatedPlug!.cards.length).toBe(beforePlug.cards.length);
    expect(updatedPlug!.name).toBe('现代 Harness 工程进阶');
    expect(updatedPlug!.shortName).toBe('Harness+');
    expect(updatedPlug!.tagline).toBe('高自由度自进化学习架构');
    expect(updatedPlug!.icon).toBe('spark');
    expect(updatedPlug!.accent).toBe('mint');
    expect(updatedPlug!.tutorPersona).toBe('资深 Agent 架构导师');
    expect(updatedPlug!.systemPrompt).toBe('先给直觉再给代码，重点强调边界与权衡。');
    expect(store.getSyncSnapshot().serverRev).toBeGreaterThan(revBefore);

    // Reload from disk confirms persistence
    const reloadedPlug = store.getPlugin('plug-harness')!;
    expect(reloadedPlug.name).toBe('现代 Harness 工程进阶');
    expect(reloadedPlug.systemPrompt).toBe('先给直觉再给代码，重点强调边界与权衡。');

    // 2. addCardHighlight: add, case-insensitive trim dedup in place, and CardRevision snapshot
    const hlCard = store.createCard('plug-harness', {
      id: 'card-hl-test',
      title: '高亮测试卡',
      tag: '高亮',
      bentoSpan: 'square',
      accent: 'cream',
      estimatedMinutes: 5,
      summary: 'Highlight test',
      renderKind: 'markdown',
      content: 'Prefix Cache keeps KV Cache hits stable across turns.',
    });

    expect(store.addCardHighlight('plug-harness', 'card-missing', { text: 'KV Cache' })).toBeNull();
    expect(store.addCardHighlight('plug-harness', hlCard.id, { text: '   ' })).toBeNull();
    expect(store.listCardRevisions('plug-harness', hlCard.id).length).toBe(0);

    const addedHl = store.addCardHighlight('plug-harness', hlCard.id, {
      text: '  KV Cache  ',
      color: 'mint',
      style: 'underline',
      note: '首次标注',
    });
    expect(addedHl).not.toBeNull();
    expect(addedHl!.deduplicated).toBe(false);
    expect(addedHl!.highlight.text).toBe('KV Cache');
    expect(addedHl!.highlight.color).toBe('mint');
    expect(addedHl!.highlight.style).toBe('underline');
    expect(addedHl!.highlight.note).toBe('首次标注');
    expect(addedHl!.card.highlights?.length).toBe(1);
    expect(store.listCardRevisions('plug-harness', hlCard.id).length).toBe(1);

    // Deduplicate case-insensitively with whitespace -> updates in place instead of appending
    const dedupHl = store.addCardHighlight('plug-harness', hlCard.id, {
      text: '  kv cache ',
      color: 'coral',
      style: 'wavy',
      note: '升级为重点',
    });
    expect(dedupHl).not.toBeNull();
    expect(dedupHl!.deduplicated).toBe(true);
    expect(dedupHl!.highlight.id).toBe(addedHl!.highlight.id);
    expect(dedupHl!.highlight.color).toBe('coral');
    expect(dedupHl!.highlight.style).toBe('wavy');
    expect(dedupHl!.highlight.note).toBe('升级为重点');
    expect(dedupHl!.card.highlights?.length).toBe(1);
    expect(store.listCardRevisions('plug-harness', hlCard.id).length).toBe(2);
    expect(store.getCard('plug-harness', hlCard.id)?.highlights?.length).toBe(1);

    // 3. replaceCustomTool: atomic .py overwrite + metadata update preserving id/name/enabled/createdAt
    const savedTool = store.saveCustomTool({
      id: 'tool-self-evolve',
      name: 'parse_outline',
      description: 'v1 outline parser',
      parametersSchema: { type: 'object', properties: { path: { type: 'string' } } },
      scriptCode: 'print("v1")\n',
      allowedPaths: ['d:/code/sample-v1'],
      enabled: false,
      approvedAt: '2026-12-20T00:00:00.000Z',
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
    });

    expect(store.replaceCustomTool('tool-nonexistent', { scriptCode: 'print(1)\n' })).toBeNull();

    const replacedById = store.replaceCustomTool(savedTool.id, {
      description: 'v2 outline parser with section depth',
      parametersSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, depth: { type: 'number' } },
      },
      scriptCode: 'print("v2")\n',
      allowedPaths: ['d:/code/sample-v2'],
    });
    expect(replacedById).not.toBeNull();
    expect(replacedById!.id).toBe(savedTool.id);
    expect(replacedById!.name).toBe('parse_outline');
    expect(replacedById!.enabled).toBe(false);
    expect(replacedById!.createdAt).toBe(savedTool.createdAt);
    expect(replacedById!.description).toBe('v2 outline parser with section depth');
    expect(replacedById!.scriptCode).toBe('print("v2")\n');
    expect(replacedById!.allowedPaths).toEqual(['d:/code/sample-v2']);
    expect(replacedById!.approvedAt).not.toBe(savedTool.approvedAt);
    expect(fs.readFileSync(store.getCustomToolScriptPath(savedTool.id), 'utf8')).toBe(
      'print("v2")\n',
    );

    // Name fallback also works cleanly
    const replacedByName = store.replaceCustomTool('parse_outline', {
      scriptCode: 'print("v3")\n',
    });
    expect(replacedByName).not.toBeNull();
    expect(replacedByName!.id).toBe(savedTool.id);
    expect(replacedByName!.description).toBe('v2 outline parser with section depth');
    expect(fs.readFileSync(store.getCustomToolScriptPath(savedTool.id), 'utf8')).toBe(
      'print("v3")\n',
    );

    // 4. Learner memory (vault/memory.md): empty -> persist -> 16,384 char hard cap
    const emptyMem = store.getLearnerMemory();
    expect(emptyMem).toEqual({ content: '', updatedAt: null });

    const savedMem = store.saveLearnerMemory('# 学习档案\n- 偏好先看直觉类比再看公式\n');
    expect(savedMem.content).toBe('# 学习档案\n- 偏好先看直觉类比再看公式\n');
    expect(savedMem.updatedAt).not.toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'memory.md'))).toBe(true);
    expect(store.getLearnerMemory().content).toBe('# 学习档案\n- 偏好先看直觉类比再看公式\n');

    // Enforce 16,384-char cap cleanly (including surrogate pair boundary)
    const oversized = `${'A'.repeat(16_383)}🚀EXTRA`;
    const cappedMem = store.saveLearnerMemory(oversized);
    expect(cappedMem.content.length).toBeLessThanOrEqual(16_384);
    // Should drop the lone high surrogate at index 16_383 cleanly
    expect(cappedMem.content).toBe('A'.repeat(16_383));
    expect(store.getLearnerMemory().content).toBe('A'.repeat(16_383));

    const exactCap = store.saveLearnerMemory('B'.repeat(20_000));
    expect(exactCap.content.length).toBe(16_384);
    expect(store.getLearnerMemory().content.length).toBe(16_384);

    // 5. ChatMessage.choicePrompt round-trip persistence across sessions, replace, and sync push
    const choicePrompt = {
      question: '接下来想怎么学这张卡？',
      options: [
        { label: '直觉拆解', description: '用生活类比讲清本质', value: 'explain_intuition' },
        { label: '出 3 道变式题', value: 'quiz_3' },
      ],
    };

    const appendedWithChoices = store.appendChatMessage(hlCard.id, {
      role: 'assistant',
      content: '我们可以从两个方向切入：',
      choicePrompt,
    });
    expect(appendedWithChoices.choicePrompt).toEqual(choicePrompt);
    expect(store.getChatHistory(hlCard.id)[0].choicePrompt).toEqual(choicePrompt);

    // Archive into new session, then resume original session -> choicePrompt preserved intact!
    const sess1Id = store.listChatSessions(hlCard.id).activeSessionId!;
    store.startNewChatSession(hlCard.id);
    expect(store.getChatHistory(hlCard.id)).toEqual([]);
    const resumed = store.resumeChatSession(hlCard.id, sess1Id)!;
    expect(resumed.messages[0].choicePrompt).toEqual(choicePrompt);

    // replaceChatHistory preserves choicePrompt
    const replacedHist = store.replaceChatHistory(hlCard.id, resumed.messages);
    expect(replacedHist[0].choicePrompt).toEqual(choicePrompt);

    // applySyncPush preserves choicePrompt
    const syncPush = store.applySyncPush({
      clientId: 'tablet-choices',
      chatsByCard: {
        [hlCard.id]: [
          {
            id: 'msg-sync-choice-1',
            role: 'assistant',
            content: '远程同步的选择题提示',
            timestamp: new Date(Date.now() + 5_000).toISOString(),
            choicePrompt,
          },
        ],
      },
    });
    expect(syncPush.applied.chats).toBe(1);
    const syncedChoiceMsg = store
      .getChatHistory(hlCard.id)
      .find((m) => m.id === 'msg-sync-choice-1');
    expect(syncedChoiceMsg?.choicePrompt).toEqual(choicePrompt);
  });
});
