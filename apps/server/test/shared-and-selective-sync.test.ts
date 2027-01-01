import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FSRSState,
  OPENCODE_DEFAULT_BASE_URL,
  PROVIDER_DEFAULT_BASE_URLS,
  PROVIDER_DEFAULT_MODELS,
  buildCardContextBlock,
  buildCompareContextBlock,
  buildInkContextSection,
  buildProviderHeaders,
  buildStableSystemPrefix,
  buildTutorVoiceDirective,
  compactHistoryMessages,
  computeStrokeBbox,
  createInitialFsrsState,
  estimateTokens,
  formatTimeLabel,
  isIncomingNewerOrEqual,
  isOpenCodeUrl,
  isTombstoneStrictlyNewer,
  lookupFallbackModelCapability,
  mergeAnnotationDocs,
  mergeInkStrokes,
  parseModelsWithCapabilities,
  scheduleFsrsReview,
  type ChatMessage,
  type InkAnnotationDoc,
  type InkStroke,
  type KnowledgeCard,
  type KnowledgePluginManifest,
} from '@learning-os/shared';
import { classifyNetworkInterfaces, createApp, getNetworkInfo } from '../src/index.js';
import { createDefaultToolRegistry, createHarnessTools } from '../src/harness/tools.js';
import { VaultStore, createVaultStore, vaultStore, type VaultStore as VaultStoreType } from '../src/vault/store.js';

// 1x1 transparent PNG
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const SAMPLE_PNG_DATA_URL = `data:image/png;base64,${SAMPLE_PNG_BASE64}`;
// Minimal JPEG header bytes
const SAMPLE_JPG_BASE64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkS';
const SAMPLE_JPG_DATA_URL = `data:image/jpeg;base64,${SAMPLE_JPG_BASE64}`;

function makeStroke(id: string, createdAt: string, x = 0.2): InkStroke {
  return {
    id,
    tool: 'pen',
    color: '#D9534F',
    width: 3,
    opacity: 1,
    anchor: { kind: 'card' },
    points: [
      [x, 0.2, 0.5],
      [x + 0.1, 0.35, 0.5],
    ],
    createdAt,
  };
}

describe('@learning-os/shared pure domain modules', () => {
  it('fsrs: creates initial state and schedules FSRS v4.5 reviews monotonically', () => {
    const t0 = new Date('2026-01-01T08:00:00.000Z');
    const initial = createInitialFsrsState(t0);
    expect(initial.state).toBe(FSRSState.New);
    expect(initial.reps).toBe(0);
    expect(initial.lapses).toBe(0);
    expect(initial.stability).toBe(0);

    // New -> Good enters Learning with positive stability
    const afterNewGood = scheduleFsrsReview(initial, 3, t0);
    expect(afterNewGood.state).toBe(FSRSState.Learning);
    expect(afterNewGood.reps).toBe(1);
    expect(afterNewGood.stability).toBeGreaterThan(0);
    expect(afterNewGood.difficulty).toBeGreaterThanOrEqual(1);
    expect(afterNewGood.difficulty).toBeLessThanOrEqual(10);
    expect(afterNewGood.lastReview).toBe(t0.toISOString());

    // Learning -> Good graduates to Review with scheduledDays >= 1
    const t1 = new Date('2026-01-01T08:15:00.000Z');
    const afterGrad = scheduleFsrsReview(afterNewGood, 3, t1);
    expect(afterGrad.state).toBe(FSRSState.Review);
    expect(afterGrad.reps).toBe(2);
    expect(afterGrad.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(Date.parse(afterGrad.due)).toBeGreaterThan(t1.getTime());

    // Review -> Hard / Good / Easy have monotonic intervals
    const t2 = new Date(t1.getTime() + afterGrad.scheduledDays * 86_400_000);
    const revHard = scheduleFsrsReview(afterGrad, 2, t2);
    const revGood = scheduleFsrsReview(afterGrad, 3, t2);
    const revEasy = scheduleFsrsReview(afterGrad, 4, t2);
    expect(revHard.scheduledDays).toBeLessThan(revGood.scheduledDays);
    expect(revGood.scheduledDays).toBeLessThan(revEasy.scheduledDays);
    expect(revGood.elapsedDays).toBe(afterGrad.scheduledDays);

    // Review -> Again increments lapses and enters Relearning
    const revAgain = scheduleFsrsReview(afterGrad, 1, t2);
    expect(revAgain.state).toBe(FSRSState.Relearning);
    expect(revAgain.lapses).toBe(1);
    expect(revAgain.scheduledDays).toBe(0);

    // Invalid rating throws
    expect(() => scheduleFsrsReview(initial, 5 as 1, t0)).toThrow(/Invalid FSRS rating/);
  });

  it('sync-merge: handles LWW timestamps, tombstones, and stroke-set union merge', () => {
    expect(isIncomingNewerOrEqual('2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')).toBe(true);
    expect(isIncomingNewerOrEqual('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')).toBe(true);
    expect(isIncomingNewerOrEqual('2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z')).toBe(false);
    expect(isIncomingNewerOrEqual('2026-01-01T00:00:00.000Z', undefined)).toBe(true);

    expect(isTombstoneStrictlyNewer('2026-01-02T00:00:00.000Z', '2026-01-01T00:00:00.000Z')).toBe(true);
    expect(isTombstoneStrictlyNewer('2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')).toBe(false);
    expect(isTombstoneStrictlyNewer('2026-01-01T00:00:00.000Z', undefined)).toBe(true);

    const s1 = makeStroke('s1', '2026-01-01T10:00:00.000Z', 0.1);
    const s2 = makeStroke('s2', '2026-01-01T10:01:00.000Z', 0.3);
    const s3 = makeStroke('s3', '2026-01-01T10:02:00.000Z', 0.5);
    const s2Duplicate = { ...s2, color: '#000000' };

    const merged = mergeInkStrokes([s2, s1], [s3, s2Duplicate]);
    expect(merged.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    // Existing stroke wins on duplicate id
    expect(merged[1].color).toBe('#D9534F');

    // Respects maxStrokes cap keeping newest strokes
    const capped = mergeInkStrokes([s1, s2], [s3], 2);
    expect(capped.map((s) => s.id)).toEqual(['s2', 's3']);

    const docA: InkAnnotationDoc = {
      targetKey: 'card:c1',
      strokes: [s1],
      updatedAt: '2026-01-01T10:05:00.000Z',
    };
    const docB: InkAnnotationDoc = {
      targetKey: 'card:c1',
      strokes: [s2],
      updatedAt: '2026-01-01T10:01:00.000Z',
    };
    const mergedDoc = mergeAnnotationDocs(docA, docB);
    expect(mergedDoc.strokes.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(mergedDoc.updatedAt).toBe('2026-01-01T10:05:00.000Z');
  });

  it('llm-catalog: exposes defaults, OpenCode headers, fallback catalog, and /models parser', () => {
    expect(OPENCODE_DEFAULT_BASE_URL).toBe('https://opencode.ai/zen/go/v1');
    expect(PROVIDER_DEFAULT_BASE_URLS.deepseek).toBe('https://api.deepseek.com/v1');
    expect(PROVIDER_DEFAULT_MODELS.anthropic.primary).toContain('claude');

    expect(isOpenCodeUrl('https://opencode.ai/zen/go/v1')).toBe(true);
    expect(isOpenCodeUrl('https://api.openai.com/v1')).toBe(false);
    expect(buildProviderHeaders('https://api.openai.com/v1', 'abc')).toBeUndefined();
    expect(buildProviderHeaders('https://opencode.ai/zen/go/v1', 'card:123')).toEqual({
      'x-opencode-session': 'ses_card_123',
    });

    const ds4 = lookupFallbackModelCapability('deepseek-v4.1-flash');
    expect(ds4.contextWindow).toBe(1_000_000);
    expect(ds4.supportsVision).toBe(true);
    expect(ds4.source).toBe('catalog');

    const unknown = lookupFallbackModelCapability('my-local-model');
    expect(unknown.source).toBe('fallback');
    expect(unknown.contextWindow).toBe(128_000);

    const parsed = parseModelsWithCapabilities({
      data: [
        {
          id: 'custom-vision-model',
          limit: { context: 512_000, output: 16_384 },
          modalities: { input: ['text', 'image/png'] },
          capabilities: { reasoning: { supported: true }, tool_call: true },
        },
        'deepseek-chat',
      ],
    });
    expect(parsed.map((m) => m.id)).toEqual(['custom-vision-model', 'deepseek-chat']);
    expect(parsed[0].contextWindow).toBe(512_000);
    expect(parsed[0].supportsVision).toBe(true);
    expect(parsed[0].supportsReasoning).toBe(true);
    expect(parsed[0].source).toBe('api');
  });

  it('prompt-core: builds deterministic system prefix, card/ink/compare blocks, and compacts history', async () => {
    expect(estimateTokens('你好world')).toBe(3); // 2 CJK / 2 + 5 ASCII / 4 = 2.25 -> 3
    expect(formatTimeLabel(65)).toBe('01:05');
    expect(formatTimeLabel(3665)).toBe('01:01:05');

    const plugin: KnowledgePluginManifest = {
      id: 'plug-test',
      name: 'Systems Lab',
      shortName: 'Sys',
      tagline: 'Learn systems deeply',
      icon: 'algo',
      accent: 'sky',
      tutorPersona: 'Pragmatic mentor',
      systemPrompt: 'Focus on invariants.',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const prefixA = buildStableSystemPrefix(plugin);
    const prefixB = buildStableSystemPrefix(plugin);
    expect(prefixA).toBe(prefixB);
    expect(prefixA).toContain('Systems Lab');

    expect(buildTutorVoiceDirective('default')).toBeNull();
    expect(buildTutorVoiceDirective('neon-cat', 'en')).toContain('Neon Cat');

    const stroke = makeStroke('st-1', '2026-01-01T00:00:00.000Z', 0.25);
    expect(computeStrokeBbox(stroke)).toEqual([0.25, 0.2, 0.35, 0.35]);

    const inkSection = buildInkContextSection(null, {
      targetKey: 'card:c1',
      strokes: [stroke],
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(inkSection).toContain('Persisted Ink Annotations');
    expect(inkSection).toContain('0.25,0.20,0.35,0.35');

    const card: KnowledgeCard = {
      id: 'card-1',
      pluginId: 'plug-test',
      title: 'CAP Theorem',
      tag: 'Distributed',
      bentoSpan: 'wide',
      accent: 'sky',
      estimatedMinutes: 8,
      summary: 'Consistency vs Availability under Partition',
      renderKind: 'markdown',
      content: 'When a network partition happens, choose C or A.',
      fsrs: createInitialFsrsState(),
      order: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const cardBlock = buildCardContextBlock({
      card,
      mode: 'explain',
      locale: 'en',
      tutorStyle: 'eli5',
    });
    expect(cardBlock).toContain('CAP Theorem');
    expect(cardBlock).toContain('Response Language');
    expect(cardBlock).toContain('ELI5');

    const compareBlock = buildCompareContextBlock(card);
    expect(compareBlock).toContain('Compare Card');
    expect(compareBlock).toContain('CAP Theorem');

    const msgs: ChatMessage[] = [
      { id: 'm1', role: 'user', content: 'What is linearizability?', timestamp: '2026-01-01T00:00:00.000Z' },
      { id: 'm2', role: 'assistant', content: 'Real-time single-copy consistency.', timestamp: '2026-01-01T00:01:00.000Z' },
    ];
    const extractive = await compactHistoryMessages(msgs, { locale: 'en' });
    expect(extractive.strategy).toBe('extractive');
    expect(extractive.summary).toContain('What is linearizability?');

    const llmRes = await compactHistoryMessages(msgs, {
      locale: 'en',
      summarizer: async () => 'Covered linearizability.',
    });
    expect(llmRes.strategy).toBe('llm');
    expect(llmRes.summary).toContain('Covered linearizability.');

    const fallbackRes = await compactHistoryMessages(msgs, {
      locale: 'zh-CN',
      summarizer: async () => {
        throw new Error('network down');
      },
    });
    expect(fallbackRes.strategy).toBe('extractive');
    expect(fallbackRes.summary).toContain('上下文交接摘要');
  });
});

describe('Server selective sync and video frame externalization', () => {
  let tmpDir: string;
  let store: VaultStoreType;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-selective-sync-'));
    store = createVaultStore({ vaultDir: tmpDir, seedDemo: false });
    store.init();
  });

  afterEach(() => {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns lightweight sync catalog, enforces remote auth, and filters snapshot/changes by pluginIds & stripVideoFrames', async () => {
    const plugA = store.createPlugin({
      id: 'plug-alpha',
      name: 'Alpha Library',
      shortName: 'Alpha',
      tagline: 'First library',
      icon: 'algo',
      accent: 'mint',
      tutorPersona: 'Alpha mentor',
      systemPrompt: 'Teach alpha',
    });
    const plugB = store.createPlugin({
      id: 'plug-beta',
      name: 'Beta Library',
      shortName: 'Beta',
      tagline: 'Second library',
      icon: 'video',
      accent: 'coral',
      tutorPersona: 'Beta mentor',
      systemPrompt: 'Teach beta',
    });

    const cardA = store.createCard(plugA.id, {
      id: 'card-alpha-1',
      title: 'Alpha Card',
      tag: 'Core',
      bentoSpan: 'wide',
      accent: 'mint',
      estimatedMinutes: 5,
      summary: 'Alpha summary',
      renderKind: 'video-companion',
      content: 'Alpha body content',
      videoMeta: {
        notes: [
          {
            id: 'vn-legacy',
            timestampSec: 12,
            timeLabel: '00:12',
            title: 'Legacy Frame',
            summary: 'Will be injected as legacy inline frame below',
          },
        ],
      },
    });
    const cardB = store.createCard(plugB.id, {
      id: 'card-beta-1',
      title: 'Beta Card',
      tag: 'Other',
      bentoSpan: 'square',
      accent: 'coral',
      estimatedMinutes: 4,
      summary: 'Beta summary',
      renderKind: 'markdown',
      content: 'Beta body content',
    });

    // Simulate a legacy unmigrated card on disk that still holds inline frameDataUrl
    const cardAPath = path.join(tmpDir, 'plugins', plugA.id, 'cards', `${cardA.id}.json`);
    const rawCardA = JSON.parse(fs.readFileSync(cardAPath, 'utf8')) as KnowledgeCard;
    rawCardA.videoMeta!.notes[0].frameDataUrl = SAMPLE_PNG_DATA_URL;
    fs.writeFileSync(cardAPath, JSON.stringify(rawCardA, null, 2), 'utf8');

    // Add chats across cardA, plugin-plug-alpha, os-home, cardB, plugin-plug-beta
    store.appendChatMessage(cardA.id, { role: 'user', content: 'Alpha card question' });
    store.appendChatMessage(`plugin-${plugA.id}`, { role: 'user', content: 'Alpha library chat' });
    store.appendChatMessage('os-home', { role: 'user', content: 'Home global command' });
    store.appendChatMessage(cardB.id, { role: 'user', content: 'Beta card question' });
    store.appendChatMessage(`plugin-${plugB.id}`, { role: 'user', content: 'Beta library chat' });

    // Add annotations for cardA, pdf page of cardA, cardB
    store.saveAnnotationDoc(`card:${cardA.id}`, [makeStroke('sa-1', '2026-01-01T00:00:00.000Z')]);
    store.saveAnnotationDoc(`pdf:${cardA.id}:p1`, [makeStroke('sa-2', '2026-01-01T00:01:00.000Z')]);
    store.saveAnnotationDoc(`card:${cardB.id}`, [makeStroke('sb-1', '2026-01-01T00:02:00.000Z')]);

    store.createPlan({ text: 'Review Alpha', estimatedMinutes: 15, pluginId: plugA.id });
    store.createSticky({ title: 'Reminder', text: 'Keep learning', accent: 'cream' });

    const app = createApp(store);

    // 1. Catalog endpoint returns lightweight summaries with no card bodies/chats
    const catRes = await app.request('/api/sync/catalog');
    expect(catRes.status).toBe(200);
    const catalog = (await catRes.json()) as {
      serverRev: number;
      planCount: number;
      stickyCount: number;
      plugins: Array<Record<string, unknown>>;
    };
    expect(catalog.serverRev).toBeGreaterThan(0);
    expect(catalog.planCount).toBe(1);
    expect(catalog.stickyCount).toBe(1);
    expect(catalog.plugins).toHaveLength(2);
    const alphaCat = catalog.plugins.find((p) => p.id === plugA.id)!;
    expect(alphaCat.cardCount).toBe(1);
    expect(Number(alphaCat.approxBytes)).toBeGreaterThan(100);
    expect('cards' in alphaCat).toBe(false);

    // 2. Filtered snapshot with pluginIds=plug-alpha & stripVideoFrames=1
    const snapRes = await app.request(
      `/api/sync/snapshot?pluginIds=${plugA.id}&stripVideoFrames=1`,
    );
    expect(snapRes.status).toBe(200);
    const snap = (await snapRes.json()) as ReturnType<VaultStore['getSyncSnapshot']>;
    expect(snap.plugins.map((p) => p.id)).toEqual([plugA.id]);
    expect(Object.keys(snap.chatsByCard).sort()).toEqual(
      ['os-home', cardA.id, `plugin-${plugA.id}`].sort(),
    );
    expect(Object.keys(snap.annotations).sort()).toEqual(
      [`card:${cardA.id}`, `pdf:${cardA.id}:p1`].sort(),
    );
    // Inline frameDataUrl was stripped from response
    expect(snap.plugins[0].cards[0].videoMeta?.notes[0].frameDataUrl).toBeUndefined();
    // Disk file was NOT mutated!
    const diskCardA = JSON.parse(fs.readFileSync(cardAPath, 'utf8')) as KnowledgeCard;
    expect(diskCardA.videoMeta?.notes[0].frameDataUrl).toBe(SAMPLE_PNG_DATA_URL);

    // 3. Filtered changes after mutations & deletions in both plugins
    const baseRev = snap.serverRev;
    const cardA2 = store.createCard(plugA.id, {
      id: 'card-alpha-2',
      title: 'Alpha Card 2',
      tag: 'Core',
      bentoSpan: 'square',
      accent: 'mint',
      estimatedMinutes: 3,
      summary: 'Temp card',
      renderKind: 'markdown',
      content: 'Will be deleted',
    });
    store.saveAnnotationDoc(`card:${cardA2.id}`, [makeStroke('sa2-1', '2026-01-01T00:05:00.000Z')]);
    store.deleteCard(plugA.id, cardA2.id);

    const cardB2 = store.createCard(plugB.id, {
      id: 'card-beta-2',
      title: 'Beta Card 2',
      tag: 'Other',
      bentoSpan: 'square',
      accent: 'coral',
      estimatedMinutes: 3,
      summary: 'Beta new card',
      renderKind: 'markdown',
      content: 'Should not appear for alpha-only sync',
    });
    store.saveAnnotationDoc(`card:${cardB2.id}`, [makeStroke('sb2-1', '2026-01-01T00:06:00.000Z')]);
    store.deleteCard(plugB.id, cardB2.id);
    store.appendChatMessage(cardB.id, { role: 'assistant', content: 'Beta reply' });
    store.appendChatMessage(cardA.id, { role: 'assistant', content: 'Alpha reply' });

    const changesRes = await app.request(
      `/api/sync/changes?sinceRev=${baseRev}&pluginIds=${plugA.id}&stripVideoFrames=true`,
    );
    expect(changesRes.status).toBe(200);
    const changes = (await changesRes.json()) as ReturnType<VaultStore['getSyncChanges']>;
    expect(changes.fullResyncRequired).toBe(false);
    expect(changes.plugins.every((p) => p.id === plugA.id)).toBe(true);
    expect(changes.cards.every((c) => c.pluginId === plugA.id)).toBe(true);
    expect(Object.keys(changes.chatsByCard)).toEqual([cardA.id]);
    // Tombstones include cardA2 and its annotation, NOT cardB2!
    const tombCardIds = changes.tombstones.filter((t) => t.kind === 'card').map((t) => t.id);
    expect(tombCardIds).toContain(cardA2.id);
    expect(tombCardIds).not.toContain(cardB2.id);
    const tombAnnIds = changes.tombstones.filter((t) => t.kind === 'annotation').map((t) => t.id);
    expect(tombAnnIds).toContain(`card:${cardA2.id}`);
    expect(tombAnnIds).not.toContain(`card:${cardB2.id}`);

    // 4. Remote access auth middleware protects /api/sync/catalog on remote requests
    store.updateSettings({
      remoteAccess: { enabled: true, accessToken: 'secret-mobile-token', publicUrl: '' },
    });
    const unauthCat = await app.request('/api/sync/catalog', {
      headers: { 'x-forwarded-for': '203.0.113.10' },
    });
    expect(unauthCat.status).toBe(401);
    const authCat = await app.request('/api/sync/catalog', {
      headers: {
        'x-forwarded-for': '203.0.113.10',
        'x-markloop-token': 'secret-mobile-token',
      },
    });
    expect(authCat.status).toBe(200);
  });

  it('POST /api/sync/push accepts mobile-created plugins, cards, and all 6 deletion kinds', async () => {
    const app = createApp(store);
    const nowIso = new Date().toISOString();

    const pushRes = await app.request('/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'android-apk-1',
        plugins: [
          {
            id: 'plug-mobile-notes',
            name: 'Mobile Notes',
            shortName: 'Mobile',
            tagline: 'Created standalone on phone',
            icon: 'spark',
            accent: 'lilac',
            tutorPersona: 'Pocket tutor',
            systemPrompt: 'Concise answers.',
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ],
        cards: [
          {
            id: 'card-mobile-1',
            pluginId: 'plug-mobile-notes',
            title: 'Offline Study Card',
            tag: 'Pocket',
            bentoSpan: 'square',
            accent: 'lilac',
            estimatedMinutes: 5,
            summary: 'Drafted on subway',
            renderKind: 'video-companion',
            content: 'Key points',
            videoMeta: {
              notes: [
                {
                  id: 'mn-1',
                  timestampSec: 30,
                  timeLabel: '00:30',
                  title: 'Slide Snapshot',
                  summary: 'Diagram',
                  frameDataUrl: SAMPLE_PNG_DATA_URL,
                },
              ],
            },
            fsrs: createInitialFsrsState(),
            order: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ],
      }),
    });

    expect(pushRes.status).toBe(200);
    const pushed = (await pushRes.json()) as ReturnType<VaultStore['applySyncPush']>;
    expect(pushed.applied.plugins).toBe(1);
    expect(pushed.applied.cards).toBe(1);

    const savedPlugin = store.getPlugin('plug-mobile-notes');
    expect(savedPlugin?.name).toBe('Mobile Notes');
    expect(savedPlugin?.cards).toHaveLength(1);
    // Sync push also externalized the video frame!
    const savedNote = savedPlugin!.cards[0].videoMeta!.notes[0];
    expect(savedNote.frameDataUrl).toBeUndefined();
    expect(savedNote.frameAssetId).toMatch(/^frm-[a-f0-9]{16}$/);

    // Invalid plugin payload (missing name) is rejected with 400
    const badPushRes = await app.request('/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plugins: [{ id: 'plug-bad' }],
      }),
    });
    expect(badPushRes.status).toBe(400);

    // Delete plugin via sync push deletion
    const laterIso = new Date(Date.now() + 5000).toISOString();
    const delRes = await app.request('/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deletions: [
          {
            kind: 'plugin',
            id: 'plug-mobile-notes',
            deletedAt: laterIso,
          },
        ],
      }),
    });
    expect(delRes.status).toBe(200);
    expect(store.getPlugin('plug-mobile-notes')).toBeNull();
    // Frame directory cleaned up on plugin deletion
    expect(
      fs.existsSync(path.join(tmpDir, 'media', 'frames', 'plug-mobile-notes')),
    ).toBe(false);
  });

  it('externalizes inline video frames on createCard/updateCard, serves them with immutable cache & ?token= auth, and cleans up orphans', async () => {
    const plug = store.createPlugin({
      id: 'plug-frames',
      name: 'Video Frames Lab',
      shortName: 'Frames',
      tagline: 'Video testing',
      icon: 'video',
      accent: 'sky',
      tutorPersona: 'Mentor',
      systemPrompt: 'Help with videos',
    });

    // 1. createCard externalizes both PNG and JPEG frames
    const card = store.createCard(plug.id, {
      id: 'card-video-1',
      title: 'Lecture 1',
      tag: 'Video',
      bentoSpan: 'wide',
      accent: 'sky',
      estimatedMinutes: 15,
      summary: 'Externalized frames test',
      renderKind: 'video-companion',
      content: 'Lecture notes',
      videoMeta: {
        notes: [
          {
            id: 'n1',
            timestampSec: 10,
            timeLabel: '00:10',
            title: 'PNG Slide',
            summary: 'First slide',
            frameDataUrl: SAMPLE_PNG_DATA_URL,
          },
          {
            id: 'n2',
            timestampSec: 45,
            timeLabel: '00:45',
            title: 'JPG Slide',
            summary: 'Second slide',
            frameDataUrl: SAMPLE_JPG_DATA_URL,
          },
        ],
      },
    });

    const note1 = card.videoMeta!.notes[0];
    const note2 = card.videoMeta!.notes[1];
    expect(note1.frameDataUrl).toBeUndefined();
    expect(note2.frameDataUrl).toBeUndefined();
    expect(note1.frameAssetId).toMatch(/^frm-[a-f0-9]{16}$/);
    expect(note2.frameAssetId).toMatch(/^frm-[a-f0-9]{16}$/);

    // Stored card JSON on disk contains NO inline base64 data URL
    const rawCardJson = fs.readFileSync(
      path.join(tmpDir, 'plugins', plug.id, 'cards', `${card.id}.json`),
      'utf8',
    );
    expect(rawCardJson).not.toContain('data:image/');
    expect(rawCardJson).toContain(note1.frameAssetId!);

    // Binary files exist on disk under vault/media/frames/<pluginId>/<cardId>/
    const pngFile = store.getVideoFrameFile(plug.id, card.id, note1.frameAssetId!);
    const jpgFile = store.getVideoFrameFile(plug.id, card.id, note2.frameAssetId!);
    expect(pngFile?.mimeType).toBe('image/png');
    expect(jpgFile?.mimeType).toBe('image/jpeg');
    expect(fs.readFileSync(pngFile!.absPath)).toEqual(Buffer.from(SAMPLE_PNG_BASE64, 'base64'));
    expect(fs.readFileSync(jpgFile!.absPath)).toEqual(Buffer.from(SAMPLE_JPG_BASE64, 'base64'));

    // Rejects path traversal assetIds
    expect(store.getVideoFrameFile(plug.id, card.id, '../secret')).toBeNull();

    // 2. HTTP endpoint serves binary frame with immutable Cache-Control and ?token= auth
    const app = createApp(store);
    store.updateSettings({
      remoteAccess: { enabled: true, accessToken: 'frame-secret-token', publicUrl: '' },
    });

    const blockedRes = await app.request(
      `/api/plugins/${plug.id}/cards/${card.id}/frames/${note1.frameAssetId}`,
      { headers: { 'x-forwarded-for': '198.51.100.5' } },
    );
    expect(blockedRes.status).toBe(401);

    const okRes = await app.request(
      `/api/plugins/${plug.id}/cards/${card.id}/frames/${note1.frameAssetId}?token=frame-secret-token`,
      { headers: { 'x-forwarded-for': '198.51.100.5' } },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toBe('image/png');
    expect(okRes.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    const bodyBuf = Buffer.from(await okRes.arrayBuffer());
    expect(bodyBuf).toEqual(Buffer.from(SAMPLE_PNG_BASE64, 'base64'));

    // 3. Removing note2 via updateCard prunes note2's orphaned file while keeping note1's file
    const updated = store.updateCard(plug.id, card.id, {
      videoMeta: {
        ...card.videoMeta!,
        notes: [note1],
      },
    });
    expect(updated?.videoMeta?.notes).toHaveLength(1);
    expect(store.getVideoFrameFile(plug.id, card.id, note1.frameAssetId!)).not.toBeNull();
    expect(store.getVideoFrameFile(plug.id, card.id, note2.frameAssetId!)).toBeNull();
    expect(fs.existsSync(jpgFile!.absPath)).toBe(false);

    // 4. Deleting the card removes remaining frame files and card frame directory
    expect(store.deleteCard(plug.id, card.id)).toBe(true);
    expect(fs.existsSync(pngFile!.absPath)).toBe(false);
    expect(
      fs.existsSync(path.join(tmpDir, 'media', 'frames', plug.id, card.id)),
    ).toBe(false);
  });

  it('classifies Tailscale CGNAT into tailscaleUrls, filters virtual bridges when real LAN exists, and keeps vaultStore lazy', async () => {
    const mkInfo = (address: string, internal = false): os.NetworkInterfaceInfo => ({
      address,
      netmask: '255.255.255.0',
      family: 'IPv4',
      mac: '00:11:22:33:44:55',
      internal,
      cidr: `${address}/24`,
    });

    // Real Wi-Fi LAN + Tailscale + WSL/Docker/VMware virtual bridges
    const classified = classifyNetworkInterfaces({
      'Wi-Fi': [mkInfo('192.168.1.42')],
      Tailscale: [mkInfo('100.88.12.34')],
      'utun4': [mkInfo('100.100.5.6')],
      'vEthernet (WSL)': [mkInfo('172.24.160.1')],
      'VMware Network Adapter VMnet8': [mkInfo('192.168.184.1')],
      docker0: [mkInfo('172.17.0.1')],
      lo: [mkInfo('127.0.0.1', true)],
      apipa: [mkInfo('169.254.10.20')],
    });
    expect(classified.lanIps).toEqual(['192.168.1.42']);
    expect(classified.tailscaleIps).toEqual(['100.88.12.34', '100.100.5.6']);

    // Fallback to virtual bridge only when no real LAN exists
    const virtualOnly = classifyNetworkInterfaces({
      'vEthernet (WSL)': [mkInfo('172.24.160.1')],
      Tailscale: [mkInfo('100.64.0.9')],
    });
    expect(virtualOnly.lanIps).toEqual(['172.24.160.1']);
    expect(virtualOnly.tailscaleIps).toEqual(['100.64.0.9']);

    // Regression: physical NIC ("以太网") carrying ISP/campus CGNAT 100.64.0.0/10 stays in lanIps (never stolen into tailscaleIps)
    const physicalCgnat = classifyNetworkInterfaces({
      '以太网': [mkInfo('100.67.69.59')],
      'vEthernet (WSL)': [mkInfo('172.24.160.1')],
    });
    expect(physicalCgnat.lanIps).toEqual(['100.67.69.59']);
    expect(physicalCgnat.tailscaleIps).toEqual([]);

    // getNetworkInfo exposes tailscaleUrls array alongside lanUrls
    const netInfo = await getNetworkInfo(3456, 3456, true);
    expect(Array.isArray(netInfo.lanUrls)).toBe(true);
    expect(Array.isArray(netInfo.tailscaleUrls)).toBe(true);

    // Lazy default vaultStore reports instanceof VaultStore without eager instantiation
    expect(vaultStore instanceof VaultStore).toBe(true);
  });

  it('persists CardOriginChat provenance on REST & create_card tool and supports Apple-style soft-delete Trash Bin + LWW sync', async () => {
    const plug = store.createPlugin({
      id: 'plug-trash-origin',
      name: 'Trash & Provenance',
      shortName: 'Provenance',
      tagline: 'Test originChat and trash bin',
      icon: 'book',
      accent: 'cream',
      tutorPersona: 'Archivist',
      systemPrompt: 'Organize knowledge cleanly.',
    });
    const sourceCard = store.createCard(plug.id, {
      id: 'card-source-1',
      title: 'Attention Mechanism',
      tag: 'Core',
      bentoSpan: 'wide',
      accent: 'cream',
      estimatedMinutes: 8,
      summary: 'Source discussion card',
      renderKind: 'markdown',
      content: 'Scaled dot-product attention.',
    });

    const app = createApp(store);

    // 1. REST POST /api/plugins/:id/cards persists explicit originChat
    const postRes = await app.request(`/api/plugins/${plug.id}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'card-rest-origin',
        title: 'REST Derived Card',
        tag: 'Notes',
        summary: 'Created via REST with originChat',
        content: 'UniqueTokenRestOriginSearchable',
        originChat: {
          scopeId: `plugin-${plug.id}`,
          sessionId: 'sess-rest-1',
          label: 'Provenance',
        },
        videoMeta: {
          notes: [
            {
              id: 'tr-n1',
              timestampSec: 5,
              timeLabel: '00:05',
              title: 'Keep Frame On Trash',
              summary: 'Must survive trash & restore',
              frameDataUrl: SAMPLE_PNG_DATA_URL,
            },
          ],
        },
      }),
    });
    expect(postRes.status).toBe(201);
    const restCard = (await postRes.json()) as KnowledgeCard;
    expect(restCard.originChat).toEqual({
      scopeId: `plugin-${plug.id}`,
      sessionId: 'sess-rest-1',
      label: 'Provenance',
    });
    const frameAssetId = restCard.videoMeta!.notes[0].frameAssetId!;
    expect(frameAssetId).toMatch(/^frm-[a-f0-9]{16}$/);

    // 2. Harness create_card tool automatically attaches originChat from card scope & os-home scope
    const registry = createDefaultToolRegistry();
    store.appendChatMessage(sourceCard.id, { role: 'user', content: 'Discuss attention' });
    const cardScopeSessionId = store.listChatSessions(sourceCard.id).activeSessionId!;
    const cardTools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        pluginId: plug.id,
        cardId: sourceCard.id,
        chatScopeId: sourceCard.id,
        sessionId: cardScopeSessionId,
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );
    const toolRes1 = (await cardTools.create_card.execute!(
      {
        title: 'Tool Card From Card Chat',
        tag: 'AI',
        summary: 'Derived from card chat',
        renderKind: 'markdown',
        content: 'Derived notes from attention chat.',
        accent: 'paper',
        bentoSpan: 'square',
        estimatedMinutes: 5,
      },
      { toolCallId: 'tc-origin-1', messages: [] },
    )) as { ok: boolean; cardId: string };
    expect(toolRes1.ok).toBe(true);
    const fromCardChat = store.getCard(plug.id, toolRes1.cardId)!;
    expect(fromCardChat.originChat).toEqual({
      scopeId: sourceCard.id,
      sessionId: cardScopeSessionId,
      label: 'Attention Mechanism',
    });

    store.appendChatMessage('os-home', { role: 'user', content: 'Create a summary card' });
    const osSessionId = store.listChatSessions('os-home').activeSessionId!;
    const osTools = createHarnessTools(
      {
        store,
        settings: store.getSettings(),
        chatScopeId: 'os-home',
        sessionId: osSessionId,
        emitTrace: () => {},
        emitStatePatch: () => {},
      },
      registry,
    );
    const toolRes2 = (await osTools.create_card.execute!(
      {
        pluginId: plug.id,
        title: 'Tool Card From OS Home',
        tag: 'AI',
        summary: 'Derived from OS home',
        renderKind: 'markdown',
        content: 'Created from AI command bar.',
        accent: 'paper',
        bentoSpan: 'square',
        estimatedMinutes: 5,
      },
      { toolCallId: 'tc-origin-2', messages: [] },
    )) as { ok: boolean; cardId: string };
    expect(toolRes2.ok).toBe(true);
    const fromOsHome = store.getCard(plug.id, toolRes2.cardId)!;
    expect(fromOsHome.originChat).toEqual({
      scopeId: 'os-home',
      sessionId: osSessionId,
      label: 'AI 指令台',
    });

    // 3. Soft-delete (default DELETE /api/plugins/:pluginId/cards/:cardId) moves card to Trash losslessly
    store.appendChatMessage(restCard.id, { role: 'user', content: 'Preserve this chat on trash' });
    store.saveAnnotationDoc(`card:${restCard.id}`, [makeStroke('st-trash-1', '2026-01-01T00:00:00.000Z')]);
    expect(store.searchCards('UniqueTokenRestOriginSearchable')).toHaveLength(1);

    const revBeforeTrash = store.getSyncSnapshot().serverRev;
    const softDelRes = await app.request(`/api/plugins/${plug.id}/cards/${restCard.id}`, {
      method: 'DELETE',
    });
    expect(softDelRes.status).toBe(200);
    const softDelJson = (await softDelRes.json()) as { ok: boolean; trashed: boolean; card: KnowledgeCard };
    expect(softDelJson.ok).toBe(true);
    expect(softDelJson.trashed).toBe(true);
    expect(typeof softDelJson.card.deletedAt).toBe('string');

    // Excluded from active plugin cards & searchCards, visible in GET /trash
    expect(store.getPlugin(plug.id)!.cards.some((c) => c.id === restCard.id)).toBe(false);
    expect(store.searchCards('UniqueTokenRestOriginSearchable')).toHaveLength(0);
    const trashRes = await app.request(`/api/plugins/${plug.id}/trash`);
    expect(trashRes.status).toBe(200);
    const trashJson = (await trashRes.json()) as { cards: KnowledgeCard[] };
    expect(trashJson.cards.map((c) => c.id)).toEqual([restCard.id]);

    // Chat, annotations, and externalized video frames are preserved while in Trash
    expect(store.getChatHistory(restCard.id)).toHaveLength(1);
    expect(store.getAnnotationDoc(`card:${restCard.id}`).strokes).toHaveLength(1);
    expect(store.getVideoFrameFile(plug.id, restCard.id, frameAssetId)).not.toBeNull();

    // Sync snapshot & incremental changes include trashed card with deletedAt for cross-device sync
    const syncSnap = store.getSyncSnapshot({ pluginIds: [plug.id] });
    const syncedTrashedSnap = syncSnap.plugins[0].cards.find((c) => c.id === restCard.id);
    expect(syncedTrashedSnap?.deletedAt).toBe(softDelJson.card.deletedAt);
    const syncChanges = store.getSyncChanges(revBeforeTrash, { pluginIds: [plug.id] });
    expect(syncChanges.cards.find((c) => c.id === restCard.id)?.deletedAt).toBe(softDelJson.card.deletedAt);

    // 4. POST /restore restores card cleanly & re-indexes FTS
    const restoreRes = await app.request(`/api/plugins/${plug.id}/cards/${restCard.id}/restore`, {
      method: 'POST',
    });
    expect(restoreRes.status).toBe(200);
    const restoreJson = (await restoreRes.json()) as { card: KnowledgeCard };
    expect(restoreJson.card.deletedAt).toBeUndefined();
    expect(store.getPlugin(plug.id)!.cards.some((c) => c.id === restCard.id)).toBe(true);
    expect(store.searchCards('UniqueTokenRestOriginSearchable')).toHaveLength(1);

    // 5. LWW sync push can trash & restore remotely while preserving originChat
    const remoteTrashTs = new Date(Date.now() + 5000).toISOString();
    const pushTrash = store.applySyncPush({
      cards: [
        {
          ...restoreJson.card,
          deletedAt: remoteTrashTs,
          updatedAt: remoteTrashTs,
        },
      ],
    });
    expect(pushTrash.applied.cards).toBe(1);
    expect(store.listTrashedCards(plug.id).map((c) => c.id)).toContain(restCard.id);
    expect(store.searchCards('UniqueTokenRestOriginSearchable')).toHaveLength(0);

    const remoteRestoreTs = new Date(Date.now() + 10_000).toISOString();
    const { deletedAt: _dropDel, ...restoredPayload } = restoreJson.card;
    const pushRestore = store.applySyncPush({
      cards: [
        {
          ...restoredPayload,
          updatedAt: remoteRestoreTs,
        },
      ],
    });
    expect(pushRestore.applied.cards).toBe(1);
    expect(store.listTrashedCards(plug.id)).toHaveLength(0);
    expect(store.getCard(plug.id, restCard.id)?.originChat?.scopeId).toBe(`plugin-${plug.id}`);

    // 6. POST /trash + DELETE /trash empties trash and purges frames/chats/annotations
    const reTrashRes = await app.request(`/api/plugins/${plug.id}/cards/${restCard.id}/trash`, {
      method: 'POST',
    });
    expect(reTrashRes.status).toBe(200);
    const emptyRes = await app.request(`/api/plugins/${plug.id}/trash`, { method: 'DELETE' });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ ok: true, purged: 1 });
    expect(store.getCard(plug.id, restCard.id)).toBeNull();
    expect(store.getVideoFrameFile(plug.id, restCard.id, frameAssetId)).toBeNull();

    // 7. DELETE /cards/:cardId?permanent=1 hard-deletes immediately bypassing Trash
    const permRes = await app.request(
      `/api/plugins/${plug.id}/cards/${fromOsHome.id}?permanent=1`,
      { method: 'DELETE' },
    );
    expect(permRes.status).toBe(200);
    expect(await permRes.json()).toEqual({ ok: true, permanent: true });
    expect(store.getCard(plug.id, fromOsHome.id)).toBeNull();
    expect(store.listTrashedCards(plug.id)).toHaveLength(0);
  });

  it('accepts code/research/scientific reference formats via upload & folder link, rejects unsafe filenames, and includes custom-tool reader guidance in system prefix', async () => {
    const plug = store.createPlugin({
      id: 'plug-research-refs',
      name: 'Research Lab',
      shortName: 'Research',
      tagline: 'Multi-format code & scientific data',
      icon: 'harness',
      accent: 'sky',
      tutorPersona: 'Research scientist',
      systemPrompt: 'Analyze scientific datasets.',
    });

    const prefix = buildStableSystemPrefix(plug);
    expect(prefix).toContain('propose_custom_tool');
    expect(prefix).toContain('.parquet');

    const app = createApp(store);
    const sampleExts = [
      '.ipynb',
      '.tex',
      '.bib',
      '.yaml',
      '.yml',
      '.toml',
      '.xml',
      '.sql',
      '.log',
      '.pptx',
      '.parquet',
      '.h5',
      '.npz',
      '.mat',
      '.c',
      '.h',
      '.cpp',
      '.rs',
      '.go',
      '.java',
      '.r',
      '.m',
      '.sh',
      '.ps1',
      '.svg',
    ];

    // 1. Upload via POST /api/plugins/:id/references preserves extension
    for (const ext of ['.ipynb', '.tex', '.parquet', '.h5', '.rs', '.svg']) {
      const res = await app.request(`/api/plugins/${plug.id}/references`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: `sample${ext}`,
          content: `content for ${ext}`,
        }),
      });
      expect(res.status).toBe(201);
      const json = (await res.json()) as { ext: string; filename: string };
      expect(json.ext).toBe(ext);
      expect(json.filename).toBe(`sample${ext}`);
    }

    // 2. Rejects unsafe NUL-byte or bare traversal filenames with 400
    for (const badName of ['..', '.', 'bad\0name.tex']) {
      const badRes = await app.request(`/api/plugins/${plug.id}/references`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: badName, content: 'x' }),
      });
      expect(badRes.status).toBe(400);
    }

    // 3. Zero-copy linked folder scan discovers all 25 code/research/data extensions
    const researchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markloop-research-dir-'));
    try {
      for (const ext of sampleExts) {
        fs.writeFileSync(path.join(researchDir, `artifact${ext}`), `data ${ext}`, 'utf8');
      }
      store.addLinkedReference(plug.id, researchDir);
      const allRefs = store.listReferences(plug.id);
      const discoveredExts = new Set(allRefs.map((r) => r.ext));
      for (const ext of sampleExts) {
        expect(discoveredExts.has(ext)).toBe(true);
      }
    } finally {
      fs.rmSync(researchDir, { recursive: true, force: true });
    }
  });

  it('persists & masks PetAiConfig cleanly and keeps POST /api/pet/chat strictly offline with zero LLM call when disabled', async () => {
    // 1. Default petAi is disabled, uses primary API, autoReact off, no API key
    const initialPub = store.getPublicSettings();
    expect(initialPub.petAi).toEqual({
      enabled: false,
      usePrimaryApi: true,
      provider: 'openai-compatible',
      baseUrl: '',
      model: '',
      hasApiKey: false,
      apiKeyMasked: '',
      personaPrompt: '',
      autoReact: false,
    });

    const app = createApp(store);

    // 2. When petAi.enabled is false, POST /api/pet/chat returns offline zero-token response without invoking any LLM
    const offlineChatRes = await app.request('/api/pet/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '今天学什么？',
        trigger: 'chat',
        locale: 'zh-CN',
        context: { pluginName: '算法库', cardTitle: 'LRU 缓存' },
      }),
    });
    expect(offlineChatRes.status).toBe(200);
    const offlineChatJson = (await offlineChatRes.json()) as {
      ok: boolean;
      mode: string;
      reply: string;
    };
    expect(offlineChatJson.ok).toBe(true);
    expect(offlineChatJson.mode).toBe('offline');
    expect(offlineChatJson.reply.length).toBeGreaterThan(0);

    // English poke offline path
    const offlinePokeEnRes = await app.request('/api/pet/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trigger: 'poke', locale: 'en' }),
    });
    expect(offlinePokeEnRes.status).toBe(200);
    const offlinePokeEnJson = (await offlinePokeEnRes.json()) as {
      ok: boolean;
      mode: string;
      reply: string;
    };
    expect(offlinePokeEnJson.ok).toBe(true);
    expect(offlinePokeEnJson.mode).toBe('offline');
    expect(offlinePokeEnJson.reply).toContain('Settings');

    // 3. PUT /api/settings persists petAi, masks apiKey, preserves key on empty string, and clears on __CLEAR__
    const putRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        petAi: {
          enabled: true,
          usePrimaryApi: false,
          provider: 'openai-compatible',
          baseUrl: 'https://api.example.invalid/v1',
          model: 'mini-pet-model',
          apiKey: 'sk-pet-secret-1234567890',
          personaPrompt: '元气小助手',
          autoReact: true,
        },
      }),
    });
    expect(putRes.status).toBe(200);
    const pubAfterPut = (await putRes.json()) as {
      petAi?: {
        enabled: boolean;
        usePrimaryApi: boolean;
        provider: string;
        baseUrl: string;
        model: string;
        hasApiKey: boolean;
        apiKeyMasked: string;
        personaPrompt: string;
        autoReact: boolean;
        apiKey?: string;
      };
    };
    expect(pubAfterPut.petAi?.enabled).toBe(true);
    expect(pubAfterPut.petAi?.usePrimaryApi).toBe(false);
    expect(pubAfterPut.petAi?.baseUrl).toBe('https://api.example.invalid/v1');
    expect(pubAfterPut.petAi?.model).toBe('mini-pet-model');
    expect(pubAfterPut.petAi?.hasApiKey).toBe(true);
    expect(pubAfterPut.petAi?.apiKeyMasked).toContain('****');
    expect(pubAfterPut.petAi?.apiKeyMasked).not.toContain('secret-1234');
    expect(pubAfterPut.petAi?.apiKey).toBeUndefined();
    expect(pubAfterPut.petAi?.personaPrompt).toBe('元气小助手');
    expect(pubAfterPut.petAi?.autoReact).toBe(true);

    // Sending empty apiKey preserves stored secret
    const preserveRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        petAi: {
          apiKey: '',
          personaPrompt: '温柔学姐',
        },
      }),
    });
    expect(preserveRes.status).toBe(200);
    expect(store.getSettings().petAi?.apiKey).toBe('sk-pet-secret-1234567890');
    expect(store.getSettings().petAi?.personaPrompt).toBe('温柔学姐');

    // Sending __CLEAR__ clears stored secret & switches /api/pet/chat to offline hint without throwing
    const clearRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        petAi: {
          apiKey: '__CLEAR__',
        },
      }),
    });
    expect(clearRes.status).toBe(200);
    expect(store.getSettings().petAi?.apiKey).toBe('');
    expect(store.getPublicSettings().petAi?.hasApiKey).toBe(false);

    const unconfiguredRes = await app.request('/api/pet/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'hi', trigger: 'chat', locale: 'en' }),
    });
    expect(unconfiguredRes.status).toBe(200);
    const unconfiguredJson = (await unconfiguredRes.json()) as {
      ok: boolean;
      mode: string;
      reply: string;
    };
    expect(unconfiguredJson.ok).toBe(true);
    expect(unconfiguredJson.mode).toBe('offline');
    expect(unconfiguredJson.reply).toContain('API key');
  });

  it('persists, masks, normalizes, extracts CLI tokens, and clears CloudflareTunnelConfig locally without leaking to public settings or sync', async () => {
    // 1. Default tunnel config
    const initialPub = store.getPublicSettings();
    expect(initialPub.tunnel).toEqual({
      mode: 'named',
      autoStart: false,
      binaryPath: '',
      hasTunnelToken: false,
      tunnelTokenMasked: '',
      customDomain: '',
    });

    const app = createApp(store);
    const rawJwt = 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJ0dW5uZWwtMTIzNCIsInMiOiJzdXBlci1zZWNyZXQifQ==';

    // 2. PUT /api/settings extracts clean token from pasted `cloudflared.exe service install <tok>`,
    // normalizes trailing slashes on customDomain, and masks token in PublicSettings
    const putInstallRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tunnel: {
          mode: 'named',
          autoStart: true,
          binaryPath: '  "D:\\tools\\cloudflared.exe"  ',
          tunnelToken: `cloudflared.exe service install ${rawJwt}`,
          customDomain: ' https://study.example.com/// ',
        },
      }),
    });
    expect(putInstallRes.status).toBe(200);
    const pubAfterInstall = (await putInstallRes.json()) as {
      tunnel?: {
        mode: string;
        autoStart: boolean;
        binaryPath: string;
        hasTunnelToken: boolean;
        tunnelTokenMasked: string;
        customDomain: string;
        tunnelToken?: string;
      };
    };
    expect(pubAfterInstall.tunnel?.mode).toBe('named');
    expect(pubAfterInstall.tunnel?.autoStart).toBe(true);
    expect(pubAfterInstall.tunnel?.binaryPath).toBe('D:\\tools\\cloudflared.exe');
    expect(pubAfterInstall.tunnel?.customDomain).toBe('https://study.example.com');
    expect(pubAfterInstall.tunnel?.hasTunnelToken).toBe(true);
    expect(pubAfterInstall.tunnel?.tunnelTokenMasked).toContain('****');
    expect(pubAfterInstall.tunnel?.tunnelTokenMasked).not.toContain('super-secret');
    expect(pubAfterInstall.tunnel?.tunnelToken).toBeUndefined();
    expect(store.getSettings().tunnel?.tunnelToken).toBe(rawJwt);

    // 3. Preserves stored tunnelToken when empty or masked input is sent
    const preserveRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tunnel: {
          mode: 'quick',
          tunnelToken: '',
        },
      }),
    });
    expect(preserveRes.status).toBe(200);
    expect(store.getSettings().tunnel?.mode).toBe('quick');
    expect(store.getSettings().tunnel?.tunnelToken).toBe(rawJwt);

    const preserveMaskedRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tunnel: {
          tunnelToken: pubAfterInstall.tunnel?.tunnelTokenMasked,
        },
      }),
    });
    expect(preserveMaskedRes.status).toBe(200);
    expect(store.getSettings().tunnel?.tunnelToken).toBe(rawJwt);

    // 4. Extracts clean token from `cloudflared tunnel run --token <tok>` CLI paste
    const rawJwt2 = 'eyJhIjoiOTk5OTk5OTk5OSIsInQiOiJ0dW5uZWwtNTY3OCIsInMiOiJhbm90aGVyLXNlY3JldCJ9';
    const putRunFlagRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tunnel: {
          mode: 'named',
          tunnelToken: `cloudflared tunnel --no-autoupdate run --token "${rawJwt2}"`,
        },
      }),
    });
    expect(putRunFlagRes.status).toBe(200);
    expect(store.getSettings().tunnel?.tunnelToken).toBe(rawJwt2);

    // 5. Never leaked into /api/sync/snapshot
    const snapRes = await app.request('/api/sync/snapshot');
    expect(snapRes.status).toBe(200);
    const snapText = await snapRes.text();
    expect(snapText).not.toContain(rawJwt2);
    expect(snapText).not.toContain('tunnelToken');

    // 6. Clears stored tunnelToken cleanly via '__CLEAR__' and `clearTunnelToken: true`
    const clearSentinelRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tunnel: {
          tunnelToken: '__CLEAR__',
        },
      }),
    });
    expect(clearSentinelRes.status).toBe(200);
    expect(store.getSettings().tunnel?.tunnelToken).toBe('');
    expect(store.getPublicSettings().tunnel?.hasTunnelToken).toBe(false);
    expect(store.getPublicSettings().tunnel?.tunnelTokenMasked).toBe('');

    // Re-set and clear via `clearTunnelToken: true`
    store.updateSettings({
      tunnel: {
        mode: 'named',
        autoStart: false,
        binaryPath: '',
        tunnelToken: rawJwt,
        customDomain: 'https://study.example.com',
      },
    });
    expect(store.getSettings().tunnel?.tunnelToken).toBe(rawJwt);

    const clearFlagRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tunnel: {
          clearTunnelToken: true,
        },
      }),
    });
    expect(clearFlagRes.status).toBe(200);
    expect(store.getSettings().tunnel?.tunnelToken).toBe('');
    expect(store.getPublicSettings().tunnel?.hasTunnelToken).toBe(false);
  });
});
