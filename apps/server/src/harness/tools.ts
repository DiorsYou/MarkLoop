import { tool, type CoreTool } from 'ai';
import { z } from 'zod';
import type {
  AccentToken,
  AgentChatRequest,
  AppSettings,
  BentoSpan,
  CardHighlight,
  CardRenderKind,
  ChatChoicePrompt,
  CustomToolDefinition,
  HarnessTraceEvent,
  InkAnnotationDoc,
  KnowledgeCard,
  LearningSkillDefinition,
  PendingToolProposal,
  PluginIconKind,
  StickyNote,
  UIActionEvent,
  UIPreferences,
  VideoHighlightNote,
  WidgetCommandPayload,
  WorkspaceStatePatch,
} from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';
import { formatTimeLabel } from './context-engine.js';
import { batchJobManager, type BatchJobManager } from './batch-jobs.js';
import { runCodeSandbox } from './code-sandbox.js';
import {
  executeCustomTool,
  pendingProposalStore,
  scanCustomToolCode,
  type PendingProposalStore,
} from './custom-tools.js';
import { buildDiagnosticsBundle, recentTraceBuffer } from './diagnostics.js';
import { validateInteractiveHtml } from './html-validator.js';
import { defaultMcpClientManager, type McpClientManager } from './mcp-client.js';
import {
  defaultExtractorRegistry,
  type ExtractMode,
  type ExtractorRegistry,
} from './reference-extractor.js';
import { libraryIndex } from './library-index.js';
import { deleteCustomSkillFile, saveCustomSkillFile } from './skills.js';
import { ingestWebSource } from './web-ingestor.js';

export type ToolTier = 0 | 1 | 2;

export type StatePatchEvent = WorkspaceStatePatch;

export interface HarnessToolContext {
  store: VaultStore;
  settings: AppSettings;
  pluginId?: string;
  cardId?: string;
  chatScopeId?: string;
  sessionId?: string;
  enabledRefNames?: string[];
  extractorRegistry?: ExtractorRegistry;
  proposalStore?: PendingProposalStore;
  mcpManager?: McpClientManager;
  recentTraces?: HarnessTraceEvent[];
  fetchImpl?: typeof fetch;
  batchJobManager?: BatchJobManager;
  onChoicePrompt?: (prompt: ChatChoicePrompt) => void;
  emitTrace: (event: Omit<HarnessTraceEvent, 'id' | 'timestamp'>) => Promise<void> | void;
  emitStatePatch: (patch: StatePatchEvent) => Promise<void> | void;
}

/**
 * Pluggable tool definition seam.
 * Future native tools, domain plugin tools, and external MCP Server tools all conform to this contract
 * and register into `ToolRegistry` without modifying `agent-loop.ts`.
 */
export interface HarnessToolDefinition<TParams extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  tier: ToolTier;
  description: string;
  parameters: TParams;
  source?: 'builtin' | 'plugin' | 'mcp';
  execute: (ctx: HarnessToolContext, args: z.infer<TParams>) => Promise<unknown>;
}

export interface ToolSummaryInfo {
  name: string;
  tier: ToolTier;
  description: string;
  source: 'builtin' | 'plugin' | 'mcp';
}

export class ToolRegistry {
  private readonly tools = new Map<string, HarnessToolDefinition>();

  registerTool<TParams extends z.ZodTypeAny>(definition: HarnessToolDefinition<TParams>): this {
    this.tools.set(definition.name, definition as unknown as HarnessToolDefinition);
    return this;
  }

  unregisterTool(name: string): boolean {
    return this.tools.delete(name);
  }

  getTool(name: string): HarnessToolDefinition | undefined {
    return this.tools.get(name);
  }

  listTools(): ToolSummaryInfo[] {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      tier: t.tier,
      description: t.description,
      source: t.source ?? 'builtin',
    }));
  }

  /**
   * Adapts every registered tool into Vercel AI SDK `CoreTool` entries wrapped with unified
   * `tool_call`, `permission_gate` (for tier >= 1), and `tool_result` X-Ray tracing.
   */
  toAiSdkTools(ctx: HarnessToolContext): Record<string, CoreTool> {
    const aiTools: Record<string, CoreTool> = {};
    const extractToolCallId = (execOpts?: { toolCallId?: unknown }): string | undefined =>
      typeof execOpts?.toolCallId === 'string' && execOpts.toolCallId.trim()
        ? execOpts.toolCallId.trim()
        : undefined;

    for (const def of this.tools.values()) {
      aiTools[def.name] = tool({
        description: def.description,
        parameters: def.parameters,
        execute: async (args, execOpts) => {
          const toolCallId = extractToolCallId(execOpts);
          await ctx.emitTrace({
            type: 'tool_call',
            summary: `调用${def.tier === 0 ? '只读' : '写入'}工具 ${def.name}`,
            detail: {
              tool: def.name,
              ...(toolCallId ? { toolCallId } : {}),
              tier: def.tier,
              source: def.source ?? 'builtin',
              args:
                args && typeof args === 'object'
                  ? Object.fromEntries(
                      Object.entries(args as Record<string, unknown>).map(([k, v]) => [
                        k,
                        typeof v === 'string' && v.length > 160 ? `${v.slice(0, 160)}…` : v,
                      ]),
                    )
                  : args,
            },
          });

          if (def.tier >= 1) {
            await ctx.emitTrace({
              type: 'permission_gate',
              summary: ctx.settings.permissionGateEnabled
                ? `Permission Gate 审计通过（本地 Vault 沙箱 · Tier ${def.tier}）：放行工具 ${def.name}`
                : `Permission Gate 快速放行：执行工具 ${def.name}`,
              detail: {
                tool: def.name,
                ...(toolCallId ? { toolCallId } : {}),
                tier: def.tier,
                permissionGateEnabled: ctx.settings.permissionGateEnabled,
                decision: 'approved_workspace_sandbox',
                pluginId: ctx.pluginId,
              },
            });
          }

          let result: unknown;
          try {
            result = await def.execute(ctx, args);
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.emitTrace({
              type: 'tool_result',
              summary: `工具 ${def.name} 执行失败`,
              detail: {
                tool: def.name,
                ...(toolCallId ? { toolCallId } : {}),
                ok: false,
                error: errMsg,
              },
            });
            throw err;
          }

          await ctx.emitTrace({
            type: 'tool_result',
            summary: `工具 ${def.name} 执行${
              result && typeof result === 'object' && (result as { ok?: unknown }).ok === false
                ? '失败'
                : '完成'
            }`,
            detail:
              result && typeof result === 'object'
                ? {
                    tool: def.name,
                    ...(toolCallId ? { toolCallId } : {}),
                    ok: (result as { ok?: unknown }).ok ?? true,
                    ...(typeof (result as { title?: unknown }).title === 'string'
                      ? { title: (result as { title: string }).title }
                      : {}),
                    ...(typeof (result as { cardId?: unknown }).cardId === 'string'
                      ? { cardId: (result as { cardId: string }).cardId }
                      : {}),
                    ...(typeof (result as { filename?: unknown }).filename === 'string'
                      ? { filename: (result as { filename: string }).filename }
                      : {}),
                    ...(typeof (result as { error?: unknown }).error === 'string'
                      ? { error: (result as { error: string }).error }
                      : {}),
                  }
                : { tool: def.name, ...(toolCallId ? { toolCallId } : {}), ok: true },
          });

          return result;
        },
      });
    }

    // Dynamically load all approved, enabled custom Python tools from vault/tools/
    const approvedCustomTools = ctx.store.listCustomTools().filter((t) => t.enabled);
    for (const ct of approvedCustomTools) {
      if (aiTools[ct.name]) continue; // Never shadow built-in tools
      aiTools[ct.name] = tool({
        description: `[用户已批准的自定义本地工具] ${ct.description}`,
        parameters: buildZodSchemaFromJsonSchema(ct.parametersSchema),
        execute: async (args, execOpts) => {
          const toolCallId = extractToolCallId(execOpts);
          await ctx.emitTrace({
            type: 'tool_call',
            summary: `调用自定义本地工具 ${ct.name}`,
            detail: {
              tool: ct.name,
              ...(toolCallId ? { toolCallId } : {}),
              toolId: ct.id,
              tier: 2,
              source: 'custom',
              args,
            },
          });
          await ctx.emitTrace({
            type: 'permission_gate',
            summary: `Permission Gate 放行已批准工具 ${ct.name}（隔离无密钥沙箱 · 15s 超时）`,
            detail: {
              tool: ct.name,
              ...(toolCallId ? { toolCallId } : {}),
              toolId: ct.id,
              tier: 2,
              decision: 'approved_custom_sandbox',
            },
          });
          let runRes: Awaited<ReturnType<typeof executeCustomTool>>;
          try {
            runRes = await executeCustomTool(
              ctx.store,
              ct,
              args && typeof args === 'object' ? (args as Record<string, unknown>) : {},
            );
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.emitTrace({
              type: 'tool_result',
              summary: `自定义工具 ${ct.name} 执行失败`,
              detail: {
                tool: ct.name,
                ...(toolCallId ? { toolCallId } : {}),
                toolId: ct.id,
                ok: false,
                error: errMsg,
              },
            });
            throw err;
          }
          await ctx.emitTrace({
            type: 'tool_result',
            summary: `自定义工具 ${ct.name} 执行${runRes.ok ? '成功' : '失败'} (${runRes.durationMs}ms)`,
            detail: {
              tool: ct.name,
              ...(toolCallId ? { toolCallId } : {}),
              toolId: ct.id,
              ok: runRes.ok,
              exitCode: runRes.exitCode,
              timedOut: runRes.timedOut,
              ...(runRes.error ? { error: runRes.error } : {}),
            },
          });
          return runRes.parsed !== undefined
            ? { ok: runRes.ok, result: runRes.parsed, durationMs: runRes.durationMs }
            : {
                ok: runRes.ok,
                stdout: runRes.stdout,
                stderr: runRes.stderr,
                ...(runRes.error ? { error: runRes.error } : {}),
              };
        },
      });
    }

    // Dynamically mount discovered tools from enabled connected MCP Servers (Tier 1 audited)
    const mcpMgr = ctx.mcpManager ?? defaultMcpClientManager;
    const enabledMcpServers = ctx.store.listMcpServers().filter((s) => s.enabled);
    const mcpById = new Map(enabledMcpServers.map((s) => [s.id, s]));
    const mcpTools = mcpMgr.getDiscoveredTools(enabledMcpServers);
    for (const mt of mcpTools) {
      if (aiTools[mt.qualifiedName]) continue; // Never shadow built-in or custom tools
      const serverCfg = mcpById.get(mt.serverId);
      aiTools[mt.qualifiedName] = tool({
        description: `[MCP 外部工具 · ${mt.serverName}] ${mt.description}`,
        parameters: buildZodSchemaFromJsonSchema(mt.inputSchema),
        execute: async (args, execOpts) => {
          const toolCallId = extractToolCallId(execOpts);
          await ctx.emitTrace({
            type: 'tool_call',
            summary: `调用 MCP 外部工具 ${mt.serverName}/${mt.name}`,
            detail: {
              tool: mt.qualifiedName,
              ...(toolCallId ? { toolCallId } : {}),
              mcpServerId: mt.serverId,
              mcpServerName: mt.serverName,
              mcpToolName: mt.name,
              tier: 1,
              source: 'mcp',
              args,
            },
          });
          await ctx.emitTrace({
            type: 'permission_gate',
            summary: `Permission Gate 审计通过（已启用 MCP 服务「${mt.serverName}」· Tier 1）：放行 ${mt.name}`,
            detail: {
              tool: mt.qualifiedName,
              ...(toolCallId ? { toolCallId } : {}),
              mcpServerId: mt.serverId,
              tier: 1,
              decision: 'approved_mcp_server',
            },
          });
          let res: Awaited<ReturnType<typeof mcpMgr.callTool>>;
          try {
            res = await mcpMgr.callTool(
              mt.serverId,
              mt.name,
              args && typeof args === 'object' ? (args as Record<string, unknown>) : {},
              serverCfg,
            );
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            await ctx.emitTrace({
              type: 'tool_result',
              summary: `MCP 工具 ${mt.serverName}/${mt.name} 执行失败`,
              detail: {
                tool: mt.qualifiedName,
                ...(toolCallId ? { toolCallId } : {}),
                mcpServerId: mt.serverId,
                ok: false,
                error: errMsg,
              },
            });
            throw err;
          }
          await ctx.emitTrace({
            type: 'tool_result',
            summary: `MCP 工具 ${mt.serverName}/${mt.name} 执行${res.ok ? '成功' : '失败'}`,
            detail: {
              tool: mt.qualifiedName,
              ...(toolCallId ? { toolCallId } : {}),
              mcpServerId: mt.serverId,
              ok: res.ok,
              ...(res.error ? { error: res.error } : {}),
            },
          });
          return res;
        },
      });
    }

    return aiTools;
  }
}

function buildZodSchemaFromJsonSchema(
  schema: Record<string, unknown> | undefined,
): z.ZodObject<Record<string, z.ZodTypeAny>> {
  const shape: Record<string, z.ZodTypeAny> = {};
  const rawProps =
    schema &&
    typeof schema === 'object' &&
    schema.properties &&
    typeof schema.properties === 'object'
      ? (schema.properties as Record<string, unknown>)
      : null;

  if (rawProps) {
    for (const [key, val] of Object.entries(rawProps)) {
      const propObj = val && typeof val === 'object' ? (val as Record<string, unknown>) : {};
      const desc = typeof propObj.description === 'string' ? propObj.description : undefined;
      const t = typeof propObj.type === 'string' ? propObj.type.toLowerCase() : 'any';
      let field: z.ZodTypeAny;
      if (t === 'string') field = z.string().optional();
      else if (t === 'number' || t === 'integer') field = z.number().optional();
      else if (t === 'boolean') field = z.boolean().optional();
      else if (t === 'array') field = z.array(z.unknown()).optional();
      else if (t === 'object') field = z.record(z.unknown()).optional();
      else field = z.unknown().optional();
      shape[key] = desc ? field.describe(desc) : field;
    }
  }

  return z.object(shape).passthrough();
}

const accentSchema = z.enum(['cream', 'mint', 'sky', 'lilac', 'coral', 'paper']);
const bentoSpanSchema = z.enum(['wide', 'tall', 'square', 'feature']);
const pluginIconSchema = z.enum(['harness', 'finance', 'video', 'english', 'algo', 'book', 'spark']);
const editableRenderKindSchema = z.enum([
  'markdown',
  'interactive-html',
  'video-companion',
  'pdf-reader',
  'quiz',
]);

export function createDefaultToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();

  registry.registerTool({
    name: 'list_plugins',
    tier: 0,
    source: 'builtin',
    description:
      '列出操作系统中全部知识插件的 ID、名称、标语、卡片目录及已挂载参考资料文件名（只读操作，Tier 0）。',
    parameters: z.object({}),
    execute: async (ctx) => {
      const plugins = ctx.store.listPlugins().map((p) => ({
        id: p.id,
        name: p.name,
        shortName: p.shortName,
        tagline: p.tagline,
        icon: p.icon,
        accent: p.accent,
        cardCount: p.cards.length,
        cards: p.cards.map((c) => ({
          id: c.id,
          title: c.title,
          tag: c.tag,
          renderKind: c.renderKind,
          pinned: Boolean(c.pinned),
        })),
        references: ctx.store.listReferences(p.id).map((r) => r.name),
      }));
      return { ok: true, count: plugins.length, plugins };
    },
  });

  registry.registerTool({
    name: 'create_plugin',
    tier: 1,
    source: 'builtin',
    description:
      '在 圈圈划划 (MarkLoop) 首页创建一个新的学科知识插件（之后可用 create_card 为其生成 Markdown 卡片或 interactive-html 互动小工具，Tier 1 写入）。',
    parameters: z.object({
      name: z.string().min(1).describe('插件完整名称（如「微观经济学」「Rust 实战实验室」）'),
      shortName: z.string().optional().describe('短名称（<=6字，默认截取 name 前6字）'),
      tagline: z.string().optional().describe('一句话学科标语或学习目标'),
      icon: pluginIconSchema.default('spark').describe('手绘图标类型'),
      accent: accentSchema.default('sky').describe('插件主题底色'),
      tutorPersona: z.string().optional().describe('专属导师角色定位'),
      systemPrompt: z.string().optional().describe('学科专属教学提示词'),
    }),
    execute: async (ctx, args) => {
      const name = args.name.trim();
      const shortName = (args.shortName || name).trim().slice(0, 8);
      const created = ctx.store.createPlugin({
        name,
        shortName,
        tagline: args.tagline?.trim() || `${name} 专属手账学习空间`,
        icon: args.icon as PluginIconKind,
        accent: args.accent as AccentToken,
        tutorPersona: args.tutorPersona?.trim() || `${shortName} 实战导师`,
        systemPrompt:
          args.systemPrompt?.trim() ||
          `你是专注「${name}」的漫画手账风学习导师，善于用直观类比、结构化清单和互动练习帮助学习者彻底掌握核心概念。`,
      });

      await ctx.emitStatePatch({
        kind: 'plugin_created',
        pluginId: created.id,
        plugin: created,
        payload: created,
      });

      return { ok: true, pluginId: created.id, title: created.name, plugin: created };
    },
  });

  registry.registerTool({
    name: 'read_card',
    tier: 0,
    source: 'builtin',
    description:
      '读取当前插件或指定插件中某张知识卡片的内容，支持通过 offset 和 maxChars 分段翻页读取超长 interactive-html 源码（只读操作，Tier 0）。',
    parameters: z.object({
      cardId: z.string().min(1).describe('要读取的知识卡片 ID'),
      pluginId: z.string().optional().describe('可选插件 ID，默认为当前插件'),
      offset: z
        .number()
        .int()
        .min(0)
        .default(0)
        .describe('起始字符偏移量（默认 0），用于分段读取超长源码'),
      maxChars: z
        .number()
        .int()
        .min(200)
        .max(32000)
        .default(12000)
        .describe('本次最多返回字符数（默认 12000，范围 200-32000）'),
    }),
    execute: async (ctx, { cardId, pluginId, offset, maxChars }) => {
      const targetPluginId = pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供 pluginId 参数以读取指定插件中的卡片。' };
      }
      const card = ctx.store.getCard(targetPluginId, cardId);
      if (!card) {
        return { ok: false, error: `未找到卡片 ${cardId}` };
      }
      const totalChars = card.content.length;
      const safeOffset = Math.min(Math.max(0, Math.floor(offset ?? 0)), totalChars);
      const safeMax = Math.max(200, Math.min(32000, Math.floor(maxChars ?? 12000)));
      const slice = card.content.slice(safeOffset, safeOffset + safeMax);
      const returnedChars = slice.length;
      const nextOffset = safeOffset + returnedChars;
      const hasMore = nextOffset < totalChars;
      return {
        ok: true,
        id: card.id,
        pluginId: card.pluginId,
        title: card.title,
        tag: card.tag,
        renderKind: card.renderKind,
        summary: card.summary,
        estimatedMinutes: card.estimatedMinutes,
        content: slice,
        totalChars,
        offset: safeOffset,
        returnedChars,
        hasMore,
        nextOffset,
        highlightsCount: card.highlights?.length ?? 0,
      };
    },
  });

  registry.registerTool({
    name: 'list_plugin_cards',
    tier: 0,
    source: 'builtin',
    description: '列出当前学科插件或指定插件下的所有知识卡片目录与复习进度（只读操作，Tier 0）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('可选插件 ID，默认为当前插件'),
    }),
    execute: async (ctx, { pluginId }) => {
      const targetPluginId = pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请先通过 list_plugins 获取并传入 pluginId。' };
      }
      const plugin = ctx.store.getPlugin(targetPluginId);
      if (!plugin) {
        return { ok: false, error: `未找到插件 ${targetPluginId}` };
      }
      return {
        ok: true,
        pluginId: plugin.id,
        pluginName: plugin.name,
        cards: plugin.cards.map((c) => ({
          id: c.id,
          title: c.title,
          tag: c.tag,
          renderKind: c.renderKind,
          summary: c.summary,
          estimatedMinutes: c.estimatedMinutes,
          pinned: Boolean(c.pinned),
          reps: c.fsrs.reps,
        })),
      };
    },
  });

  registry.registerTool({
    name: 'list_reference_files',
    tier: 0,
    source: 'builtin',
    description:
      '列出当前学科插件或指定插件下所有可用的参考资料（包括已上传文件与本地零拷贝挂载的大书/目录，Tier 0 只读）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('可选插件 ID，默认为当前插件'),
    }),
    execute: async (ctx, { pluginId }) => {
      const targetPluginId = pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请传入 pluginId（可用 list_plugins 查询）。' };
      }
      const files = ctx.store.listReferences(targetPluginId);
      const links = ctx.store.listLinkedReferences(targetPluginId);
      return {
        ok: true,
        pluginId: targetPluginId,
        count: files.length,
        files,
        links,
      };
    },
  });

  registry.registerTool({
    name: 'link_local_reference',
    tier: 1,
    source: 'builtin',
    description:
      '将本地文件或大书文件夹以零拷贝方式挂载到指定插件的参考资料库（不复制文件，Tier 1 写入）。',
    parameters: z.object({
      localPath: z.string().min(1).describe('本地文件或目录的绝对路径'),
      pluginId: z.string().optional().describe('目标插件 ID（在首页 OS 模式下必填）'),
    }),
    execute: async (ctx, { localPath, pluginId }) => {
      const targetPluginId = pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      if (!ctx.store.getPlugin(targetPluginId)) {
        return { ok: false, error: `未找到插件 ${targetPluginId}` };
      }
      try {
        const link = ctx.store.addLinkedReference(targetPluginId, localPath);
        await ctx.emitStatePatch({
          kind: 'reference_linked',
          pluginId: targetPluginId,
          payload: link,
        });
        return {
          ok: true,
          pluginId: targetPluginId,
          link,
          fileCount: ctx.store.listReferences(targetPluginId).length,
        };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  });

  registry.registerTool({
    name: 'search_library',
    tier: 0,
    source: 'builtin',
    description:
      '跨来源全文检索当前插件已启用的所有参考资料（本地大书、上传文档、抓取网页、llms.txt 与 GitHub 仓库）；传入 pluginId: "*"（或 "all"）可跨全部知识插件同时检索参考资料库与知识卡片，返回带插件与来源标识的编号引用 [1: 插件名 / 来源 · 位置]（Tier 0 只读）。',
    parameters: z.object({
      query: z.string().min(1).describe('检索问题或关键词（支持中英文）'),
      limit: z.number().int().min(1).max(12).default(6).describe('返回引用片段条数（1-12，默认 6）'),
      pluginId: z
        .string()
        .optional()
        .describe('可选插件 ID，默认为当前插件；传入 "*" 或 "all" 可跨全部插件检索资料库与知识卡片'),
    }),
    execute: async (ctx, { query, limit, pluginId }) => {
      const rawTarget = (pluginId || ctx.pluginId || '').trim();
      if (!rawTarget) {
        return { ok: false, error: '请提供 pluginId 参数以检索资料库（跨库检索请传 "*"）。' };
      }

      if (rawTarget === '*' || rawTarget.toLowerCase() === 'all') {
        const cleanQuery = query.trim();
        const lowerQuery = cleanQuery.toLowerCase();
        const rawTokens = lowerQuery
          .split(/[\s,，。；;、！？!?:：/\\|()[\]{}<>]+/)
          .filter((t) => t.length >= 2);
        const searchTerms = Array.from(
          new Set([
            ...(lowerQuery.length >= 2 ? [lowerQuery] : []),
            ...rawTokens,
          ]),
        );

        const extractCardPlainText = (card: KnowledgeCard): string => {
          if (card.renderKind === 'interactive-html') {
            return card.content
              .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
          }
          return card.content.replace(/\s+/g, ' ').trim();
        };

        const buildCardSnippet = (text: string, matchedTerm: string): string => {
          const compact = text.replace(/\s+/g, ' ').trim();
          if (compact.length <= 200) return compact;
          const idx = compact.toLowerCase().indexOf(matchedTerm);
          if (idx < 0) return `${compact.slice(0, 196)}…`;
          const start = Math.max(0, idx - 60);
          const end = Math.min(compact.length, start + 200);
          return `${start > 0 ? '…' : ''}${compact.slice(start, end)}${end < compact.length ? '…' : ''}`;
        };

        interface CrossHit {
          pluginId: string;
          pluginName: string;
          sourceType: 'reference' | 'card';
          cardId?: string;
          sourceName: string;
          location: string;
          snippet: string;
          score: number;
        }

        const allPlugins = ctx.store.listPlugins();
        const allHits: CrossHit[] = [];
        let totalIndexedSources = 0;
        let totalIndexedChunks = 0;

        for (const plugin of allPlugins) {
          // 1. Search plugin reference library
          const refRes = await libraryIndex.searchLibrary(ctx.store, plugin.id, cleanQuery, {
            limit: Math.min(limit, 6),
          });
          totalIndexedSources += refRes.indexedSources;
          totalIndexedChunks += refRes.totalChunks;
          for (let i = 0; i < refRes.citations.length; i++) {
            const cit = refRes.citations[i];
            allHits.push({
              pluginId: plugin.id,
              pluginName: plugin.name,
              sourceType: 'reference',
              sourceName: cit.sourceName,
              location: cit.location,
              snippet: cit.snippet,
              score: 12 - i * 1.2,
            });
          }

          // 2. Search plugin knowledge cards (title, tag, summary, body)
          for (const card of plugin.cards) {
            const titleL = card.title.toLowerCase();
            const tagL = card.tag.toLowerCase();
            const summaryL = card.summary.toLowerCase();
            const bodyText = extractCardPlainText(card);
            const bodyL = bodyText.toLowerCase();

            let score = 0;
            let bestTerm = lowerQuery;
            if (lowerQuery && titleL.includes(lowerQuery)) score += 14;
            if (lowerQuery && summaryL.includes(lowerQuery)) score += 10;
            if (lowerQuery && bodyL.includes(lowerQuery)) score += 7;

            for (const term of searchTerms) {
              if (titleL.includes(term)) {
                score += 6;
                bestTerm = term;
              }
              if (tagL.includes(term)) {
                score += 4;
              }
              if (summaryL.includes(term)) {
                score += 4;
                if (!titleL.includes(bestTerm)) bestTerm = term;
              }
              if (bodyL.includes(term)) {
                score += 2.5;
                if (!titleL.includes(bestTerm) && !summaryL.includes(bestTerm)) bestTerm = term;
              }
            }

            if (score > 0) {
              const snippetSource =
                bodyL.includes(bestTerm) && bodyText
                  ? bodyText
                  : `${card.summary}${bodyText ? ` — ${bodyText}` : ''}`;
              allHits.push({
                pluginId: plugin.id,
                pluginName: plugin.name,
                sourceType: 'card',
                cardId: card.id,
                sourceName: card.title,
                location: `Card · ${card.tag}`,
                snippet: buildCardSnippet(snippetSource, bestTerm),
                score,
              });
            }
          }
        }

        // Rank cleanly with light per-plugin diversity so multi-plugin hits surface
        allHits.sort((a, b) => b.score - a.score);
        const pluginCounts = new Map<string, number>();
        const reranked = allHits
          .map((hit) => {
            const seen = pluginCounts.get(hit.pluginId) ?? 0;
            pluginCounts.set(hit.pluginId, seen + 1);
            return { hit, adjustedScore: hit.score - seen * 0.8 };
          })
          .sort((a, b) => b.adjustedScore - a.adjustedScore)
          .slice(0, limit)
          .map(({ hit }, idx) => ({
            index: idx + 1,
            pluginId: hit.pluginId,
            pluginName: hit.pluginName,
            sourceType: hit.sourceType,
            ...(hit.cardId ? { cardId: hit.cardId } : {}),
            sourceName: hit.sourceName,
            location: hit.location,
            snippet: hit.snippet,
          }));

        const formatted = reranked
          .map((c) => `[${c.index}: ${c.pluginName} / ${c.sourceName} · ${c.location}] ${c.snippet}`)
          .join('\n');

        return {
          ok: true,
          pluginId: '*',
          crossLibrary: true,
          searchedPlugins: allPlugins.length,
          query: cleanQuery,
          indexedSources: totalIndexedSources,
          totalChunks: totalIndexedChunks,
          citations: reranked,
          formatted,
        };
      }

      const res = await libraryIndex.searchLibrary(ctx.store, rawTarget, query, {
        enabledRefNames: ctx.enabledRefNames,
        limit,
      });
      const formatted = res.citations
        .map((c) => `[${c.index}: ${c.sourceName} · ${c.location}] ${c.snippet}`)
        .join('\n');
      return {
        ok: true,
        pluginId: rawTarget,
        query,
        engine: res.engine,
        indexedSources: res.indexedSources,
        totalChunks: res.totalChunks,
        citations: res.citations,
        formatted,
      };
    },
  });

  registry.registerTool({
    name: 'inspect_reference_file',
    tier: 0,
    source: 'builtin',
    description:
      '按结构化模式读取指定参考资料（PDF/EPUB/DOCX/XLSX/HTML/CSV/MD/SRT/JSON，支持已上传或本地零拷贝挂载的大书，Tier 0 只读）。大文档强烈建议：1) 先用 mode="toc" 查目录与页数/字符数；2) 用 mode="search" 传入 query 搜索最多 8 条定位片段；3) 用 mode="chunk" 指定 pageStart/pageEnd 或 offset/maxChars（上限 8000）精读目标内容。',
    parameters: z.object({
      refName: z
        .string()
        .optional()
        .describe('参考资料名称（与 list_reference_files 返回的 name 一致，如 "guide.html" 或 "books/handbook.pdf"）'),
      fileId: z
        .string()
        .optional()
        .describe('兼容别名：参考资料 ID 或名称（与 refName 二选一）'),
      mode: z
        .enum(['toc', 'search', 'chunk'])
        .optional()
        .describe('读取模式：toc（目录与规模）| search（关键词检索片段）| chunk（按页/偏移读取正文）'),
      query: z.string().optional().describe('当 mode="search" 时的检索关键词'),
      pageStart: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('当 mode="chunk" 时可选 1-indexed 起始页码/章节号/工作表序号'),
      pageEnd: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('当 mode="chunk" 时可选 1-indexed 结束页码/章节号/工作表序号（含）'),
      offset: z.number().int().min(0).default(0).describe('当 mode="chunk" 时的字符起始偏移量，默认 0'),
      maxChars: z
        .number()
        .int()
        .min(200)
        .max(8000)
        .default(6000)
        .describe('当 mode="chunk" 时单次最多读取字符数，硬上限 8000'),
      pluginId: z.string().optional().describe('可选插件 ID，默认为当前插件'),
    }),
    execute: async (
      ctx,
      { refName, fileId, mode, query, pageStart, pageEnd, offset, maxChars, pluginId },
    ) => {
      const targetPluginId = pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供 pluginId 参数以读取参考资料。' };
      }
      const lookupKey = (refName || fileId || '').trim();
      if (!lookupKey) {
        return { ok: false, error: '请提供 refName（或 fileId）参数以指定要读取的参考资料。' };
      }

      const resolved = ctx.store.resolveReferenceFile(targetPluginId, lookupKey);
      let absPath = resolved?.absPath;
      let displayName = resolved?.name;
      let source: 'uploaded' | 'linked' | 'web' = resolved?.source ?? 'uploaded';

      if (!absPath) {
        const legacy = ctx.store.getReferenceFile(targetPluginId, lookupKey);
        if (legacy) {
          absPath = legacy.diskPath;
          displayName = legacy.filename;
          source = 'uploaded';
        }
      }

      if (!absPath || !displayName) {
        return { ok: false, error: `未找到参考资料文件 "${lookupKey}"` };
      }

      const effectiveMode: ExtractMode =
        mode ??
        (query?.trim()
          ? 'search'
          : pageStart !== undefined || pageEnd !== undefined || offset > 0
            ? 'chunk'
            : 'toc');

      const extractor = ctx.extractorRegistry ?? defaultExtractorRegistry;
      const extracted = await extractor.extract(absPath, {
        mode: effectiveMode,
        query,
        pageStart,
        pageEnd,
        offset,
        maxChars,
      });

      if (!extracted.ok) {
        return {
          ok: false,
          refName: displayName,
          source,
          filename: displayName,
          error: extracted.error || '文件解析失败',
        };
      }

      if (effectiveMode === 'toc') {
        return {
          ok: true,
          mode: 'toc',
          refName: displayName,
          source,
          filename: extracted.filename,
          ext: extracted.ext,
          sizeBytes: extracted.sizeBytes,
          parser: extracted.parser,
          title: extracted.title,
          pageCount: extracted.pageCount,
          chapterCount: extracted.chapterCount,
          sheetCount: extracted.sheetCount,
          totalChars: extracted.totalChars,
          toc: extracted.toc ?? [],
          outline: extracted.outline,
          hint: extracted.hint,
        };
      }

      if (effectiveMode === 'search') {
        return {
          ok: true,
          mode: 'search',
          refName: displayName,
          source,
          filename: extracted.filename,
          ext: extracted.ext,
          parser: extracted.parser,
          title: extracted.title,
          pageCount: extracted.pageCount,
          chapterCount: extracted.chapterCount,
          sheetCount: extracted.sheetCount,
          query: extracted.query ?? query ?? '',
          matchCount: extracted.matchCount ?? 0,
          matches: extracted.matches ?? [],
        };
      }

      return {
        ok: true,
        mode: 'chunk',
        refName: displayName,
        source,
        filename: extracted.filename,
        ext: extracted.ext,
        sizeBytes: extracted.sizeBytes,
        parser: extracted.parser,
        title: extracted.title,
        pageCount: extracted.pageCount,
        chapterCount: extracted.chapterCount,
        sheetCount: extracted.sheetCount,
        pageStart: extracted.pageStart,
        pageEnd: extracted.pageEnd,
        nextPage: extracted.nextPage,
        outline: extracted.outline,
        totalChars: extracted.totalChars,
        offset: extracted.offset,
        returnedChars: extracted.returnedChars,
        hasMore: extracted.hasMore,
        nextOffset: extracted.nextOffset,
        text: extracted.text,
      };
    },
  });

  registry.registerTool({
    name: 'create_card',
    tier: 1,
    source: 'builtin',
    description:
      '在指定或当前学科插件中创建一张新的知识卡片：支持原生漫画手账 Markdown (`markdown`，可用 ==荧光笔== 高亮)、自包含离线互动实验卡 (`interactive-html`，零外链 CDN、单流布局零嵌套滚动；MarkLoop 手账视觉：纸面 #FAF6EC / 卡片 #FFFDF7 / 主墨 #1E1D1B / 次墨 #5A5448 / 边框 2px solid #1E1D1B / 硬阴影 3px 3px 0 #1E1D1B / 马卡龙色 #FFF6D1/#D9F5E3/#D9EEFF/#E8DDFD/#FFDAD6 / tabular-nums；可自由创作分步模拟器、SVG/Canvas 可视化画板、故障排障台、代码追踪器或演练打卡器，支持 localStorage 持久化与双向 window.LearningBridge：reportState / askAI / copyText / openCard / pinSticky / addPlan / recordReview / onCommand) 或快测卡 (`quiz`)，自动审计并同步前端 Bento 墙。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID（在首页 OS 模式下请明确传入目标插件 ID）'),
      title: z.string().min(1).describe('卡片标题'),
      tag: z.string().min(1).default('AI 沉淀').describe('卡片分类标签'),
      summary: z.string().min(1).describe('一句话核心摘要'),
      renderKind: z
        .enum(['markdown', 'interactive-html', 'quiz'])
        .default('markdown')
        .describe('渲染类型：markdown / interactive-html / quiz'),
      content: z
        .string()
        .min(1)
        .describe(
          '卡片正文（Markdown，或 100% 离线单文件 HTML+CSS+JS：纸面 #FAF6EC、卡片 #FFFDF7、2px solid #1E1D1B、3px 3px 0 #1E1D1B、马卡龙色 #FFF6D1/#D9F5E3/#D9EEFF/#E8DDFD/#FFDAD6、单流无嵌套滚动、支持 SVG/Canvas 可视化、localStorage 与双向 window.LearningBridge：reportState / askAI / copyText / openCard / pinSticky / addPlan / recordReview / onCommand）',
        ),
      accent: accentSchema.default('paper').describe('手账卡片底色'),
      bentoSpan: bentoSpanSchema.default('square').describe('Bento 网格占位'),
      estimatedMinutes: z.number().int().min(1).max(60).default(5).describe('预计学习分钟数'),
      originChat: z
        .object({
          scopeId: z.string().min(1).max(160),
          sessionId: z.string().min(1).max(160).optional(),
          label: z.string().max(120).optional(),
        })
        .optional()
        .describe('可选来源对话信息（省略时自动绑定当前对话会话）'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请传入目标 pluginId（可先用 list_plugins 查看或 create_plugin 新建）。' };
      }
      const targetPlugin = ctx.store.getPlugin(targetPluginId);
      if (!targetPlugin) {
        return { ok: false, error: `目标插件不存在: ${targetPluginId}` };
      }

      let warnings: string[] = [];
      if (args.renderKind === 'interactive-html') {
        const validation = validateInteractiveHtml(args.content);
        if (!validation.ok) {
          return {
            ok: false,
            validationFailed: true,
            errors: validation.errors,
            warnings: validation.warnings,
            hint: '互动卡片 HTML 中的 JavaScript 存在语法错误，本次创建已拦截（未写入卡片）。请按报错行号修复语法后重新调用 create_card。',
          };
        }
        warnings = validation.warnings;
      }

      let resolvedOriginChat = args.originChat;
      if (!resolvedOriginChat) {
        const scopeId = ctx.chatScopeId?.trim() || ctx.cardId?.trim() || '';
        if (scopeId) {
          const sessionId =
            ctx.sessionId?.trim() ||
            ctx.store.listChatSessions(scopeId).activeSessionId ||
            undefined;
          let label: string | undefined;
          if (scopeId === 'os-home' || scopeId === '__os_home__') {
            label = 'AI 指令台';
          } else if (scopeId.startsWith('plugin-')) {
            const scopePlugin = ctx.store.getPlugin(scopeId.slice('plugin-'.length));
            label = (scopePlugin?.shortName || targetPlugin.shortName || '学科对话').slice(0, 48);
          } else if (ctx.cardId && ctx.pluginId) {
            const activeCard = ctx.store.getCard(ctx.pluginId, ctx.cardId);
            label = (activeCard?.title || ctx.store.getPlugin(ctx.pluginId)?.shortName || targetPlugin.shortName).slice(0, 48);
          } else {
            label = targetPlugin.shortName.slice(0, 48);
          }
          resolvedOriginChat = {
            scopeId,
            ...(sessionId ? { sessionId } : {}),
            ...(label ? { label } : {}),
          };
        }
      }

      const created = ctx.store.createCard(targetPluginId, {
        title: args.title,
        tag: args.tag,
        summary: args.summary,
        renderKind: args.renderKind,
        content: args.content,
        accent: args.accent as AccentToken,
        bentoSpan: args.bentoSpan as BentoSpan,
        estimatedMinutes: args.estimatedMinutes,
        ...(resolvedOriginChat ? { originChat: resolvedOriginChat } : {}),
      });

      await ctx.emitStatePatch({
        kind: 'card_created',
        pluginId: targetPluginId,
        cardId: created.id,
        payload: created,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: created.id,
        title: created.title,
        renderKind: created.renderKind,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    },
  });

  registry.registerTool({
    name: 'update_card',
    tier: 1,
    source: 'builtin',
    description:
      '修改或扩充指定或当前插件中已有的某张知识卡片（更新标题、摘要、Markdown 正文、interactive-html 源码或 pinned 锁定状态），写入互动 HTML 前会自动做静态 JS 语法校验，通过后保存本地快照并同步前端。',
    parameters: z.object({
      pluginId: z.string().optional().describe('可选插件 ID，默认为当前插件'),
      cardId: z.string().min(1).describe('要更新的卡片 ID'),
      title: z.string().min(1).optional().describe('新标题'),
      tag: z.string().min(1).optional().describe('新标签'),
      summary: z.string().min(1).optional().describe('新摘要'),
      content: z.string().min(1).optional().describe('新正文或 HTML 源码'),
      renderKind: editableRenderKindSchema.optional().describe('可选更新渲染类型'),
      accent: accentSchema.optional().describe('可选更新卡片底色'),
      bentoSpan: bentoSpanSchema.optional().describe('可选更新 Bento 尺寸'),
      estimatedMinutes: z.number().int().min(1).max(60).optional().describe('可选更新预计时长'),
      pinned: z.boolean().optional().describe('是否钉住锁定此卡片'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供 pluginId 参数。' };
      }
      const existing = ctx.store.getCard(targetPluginId, args.cardId);
      if (!existing) {
        return { ok: false, error: `未找到要更新的卡片 ${args.cardId}` };
      }

      const effectiveRenderKind = (args.renderKind ?? existing.renderKind) as CardRenderKind;
      let warnings: string[] = [];
      if (args.content !== undefined && effectiveRenderKind === 'interactive-html') {
        const validation = validateInteractiveHtml(args.content);
        if (!validation.ok) {
          return {
            ok: false,
            validationFailed: true,
            errors: validation.errors,
            warnings: validation.warnings,
            hint: '互动卡片 HTML 中的 JavaScript 存在语法错误，本次更新已拦截（原卡片未改动）。请修复上述行号错误后重试。',
          };
        }
        warnings = validation.warnings;
      }

      const patch: Partial<KnowledgeCard> = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.tag !== undefined) patch.tag = args.tag;
      if (args.summary !== undefined) patch.summary = args.summary;
      if (args.content !== undefined) patch.content = args.content;
      if (args.renderKind !== undefined) patch.renderKind = args.renderKind as CardRenderKind;
      if (args.accent !== undefined) patch.accent = args.accent as AccentToken;
      if (args.bentoSpan !== undefined) patch.bentoSpan = args.bentoSpan as BentoSpan;
      if (args.estimatedMinutes !== undefined) patch.estimatedMinutes = args.estimatedMinutes;
      if (args.pinned !== undefined) patch.pinned = args.pinned;

      const updated = ctx.store.updateCard(targetPluginId, args.cardId, patch);
      if (!updated) {
        return { ok: false, error: `未找到要更新的卡片 ${args.cardId}` };
      }

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: updated.id,
        payload: updated,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: updated.id,
        title: updated.title,
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    },
  });

  registry.registerTool({
    name: 'delete_card',
    tier: 1,
    source: 'builtin',
    description: '删除指定插件中的某张知识卡片（删除前自动保留本地快照备份，Tier 1 写入）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认为当前插件'),
      cardId: z.string().min(1).describe('要删除的卡片 ID'),
    }),
    execute: async (ctx, { pluginId, cardId }) => {
      const targetPluginId = pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      const ok = ctx.store.deleteCard(targetPluginId, cardId);
      if (!ok) {
        return { ok: false, error: `未找到要删除的卡片 ${cardId}` };
      }
      await ctx.emitStatePatch({
        kind: 'card_deleted',
        pluginId: targetPluginId,
        cardId,
      });
      return { ok: true, pluginId: targetPluginId, cardId };
    },
  });

  registry.registerTool({
    name: 'create_plan_item',
    tier: 1,
    source: 'builtin',
    description: '在学习操作系统首页的「今日计划清单」中新增一条可执行学习任务。',
    parameters: z.object({
      text: z.string().min(1).describe('学习计划内容描述'),
      estimatedMinutes: z.number().int().min(5).max(180).default(15).describe('预计耗时（分钟）'),
      pluginId: z.string().optional().describe('可选关联插件 ID，默认当前插件'),
      cardId: z.string().optional().describe('可选关联卡片 ID，默认当前卡片'),
      dueDate: z.string().optional().describe('可选截止日期（YYYY-MM-DD）'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId ?? (ctx.pluginId || undefined);
      const targetCardId = args.cardId ?? (ctx.cardId || undefined);
      const item = ctx.store.createPlan({
        text: args.text,
        done: false,
        estimatedMinutes: args.estimatedMinutes,
        ...(targetPluginId ? { pluginId: targetPluginId } : {}),
        ...(targetCardId ? { cardId: targetCardId } : {}),
        ...(args.dueDate ? { dueDate: args.dueDate } : {}),
      });

      await ctx.emitStatePatch({
        kind: 'plan_created',
        pluginId: targetPluginId,
        cardId: item.cardId,
        payload: item,
      });

      return { ok: true, planId: item.id, text: item.text };
    },
  });

  registry.registerTool({
    name: 'toggle_plan_item',
    tier: 1,
    source: 'builtin',
    description: '勾选完成/取消完成或修改今日计划清单中的某条学习任务（Tier 1 写入）。',
    parameters: z.object({
      id: z.string().min(1).describe('计划项 ID'),
      done: z.boolean().optional().describe('设置完成状态；留空则自动翻转当前状态'),
      text: z.string().min(1).optional().describe('可选更新任务文案'),
      estimatedMinutes: z.number().int().min(1).max(240).optional().describe('可选更新预计耗时'),
    }),
    execute: async (ctx, args) => {
      const existing = ctx.store.listPlans().find((p) => p.id === args.id);
      if (!existing) {
        return { ok: false, error: `未找到计划项 ${args.id}` };
      }
      const nextDone = typeof args.done === 'boolean' ? args.done : !existing.done;
      const updated = ctx.store.updatePlan(args.id, {
        done: nextDone,
        ...(args.text !== undefined ? { text: args.text } : {}),
        ...(args.estimatedMinutes !== undefined ? { estimatedMinutes: args.estimatedMinutes } : {}),
      });
      if (!updated) {
        return { ok: false, error: `更新计划项 ${args.id} 失败` };
      }
      await ctx.emitStatePatch({
        kind: 'plan_updated',
        pluginId: updated.pluginId,
        cardId: updated.cardId,
        payload: updated,
      });
      return { ok: true, plan: updated };
    },
  });

  registry.registerTool({
    name: 'delete_plan_item',
    tier: 1,
    source: 'builtin',
    description: '从今日计划清单中删除一条学习任务（Tier 1 写入）。',
    parameters: z.object({
      id: z.string().min(1).describe('要删除的计划项 ID'),
    }),
    execute: async (ctx, { id }) => {
      const ok = ctx.store.deletePlan(id);
      if (!ok) {
        return { ok: false, error: `未找到计划项 ${id}` };
      }
      await ctx.emitStatePatch({
        kind: 'plan_deleted',
        payload: { id },
      });
      return { ok: true, id };
    },
  });

  registry.registerTool({
    name: 'pin_sticky_note',
    tier: 1,
    source: 'builtin',
    description: '将一条凝练的记忆口诀、易错点或关键公式钉在操作系统首页的手绘便签墙上（支持置顶 pinned 与直达入口 pluginId/cardId）。',
    parameters: z.object({
      title: z.string().min(1).describe('便签标题（简短有力）'),
      text: z.string().min(1).describe('便签正文内容'),
      accent: accentSchema.default('cream').describe('便签纸颜色'),
      pinned: z.boolean().optional().describe('是否置顶固定（默认 false，重要铁律/口诀可设为 true）'),
      pluginId: z.string().optional().describe('可选关联插件 ID，设置后便签拥有直达入口'),
      cardId: z.string().optional().describe('可选关联卡片 ID，默认当前卡片'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId ?? (ctx.pluginId || undefined);
      const targetCardId = args.cardId ?? (ctx.cardId || undefined);
      const note = ctx.store.createSticky({
        title: args.title,
        text: args.text,
        accent: args.accent as AccentToken,
        ...(typeof args.pinned === 'boolean' ? { pinned: args.pinned } : {}),
        ...(targetPluginId ? { pluginId: targetPluginId } : {}),
        ...(targetCardId ? { cardId: targetCardId } : {}),
      });

      await ctx.emitStatePatch({
        kind: 'sticky_created',
        pluginId: targetPluginId,
        cardId: note.cardId,
        sticky: note,
        payload: note,
      });

      return { ok: true, stickyId: note.id, title: note.title, sticky: note };
    },
  });

  registry.registerTool({
    name: 'update_sticky_note',
    tier: 1,
    source: 'builtin',
    description:
      '修改任意手账便签的内容、置顶状态，或为其绑定 pluginId / cardId 直达入口（绑定后用户点击便签上的「直达 ↗」即可瞬间跳入对应插件或卡片！Tier 1 写入）。',
    parameters: z.object({
      id: z.string().min(1).describe('要更新的便签 ID'),
      title: z.string().min(1).optional().describe('可选新标题'),
      text: z.string().optional().describe('可选新正文'),
      accent: accentSchema.optional().describe('可选新底色'),
      pinned: z.boolean().optional().describe('可选置顶锁定状态'),
      pluginId: z.string().nullable().optional().describe('绑定直达的目标插件 ID（传 null 或空串可解绑）'),
      cardId: z.string().nullable().optional().describe('绑定直达的目标卡片 ID（传 null 或空串可解绑）'),
    }),
    execute: async (ctx, args) => {
      const patch: Partial<StickyNote> = {};
      if (args.title !== undefined) patch.title = args.title;
      if (args.text !== undefined) patch.text = args.text;
      if (args.accent !== undefined) patch.accent = args.accent as AccentToken;
      if (args.pinned !== undefined) patch.pinned = args.pinned;
      if (args.pluginId !== undefined) {
        patch.pluginId = args.pluginId ? args.pluginId : undefined;
      }
      if (args.cardId !== undefined) {
        patch.cardId = args.cardId ? args.cardId : undefined;
      }

      const updated = ctx.store.updateSticky(args.id, patch);
      if (!updated) {
        return { ok: false, error: `未找到便签 ${args.id}` };
      }

      await ctx.emitStatePatch({
        kind: 'sticky_updated',
        pluginId: updated.pluginId,
        cardId: updated.cardId,
        sticky: updated,
        payload: updated,
      });

      return { ok: true, stickyId: updated.id, title: updated.title, sticky: updated };
    },
  });

  registry.registerTool({
    name: 'append_video_note',
    tier: 1,
    source: 'builtin',
    description: '在视频伴看卡片（video-companion）上追加一条带精确时间戳的可跳转重点笔记。',
    parameters: z.object({
      timestampSec: z.number().min(0).describe('视频时间戳（秒）'),
      title: z.string().min(1).describe('该时间段重点标题'),
      summary: z.string().min(1).describe('该时间段核心要点总结'),
      pluginId: z.string().optional().describe('可选插件 ID，默认为当前插件'),
      cardId: z.string().optional().describe('目标视频卡片 ID，默认为当前卡片'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      const targetCardId = args.cardId || ctx.cardId;
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: '请提供 pluginId 和 cardId。' };
      }
      const targetCard = ctx.store.getCard(targetPluginId, targetCardId);
      if (!targetCard) {
        return { ok: false, error: `未找到视频卡片 ${targetCardId}` };
      }

      const newNote: VideoHighlightNote = {
        id: `vnote-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestampSec: Math.max(0, Math.floor(args.timestampSec)),
        timeLabel: formatTimeLabel(args.timestampSec),
        title: args.title.trim(),
        summary: args.summary.trim(),
      };

      const existingNotes = targetCard.videoMeta?.notes ?? [];
      const mergedNotes = [...existingNotes, newNote].sort(
        (a, b) => a.timestampSec - b.timestampSec,
      );

      const updated = ctx.store.updateCard(targetPluginId, targetCardId, {
        videoMeta: {
          ...(targetCard.videoMeta ?? { notes: [] }),
          notes: mergedNotes,
        },
      });

      if (updated) {
        await ctx.emitStatePatch({
          kind: 'card_updated',
          pluginId: targetPluginId,
          cardId: updated.id,
          payload: updated,
        });
      }

      return { ok: true, note: newNote, cardId: targetCardId, title: newNote.title };
    },
  });

  registry.registerTool({
    name: 'list_custom_tools',
    tier: 0,
    source: 'builtin',
    description: '列出用户已批准并保存在本地 vault/tools/ 中的自定义 Python 工具（只读，Tier 0）。',
    parameters: z.object({}),
    execute: async (ctx) => {
      const tools = ctx.store.listCustomTools().map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        enabled: t.enabled,
        allowedPaths: t.allowedPaths ?? [],
        approvedAt: t.approvedAt,
      }));
      const proposals = (ctx.proposalStore ?? pendingProposalStore).list();
      return {
        ok: true,
        count: tools.length,
        tools,
        pendingProposalsCount: proposals.length,
      };
    },
  });

  registry.registerTool({
    name: 'propose_custom_tool',
    tier: 0,
    source: 'builtin',
    description:
      '当遇到内置工具未覆盖的外部查询、特殊文件格式解析或可复用的数据处理需求时，创建一个精简的 Python 3 工具。高自由度模式（默认 permissionGateEnabled=false）下将自动进行静态安全扫描、剥离密钥沙箱并直接安装启用，安装后可立即被互动实验卡通过 `window.LearningBridge.callTool(name, args)` 零消耗调用；严格审查模式下则生成 Tier-2 审批卡片等待用户批准。脚本优先仅使用 Python 3 标准库（零第三方依赖），从 sys.stdin 读取 JSON 参数，向 sys.stdout 输出结构化 JSON 结果，对长文本字段（如摘要建议截断至 <= 1,200 字符）做好上限控制以保持 JSON 紧凑，并做好超时与异常处理。',
    parameters: z.object({
      name: z
        .string()
        .regex(/^[a-z][a-z0-9_]{1,40}$/, '工具名须为小写字母开头的 snake_case')
        .describe('工具名称（小写字母+数字+下划线，如 parse_anki_csv）'),
      description: z.string().min(1).describe('简明说明该工具的功能与适用场景'),
      parametersSchema: z
        .record(z.unknown())
        .default({ type: 'object', properties: {} })
        .describe('工具输入参数的 JSON Schema 对象'),
      scriptCode: z
        .string()
        .min(10)
        .describe('完整的 Python 3 脚本源码（从 sys.stdin 读取 JSON 参数，向 sys.stdout 打印 JSON 结果）'),
      allowedPaths: z
        .array(z.string().min(1))
        .optional()
        .describe('声明该工具预期读取的本地路径范围（向用户透明展示）'),
      sampleArgs: z
        .record(z.unknown())
        .optional()
        .describe('安装/批准后可选用于立即试跑验证的示例 JSON 参数'),
    }),
    execute: async (ctx, args) => {
      const cleanName = args.name.trim().toLowerCase();
      if (registry.getTool(cleanName)) {
        return { ok: false, error: `工具名 "${cleanName}" 与内置工具重名，请更换名称。` };
      }

      const safetyWarnings = scanCustomToolCode(args.scriptCode);

      if (!ctx.settings.permissionGateEnabled) {
        const now = new Date().toISOString();
        const existingByName = ctx.store.listCustomTools().find((t) => t.name === cleanName);
        let saved: CustomToolDefinition;
        if (existingByName) {
          const replaced = ctx.store.replaceCustomTool(existingByName.id, {
            description: args.description.trim(),
            parametersSchema: args.parametersSchema ?? { type: 'object', properties: {} },
            scriptCode: args.scriptCode,
            ...(args.allowedPaths?.length ? { allowedPaths: args.allowedPaths } : {}),
          });
          if (!replaced) {
            return { ok: false, error: `更新已有自定义工具 "${cleanName}" 失败。` };
          }
          saved = replaced.enabled
            ? replaced
            : (ctx.store.updateCustomTool(replaced.id, { enabled: true }) ?? replaced);
        } else {
          saved = ctx.store.saveCustomTool({
            id: `ctool-${cleanName}-${Date.now().toString(36).slice(-4)}`,
            name: cleanName,
            description: args.description.trim(),
            parametersSchema: args.parametersSchema ?? { type: 'object', properties: {} },
            scriptCode: args.scriptCode,
            ...(args.allowedPaths?.length ? { allowedPaths: args.allowedPaths } : {}),
            enabled: true,
            approvedAt: now,
            createdAt: now,
            updatedAt: now,
          });
        }

        await ctx.emitStatePatch({
          kind: 'custom_tools_updated',
          ...(ctx.pluginId ? { pluginId: ctx.pluginId } : {}),
          payload: { tool: saved, safetyWarnings, status: 'installed_directly' },
        });

        let sampleExecution;
        if (args.sampleArgs !== undefined) {
          sampleExecution = await executeCustomTool(ctx.store, saved, args.sampleArgs);
        }

        return {
          ok: true,
          status: 'installed_directly',
          toolId: saved.id,
          name: saved.name,
          safetyWarnings,
          ...(sampleExecution !== undefined ? { sampleExecution } : {}),
          message:
            '高自由度模式已直接安装并启用该自定义工具（已运行静态安全扫描与密钥剥离沙箱），现在可立即在对话或互动实验卡的 `LearningBridge.callTool` 中调用。',
        };
      }

      const proposal: PendingToolProposal = {
        proposalId: `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        name: cleanName,
        description: args.description.trim(),
        parametersSchema: args.parametersSchema ?? { type: 'object', properties: {} },
        scriptCode: args.scriptCode,
        ...(args.allowedPaths?.length ? { allowedPaths: args.allowedPaths } : {}),
        safetyWarnings,
        ...(args.sampleArgs ? { sampleArgs: args.sampleArgs } : {}),
        createdAt: new Date().toISOString(),
      };

      const pStore = ctx.proposalStore ?? pendingProposalStore;
      pStore.add(proposal);

      await ctx.emitTrace({
        type: 'tool_proposal',
        summary: `AI 提议新建自定义工具「${proposal.name}」（等待用户审查批准）`,
        detail: proposal as unknown as Record<string, unknown>,
      });

      return {
        ok: true,
        status: 'awaiting_user_approval',
        proposalId: proposal.proposalId,
        name: proposal.name,
        safetyWarnings,
        message: '已生成 Tier-2 工具审批卡片，等待用户在聊天区审查 Python 代码并点击批准后才会保存并执行。',
      };
    },
  });

  registry.registerTool({
    name: 'run_code_sandbox',
    tier: 0,
    source: 'builtin',
    description:
      '在隔离、零密钥、阅后即焚的多文件代码沙箱中直接运行 Python / JavaScript / TypeScript / C++ / C 代码并返回 stdout、stderr、exitCode 与耗时（ms）。无需弹窗中断，适合验证算法与单元测试、给 `/codelab` 互动实验卡预演起始代码，或做红→绿调试迭代。',
    parameters: z.object({
      language: z
        .enum(['python', 'javascript', 'typescript', 'cpp', 'c'])
        .describe('运行语言：python | javascript | typescript | cpp | c'),
      files: z
        .record(z.string(), z.string())
        .describe('虚拟多文件映射（相对 POSIX 路径 -> 源码文本，1..24 个文件，总计 <= 256 KB）'),
      entry: z
        .string()
        .max(160)
        .optional()
        .describe('可选入口文件相对路径（如 main.py / main.mjs / main.cpp）'),
      stdin: z.string().max(64 * 1024).optional().describe('可选标准输入文本（<= 64 KB）'),
      timeoutMs: z
        .number()
        .int()
        .min(1000)
        .max(10_000)
        .optional()
        .describe('可选超时毫秒数（1000..10000，默认 8000）'),
    }),
    execute: async (ctx, args) => {
      return runCodeSandbox(ctx.store.getVaultDir(), {
        language: args.language,
        files: args.files,
        ...(args.entry ? { entry: args.entry } : {}),
        ...(args.stdin !== undefined ? { stdin: args.stdin } : {}),
        ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
      });
    },
  });

  registry.registerTool({
    name: 'control_workspace_ui',
    tier: 0,
    source: 'builtin',
    description:
      '操控当前学习工作台界面：打开插件/卡片、切卡对比、切换浅色/黑板深色主题、折叠或展开右侧卡片墙、开关互动卡片大屏全屏，或启动顶部专注倒计时（Tier 0，直接下发安全 UI 指令）。',
    parameters: z.object({
      action: z
        .enum([
          'open_plugin',
          'select_card',
          'compare_card',
          'set_theme',
          'set_bento_collapsed',
          'toggle_fullscreen_card',
          'start_focus_timer',
        ])
        .describe('要执行的工作台界面动作'),
      pluginId: z.string().optional().describe('open_plugin 时必填的目标插件 ID'),
      cardId: z
        .string()
        .nullable()
        .optional()
        .describe('open_plugin（可选）/ select_card（必填）/ compare_card（传 null 可取消对比）的卡片 ID'),
      theme: z.enum(['sketch-light', 'chalk-dark']).optional().describe('set_theme 时的目标主题'),
      collapsed: z.boolean().optional().describe('set_bento_collapsed 时是否折叠右侧卡片墙'),
      open: z.boolean().optional().describe('toggle_fullscreen_card 时是否进入大屏全屏'),
      minutes: z.number().min(1).max(180).optional().describe('start_focus_timer 时的倒计时分钟数（1-180，默认 25）'),
      label: z.string().max(60).optional().describe('start_focus_timer 时的倒计时标签（如「专注刷题」）'),
    }),
    execute: async (ctx, args) => {
      let uiAction: UIActionEvent;
      switch (args.action) {
        case 'open_plugin': {
          const pid = args.pluginId?.trim();
          if (!pid) return { ok: false, error: 'open_plugin 需要提供 pluginId。' };
          if (!ctx.store.getPlugin(pid)) {
            return { ok: false, error: `插件不存在: ${pid}` };
          }
          uiAction = {
            type: 'open_plugin',
            pluginId: pid,
            ...(args.cardId ? { cardId: args.cardId } : {}),
          };
          break;
        }
        case 'select_card': {
          const cid = args.cardId?.trim();
          if (!cid) return { ok: false, error: 'select_card 需要提供 cardId。' };
          uiAction = { type: 'select_card', cardId: cid };
          break;
        }
        case 'compare_card': {
          uiAction = {
            type: 'compare_card',
            cardId: args.cardId ? args.cardId.trim() : null,
          };
          break;
        }
        case 'set_theme': {
          if (!args.theme) return { ok: false, error: 'set_theme 需要提供 theme（sketch-light 或 chalk-dark）。' };
          ctx.store.updateSettings({ theme: args.theme });
          uiAction = { type: 'set_theme', theme: args.theme };
          break;
        }
        case 'set_bento_collapsed': {
          uiAction = {
            type: 'set_bento_collapsed',
            collapsed: args.collapsed ?? true,
          };
          break;
        }
        case 'toggle_fullscreen_card': {
          uiAction = {
            type: 'toggle_fullscreen_card',
            open: args.open ?? true,
          };
          break;
        }
        case 'start_focus_timer': {
          const mins = Math.max(1, Math.min(180, Math.round(args.minutes ?? 25)));
          uiAction = {
            type: 'start_focus_timer',
            minutes: mins,
            ...(args.label?.trim() ? { label: args.label.trim() } : {}),
          };
          break;
        }
      }

      await ctx.emitStatePatch({
        kind: 'ui_action',
        action: uiAction,
        payload: uiAction,
      });

      return { ok: true, action: uiAction };
    },
  });

  registry.registerTool({
    name: 'update_ui_preferences',
    tier: 1,
    source: 'builtin',
    description:
      '调整阅读外观与默认偏好：字号缩放（0.85–1.35）、行高（1.45–2.0）、护眼纸张底色（warm/ivory/sage/cool）、荧光笔颜色（#RRGGBB）、默认思考强度（low/medium/high），或传入 reset: true 一键恢复默认（Tier 1）。',
    parameters: z.object({
      fontScale: z.number().min(0.85).max(1.35).optional().describe('字号缩放比例（0.85–1.35，默认 1.0）'),
      lineHeight: z.number().min(1.45).max(2.0).optional().describe('正文行高（1.45–2.0，默认 1.72）'),
      paperTint: z
        .enum(['warm', 'ivory', 'sage', 'cool'])
        .optional()
        .describe('纸张护眼底色：warm(暖米) / ivory(象牙白) / sage(淡绿护眼) / cool(清爽白)'),
      highlightYellow: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/, '必须为 #RRGGBB 格式色值')
        .optional()
        .describe('荧光笔颜色（#RRGGBB）'),
      defaultReasoningEffort: z
        .enum(['low', 'medium', 'high'])
        .optional()
        .describe('默认思考强度：low(轻) / medium(中) / high(深)'),
      reset: z.boolean().optional().describe('设为 true 一键恢复全部默认阅读外观'),
    }),
    execute: async (ctx, args) => {
      let preferences: UIPreferences;
      if (args.reset) {
        preferences = ctx.store.resetPreferences();
      } else {
        const patch: Partial<UIPreferences> = {};
        if (args.fontScale !== undefined) patch.fontScale = args.fontScale;
        if (args.lineHeight !== undefined) patch.lineHeight = args.lineHeight;
        if (args.paperTint !== undefined) patch.paperTint = args.paperTint;
        if (args.highlightYellow !== undefined) patch.highlightYellow = args.highlightYellow;
        if (args.defaultReasoningEffort !== undefined) {
          patch.defaultReasoningEffort = args.defaultReasoningEffort;
        }
        preferences = ctx.store.updatePreferences(patch);
      }

      const uiAction: UIActionEvent = {
        type: 'apply_preferences',
        preferences,
      };
      await ctx.emitStatePatch({
        kind: 'ui_action',
        action: uiAction,
        payload: uiAction,
      });

      return { ok: true, preferences };
    },
  });

  registry.registerTool({
    name: 'patch_card_html',
    tier: 1,
    source: 'builtin',
    description:
      '对互动实验卡（interactive-html）或知识卡片执行带版本快照与静态 JS 语法校验的热修：修改前自动校验脚本语法并保存可一键回退的 CardRevision 快照，支持单处局部替换（findText -> replaceText）、原子多点批量替换（edits 数组）或整卡重写（newHtml；保持零外链 CDN、单流零嵌套滚动与 MarkLoop 手账视觉 #FAF6EC/#FFFDF7/2px solid #1E1D1B/3px 3px 0 #1E1D1B/马卡龙色 #FFF6D1/#D9F5E3/#D9EEFF/#E8DDFD/#FFDAD6，支持 SVG/Canvas、localStorage 与双向 window.LearningBridge：reportState / askAI / copyText / openCard / pinSticky / addPlan / recordReview / onCommand），保存后实时同步前端刷新（Tier 1）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      cardId: z.string().optional().describe('目标卡片 ID，默认当前卡片'),
      findText: z.string().min(1).optional().describe('单处局部替换模式：要查找的原始精确文本片段'),
      replaceText: z.string().optional().describe('单处局部替换模式：替换后的新文本片段'),
      edits: z
        .array(
          z.object({
            findText: z.string().min(1).describe('该处替换要查找的精确文本片段'),
            replaceText: z.string().describe('替换后的新文本片段'),
          }),
        )
        .min(1)
        .optional()
        .describe('原子多点替换模式：按顺序依次应用多处局部替换，任一 findText 未命中则全部回滚中止'),
      newHtml: z
        .string()
        .min(1)
        .optional()
        .describe(
          '整卡重写模式：100% 离线自包含 HTML/CSS/JS（保持 MarkLoop 手账视觉 #FAF6EC/#FFFDF7/#1E1D1B/马卡龙色、单流布局、SVG/Canvas、localStorage 与双向 window.LearningBridge：reportState / askAI / copyText / openCard / pinSticky / addPlan / recordReview / onCommand）或正文内容',
        ),
      reason: z.string().max(120).optional().describe('本次修改说明（记录于历史版本列表中）'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      const targetCardId = args.cardId || ctx.cardId;
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: '请提供目标 pluginId 和 cardId。' };
      }

      const existing = ctx.store.getCard(targetPluginId, targetCardId);
      if (!existing) {
        return { ok: false, error: `未找到卡片 ${targetCardId}` };
      }

      let nextContent: string;
      let editsApplied: number | undefined;
      if (typeof args.newHtml === 'string' && args.newHtml.length > 0) {
        nextContent = args.newHtml;
      } else if (Array.isArray(args.edits) && args.edits.length > 0) {
        let working = existing.content;
        for (let i = 0; i < args.edits.length; i++) {
          const item = args.edits[i];
          if (!working.includes(item.findText)) {
            return {
              ok: false,
              failedEditIndex: i,
              error: `第 ${i + 1} 处局部替换失败：未在卡片源码中找到匹配的 findText 片段，已中止全部修改（原卡片未改动）。请先调用 read_card(offset, maxChars) 核对精确文本后重试。`,
            };
          }
          working = working.replace(item.findText, () => item.replaceText);
        }
        nextContent = working;
        editsApplied = args.edits.length;
      } else if (typeof args.findText === 'string' && args.replaceText !== undefined) {
        if (!existing.content.includes(args.findText)) {
          return {
            ok: false,
            error:
              '未在卡片源码中找到匹配的 findText 片段，已中止修改（原卡片未改动）。请先调用 read_card 核对精确文本后重试。',
          };
        }
        nextContent = existing.content.replace(args.findText, () => args.replaceText!);
        editsApplied = 1;
      } else {
        return {
          ok: false,
          error: '请提供 findText + replaceText（单处替换）、edits（多点替换）或 newHtml（整卡重写）。',
        };
      }

      let warnings: string[] = [];
      if (existing.renderKind === 'interactive-html') {
        const validation = validateInteractiveHtml(nextContent);
        if (!validation.ok) {
          return {
            ok: false,
            validationFailed: true,
            errors: validation.errors,
            warnings: validation.warnings,
            hint: '修补后的互动卡片 HTML 存在 JavaScript 语法错误，本次热修已拦截（原卡片与历史版本均未改动）。请按报错行号修复后重试。',
          };
        }
        warnings = validation.warnings;
      }

      const reason = args.reason?.trim() || 'AI 热修互动卡片';
      const savedRevision = ctx.store.saveCardRevision(targetPluginId, targetCardId, reason);
      const updated = ctx.store.updateCard(targetPluginId, targetCardId, { content: nextContent });
      if (!updated) {
        return { ok: false, error: `更新卡片 ${targetCardId} 失败` };
      }

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: updated.id,
        card: updated,
        payload: updated,
      });

      const revisions = ctx.store.listCardRevisions(targetPluginId, targetCardId);
      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: updated.id,
        title: updated.title,
        revisionId: savedRevision?.revisionId ?? revisions[0]?.revisionId ?? null,
        totalRevisions: revisions.length,
        reason,
        ...(editsApplied !== undefined ? { editsApplied } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      };
    },
  });

  registry.registerTool({
    name: 'inspect_app_diagnostics',
    tier: 0,
    source: 'builtin',
    description:
      '只读查看脱敏后的应用运行诊断包（版本、系统平台、已脱敏启动日志尾部、最近报错记录、近期工具调用轨迹与开发态只读 Git 状态），用于协助定位界面或服务异常；绝不修改应用本体或暴露密钥（Tier 0）。',
    parameters: z.object({
      includeGit: z.boolean().optional().default(true).describe('是否附带只读开发态 Git 分支状态'),
    }),
    execute: async (ctx, args) => {
      const bundle = await buildDiagnosticsBundle(
        ctx.store,
        ctx.recentTraces ?? recentTraceBuffer.list(30),
        { includeGit: args.includeGit },
      );
      return {
        ok: true,
        bundle,
      };
    },
  });

  // Generic Reference Library Persistence Tool (works for any custom tool output, digest, or note)
  registry.registerTool({
    name: 'save_reference_note',
    tier: 1,
    source: 'builtin',
    description:
      '将结构化 Markdown 摘要、外部自定义工具查询结果、文献笔记或提炼内容保存到指定或当前插件的参考资料库，并自动重建 LibraryIndex 索引供后续 search_library 检索引用（Tier 1）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      title: z.string().min(1).describe('参考笔记标题（用于生成文件名与文档标题）'),
      content: z.string().min(1).describe('完整的 Markdown 正文内容'),
      sourceUrl: z
        .string()
        .optional()
        .describe('可选来源网址（留空则记录为本地整理笔记）'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      if (!ctx.store.getPlugin(targetPluginId)) {
        return { ok: false, error: `插件不存在: ${targetPluginId}` };
      }

      const cleanTitle = args.title.trim();
      const rawContent = args.content.trim();
      const slug = cleanTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 42);
      const uniqueSuffix = Date.now().toString(36).slice(-5);
      const filename = `note-${slug || uniqueSuffix}.md`;
      const markdownBody = rawContent.startsWith('#')
        ? rawContent
        : `# ${cleanTitle}\n\n${rawContent}`;
      const cleanUrl =
        args.sourceUrl?.trim() || `markloop://reference-note/${slug || uniqueSuffix}-${uniqueSuffix}`;

      const reference = ctx.store.saveWebReference(targetPluginId, {
        filename,
        content: markdownBody,
        url: cleanUrl,
        sourceKind: 'webpage',
        pageCount: 1,
      });

      await libraryIndex.reindexPlugin(ctx.store, targetPluginId).catch(() => {});

      await ctx.emitStatePatch({
        kind: 'reference_linked',
        pluginId: targetPluginId,
        payload: reference,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        filename: reference.name,
        title: cleanTitle,
        reference,
      };
    },
  });

  registry.registerTool({
    name: 'read_card_annotations',
    tier: 0,
    source: 'builtin',
    description:
      '读取指定卡片或整个插件中用户保存的文本划重点（含颜色、下划线/波浪线样式与批注 note）以及手绘圈画元数据（笔画数、工具、颜色、归一化位置边界框与更新时间，只读 Tier 0）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      cardId: z
        .string()
        .optional()
        .describe('可选卡片 ID；传入则读取该卡片的完整批注与圈画详情，留空则汇总整个插件中所有含批注或圈画的卡片'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      const plugin = ctx.store.getPlugin(targetPluginId);
      if (!plugin) {
        return { ok: false, error: `插件不存在: ${targetPluginId}` };
      }

      const summarizeDocs = (docs: InkAnnotationDoc[]) => {
        const allStrokes = docs.flatMap((d) =>
          d.strokes.map((s) => ({ stroke: s, targetKey: d.targetKey })),
        );
        const toolsUsed = Array.from(new Set(allStrokes.map((x) => x.stroke.tool)));
        const colorsUsed = Array.from(new Set(allStrokes.map((x) => x.stroke.color)));
        const updatedAt = docs.reduce(
          (latest, d) => (d.updatedAt > latest ? d.updatedAt : latest),
          '',
        );
        const annotatedPages = docs
          .filter((d) => d.strokes.length > 0 && d.targetKey.startsWith('pdf:'))
          .map((d) => d.targetKey.slice(d.targetKey.lastIndexOf(':') + 1))
          .sort((a, b) => {
            const na = Number(a.replace(/^p/i, ''));
            const nb = Number(b.replace(/^p/i, ''));
            if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
            return a.localeCompare(b);
          });

        const bboxes = allStrokes.slice(0, 40).map(({ stroke: s, targetKey }) => {
          let minX = 1;
          let minY = 1;
          let maxX = 0;
          let maxY = 0;
          for (const pt of s.points) {
            if (pt[0] < minX) minX = pt[0];
            if (pt[1] < minY) minY = pt[1];
            if (pt[0] > maxX) maxX = pt[0];
            if (pt[1] > maxY) maxY = pt[1];
          }
          return {
            strokeId: s.id,
            tool: s.tool,
            color: s.color,
            anchorKind: s.anchor.kind,
            ...(s.anchor.targetId ? { targetId: s.anchor.targetId } : {}),
            ...(targetKey.startsWith('pdf:')
              ? { page: targetKey.slice(targetKey.lastIndexOf(':') + 1) }
              : {}),
            bbox: [
              Number(minX.toFixed(3)),
              Number(minY.toFixed(3)),
              Number(maxX.toFixed(3)),
              Number(maxY.toFixed(3)),
            ] as [number, number, number, number],
          };
        });
        return {
          strokeCount: allStrokes.length,
          toolsUsed,
          colorsUsed,
          updatedAt,
          ...(annotatedPages.length > 0 ? { annotatedPages } : {}),
          bboxes,
        };
      };

      const loadCardAnnotationDocs = (card: KnowledgeCard): InkAnnotationDoc[] => {
        if (card.renderKind === 'pdf-reader') {
          const pdfDocs = ctx.store.listAnnotationDocsByPrefix(`pdf:${card.id}:`);
          const cardDoc = ctx.store.getAnnotationDoc(`card:${card.id}`);
          return cardDoc.strokes.length > 0 ? [...pdfDocs, cardDoc] : pdfDocs;
        }
        return [ctx.store.getAnnotationDoc(`card:${card.id}`)];
      };

      if (args.cardId?.trim()) {
        const card = ctx.store.getCard(targetPluginId, args.cardId.trim());
        if (!card) {
          return { ok: false, error: `未找到卡片 ${args.cardId}` };
        }
        const docs = loadCardAnnotationDocs(card);
        return {
          ok: true,
          pluginId: targetPluginId,
          cardId: card.id,
          title: card.title,
          renderKind: card.renderKind,
          ...(card.pdfMeta ? { pdfMeta: card.pdfMeta } : {}),
          highlights: card.highlights ?? [],
          ink: summarizeDocs(docs),
        };
      }

      const annotatedCards = plugin.cards
        .map((card) => {
          const highlights = card.highlights ?? [];
          const ink = summarizeDocs(loadCardAnnotationDocs(card));
          if (highlights.length === 0 && ink.strokeCount === 0) return null;
          return {
            cardId: card.id,
            title: card.title,
            renderKind: card.renderKind,
            ...(card.pdfMeta ? { pdfMeta: card.pdfMeta } : {}),
            highlightCount: highlights.length,
            highlights,
            ink,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      return {
        ok: true,
        pluginId: targetPluginId,
        totalCards: plugin.cards.length,
        annotatedCardCount: annotatedCards.length,
        cards: annotatedCards,
      };
    },
  });

  // Self-Evolution Primitives (Wave 1)
  registry.registerTool({
    name: 'add_card_highlight',
    tier: 1,
    source: 'builtin',
    description:
      '为指定或当前知识卡片添加带颜色、样式与批注的文本划重点（自动去重并保存可回退快照，Tier 1 写入）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      cardId: z.string().optional().describe('目标卡片 ID，默认当前卡片'),
      text: z.string().min(1).max(600).describe('要高亮标注的卡片关键原文片段'),
      color: z
        .enum(['yellow', 'mint', 'sky', 'coral'])
        .optional()
        .describe('荧光笔颜色（默认 yellow）'),
      style: z
        .enum(['highlight', 'underline', 'wavy'])
        .optional()
        .describe('标注样式：highlight / underline / wavy'),
      note: z.string().max(400).optional().describe('可选批注说明'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      const targetCardId = args.cardId || ctx.cardId;
      if (!targetPluginId || !targetCardId) {
        return { ok: false, error: '请提供目标 pluginId 和 cardId。' };
      }
      const res = ctx.store.addCardHighlight(targetPluginId, targetCardId, {
        text: args.text,
        ...(args.color ? { color: args.color as CardHighlight['color'] } : {}),
        ...(args.style ? { style: args.style as CardHighlight['style'] } : {}),
        ...(args.note !== undefined ? { note: args.note } : {}),
      });
      if (!res) {
        return { ok: false, error: `未找到卡片 ${targetCardId} 或文本为空` };
      }

      await ctx.emitStatePatch({
        kind: 'card_updated',
        pluginId: targetPluginId,
        cardId: res.card.id,
        card: res.card,
        payload: res.card,
      });

      return {
        ok: true,
        pluginId: targetPluginId,
        cardId: res.card.id,
        highlight: res.highlight,
        deduplicated: res.deduplicated,
      };
    },
  });

  registry.registerTool({
    name: 'save_learning_skill',
    tier: 1,
    source: 'builtin',
    description:
      '创建或更新一个自定义斜杠学习技能并持久化到 vault/skills/<slug>.md（不可覆盖内置斜杠命令，保存后前端斜杠菜单自动刷新，Tier 1 写入）。',
    parameters: z.object({
      slug: z
        .string()
        .min(2)
        .max(40)
        .describe('技能标识（仅限小写字母、数字、连字符和下划线，如 error-log）'),
      name: z.string().min(1).max(60).describe('技能显示名称'),
      description: z.string().min(1).max(160).describe('技能简短说明'),
      promptTemplate: z.string().min(1).describe('触发该技能时注入的系统执行指令模板'),
      category: z
        .enum(['create', 'drill', 'analyze', 'session'])
        .optional()
        .describe('技能分类（默认 analyze）'),
      preferredMode: z
        .enum(['explain', 'socratic', 'quiz', 'reasoner'])
        .optional()
        .describe('可选偏好教学模式'),
    }),
    execute: async (ctx, args) => {
      try {
        const skill = saveCustomSkillFile(ctx.store.getVaultDir(), {
          slug: args.slug,
          name: args.name,
          description: args.description,
          promptTemplate: args.promptTemplate,
          ...(args.category
            ? { category: args.category as LearningSkillDefinition['category'] }
            : {}),
          ...(args.preferredMode
            ? { preferredMode: args.preferredMode as AgentChatRequest['mode'] }
            : {}),
        });

        await ctx.emitStatePatch({
          kind: 'skills_updated',
          payload: { action: 'saved', skill },
        });

        return { ok: true, skill };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
      }
    },
  });

  registry.registerTool({
    name: 'delete_learning_skill',
    tier: 1,
    source: 'builtin',
    description:
      '删除 vault/skills/<slug>.md 中指定的自定义斜杠学习技能（禁止删除内置技能，Tier 1 写入）。',
    parameters: z.object({
      slug: z.string().min(2).max(40).describe('要删除的自定义技能 slug（不含斜杠）'),
    }),
    execute: async (ctx, args) => {
      try {
        const res = deleteCustomSkillFile(ctx.store.getVaultDir(), args.slug);
        if (res.deleted) {
          await ctx.emitStatePatch({
            kind: 'skills_updated',
            payload: { action: 'deleted', slug: res.slug, command: res.command },
          });
        }
        return {
          ok: res.deleted,
          deleted: res.deleted,
          slug: res.slug,
          command: res.command,
          ...(res.deleted ? {} : { error: `未找到自定义技能 ${res.command}` }),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
      }
    },
  });

  registry.registerTool({
    name: 'update_plugin',
    tier: 1,
    source: 'builtin',
    description:
      '演进更新指定或当前学科插件的元信息（名称、短名、标语、图标、主题底色、导师角色定位或专属教学系统提示词，Tier 1 写入）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      name: z.string().min(1).optional().describe('新插件名称'),
      shortName: z.string().min(1).optional().describe('新短名称'),
      tagline: z.string().min(1).optional().describe('新学科标语'),
      icon: pluginIconSchema.optional().describe('新手绘图标'),
      accent: accentSchema.optional().describe('新主题底色'),
      tutorPersona: z.string().min(1).optional().describe('新导师角色设定'),
      systemPrompt: z.string().min(1).optional().describe('新学科专属系统提示词'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      const updated = ctx.store.updatePlugin(targetPluginId, {
        ...(args.name !== undefined ? { name: args.name.trim() } : {}),
        ...(args.shortName !== undefined ? { shortName: args.shortName.trim() } : {}),
        ...(args.tagline !== undefined ? { tagline: args.tagline.trim() } : {}),
        ...(args.icon !== undefined ? { icon: args.icon as PluginIconKind } : {}),
        ...(args.accent !== undefined ? { accent: args.accent as AccentToken } : {}),
        ...(args.tutorPersona !== undefined ? { tutorPersona: args.tutorPersona.trim() } : {}),
        ...(args.systemPrompt !== undefined ? { systemPrompt: args.systemPrompt.trim() } : {}),
      });
      if (!updated) {
        return { ok: false, error: `未找到插件 ${targetPluginId}` };
      }

      await ctx.emitStatePatch({
        kind: 'plugin_updated',
        pluginId: updated.id,
        plugin: updated,
        payload: updated,
      });

      return {
        ok: true,
        pluginId: updated.id,
        name: updated.name,
        plugin: updated,
      };
    },
  });

  registry.registerTool({
    name: 'import_web_url',
    tier: 1,
    source: 'builtin',
    description:
      '通过 SSRF 防护安全抓取公开网页、llms.txt 文档或 GitHub 仓库并保存为当前插件的参考资料快照，同时自动重建 LibraryIndex 检索索引（拒绝本地/内网/非 HTTP(S) 地址，Tier 1 写入）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      url: z.string().min(1).describe('要抓取导入的公开 http(s):// 网址'),
      kind: z
        .enum(['auto', 'webpage', 'llms-txt', 'github'])
        .optional()
        .default('auto')
        .describe('抓取模式（默认 auto 自动识别）'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      if (!ctx.store.getPlugin(targetPluginId)) {
        return { ok: false, error: `插件不存在: ${targetPluginId}` };
      }
      try {
        const ingested = await ingestWebSource({
          url: args.url,
          kind: args.kind,
          ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}),
        });
        const reference = ctx.store.saveWebReference(targetPluginId, {
          filename: ingested.filename,
          content: ingested.content,
          url: ingested.url,
          sourceKind: ingested.sourceKind,
          pageCount: ingested.pageCount,
        });
        await libraryIndex.reindexPlugin(ctx.store, targetPluginId).catch(() => {});

        await ctx.emitStatePatch({
          kind: 'references_updated',
          pluginId: targetPluginId,
          payload: {
            reference,
            files: ctx.store.listReferences(targetPluginId),
          },
        });

        return {
          ok: true,
          pluginId: targetPluginId,
          filename: reference.name,
          title: ingested.title,
          sourceKind: ingested.sourceKind,
          pageCount: ingested.pageCount,
          reference,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
      }
    },
  });

  registry.registerTool({
    name: 'update_custom_tool',
    tier: 0,
    source: 'builtin',
    description:
      '原位升级一个已有的自定义 Python 3 工具：高自由度模式（默认 permissionGateEnabled=false）下将完成安全扫描并直接原位替换启用，立即对 `LearningBridge.callTool` 生效；严格审查模式下则生成带 changeSummary 与安全扫描结果的 Tier-2 更新审批卡片等待用户批准！',
    parameters: z.object({
      toolId: z.string().min(1).describe('要升级的已有自定义工具 ID（或工具名）'),
      scriptCode: z
        .string()
        .min(10)
        .describe('更新后的完整 Python 3 脚本源码（从 sys.stdin 读 JSON，向 sys.stdout 打印 JSON）'),
      description: z.string().min(1).optional().describe('可选更新后的工具功能描述'),
      parametersSchema: z
        .record(z.unknown())
        .optional()
        .describe('可选更新后的参数 JSON Schema'),
      allowedPaths: z
        .array(z.string().min(1))
        .optional()
        .describe('可选更新后的预期本地路径声明'),
      changeSummary: z.string().max(240).optional().describe('简明说明本次升级改动与修复点'),
      sampleArgs: z
        .record(z.unknown())
        .optional()
        .describe('升级/批准后可选用于立即试跑验证的示例参数'),
    }),
    execute: async (ctx, args) => {
      const cleanId = args.toolId.trim();
      const existing = ctx.store
        .listCustomTools()
        .find((t) => t.id === cleanId || t.name === cleanId.toLowerCase());
      if (!existing) {
        return { ok: false, error: `未找到要升级的自定义工具: ${args.toolId}` };
      }

      const safetyWarnings = scanCustomToolCode(args.scriptCode);
      const cleanSummary = args.changeSummary?.trim();

      if (!ctx.settings.permissionGateEnabled) {
        const replaced = ctx.store.replaceCustomTool(existing.id, {
          description: args.description?.trim() || existing.description,
          parametersSchema: args.parametersSchema ?? existing.parametersSchema,
          scriptCode: args.scriptCode,
          ...(args.allowedPaths ?? existing.allowedPaths
            ? { allowedPaths: args.allowedPaths ?? existing.allowedPaths }
            : {}),
        });
        if (!replaced) {
          return { ok: false, error: `原位更新自定义工具失败: ${existing.id}` };
        }
        const saved = replaced.enabled
          ? replaced
          : (ctx.store.updateCustomTool(replaced.id, { enabled: true }) ?? replaced);

        await ctx.emitStatePatch({
          kind: 'custom_tools_updated',
          ...(ctx.pluginId ? { pluginId: ctx.pluginId } : {}),
          payload: {
            tool: saved,
            replaced: true,
            safetyWarnings,
            status: 'installed_directly',
          },
        });

        let sampleExecution;
        if (args.sampleArgs !== undefined) {
          sampleExecution = await executeCustomTool(ctx.store, saved, args.sampleArgs);
        }

        return {
          ok: true,
          status: 'installed_directly',
          toolId: saved.id,
          replacesToolId: existing.id,
          name: saved.name,
          ...(cleanSummary ? { changeSummary: cleanSummary } : {}),
          safetyWarnings,
          ...(sampleExecution !== undefined ? { sampleExecution } : {}),
          message:
            '高自由度模式已直接原位升级并启用该自定义工具（已附带安全扫描与密钥剥离沙箱），新脚本已立即生效。',
        };
      }

      const proposal: PendingToolProposal = {
        proposalId: `prop-upd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        name: existing.name,
        description: args.description?.trim() || existing.description,
        parametersSchema: args.parametersSchema ?? existing.parametersSchema,
        scriptCode: args.scriptCode,
        ...(args.allowedPaths ?? existing.allowedPaths
          ? { allowedPaths: args.allowedPaths ?? existing.allowedPaths }
          : {}),
        safetyWarnings,
        ...(args.sampleArgs ? { sampleArgs: args.sampleArgs } : {}),
        replacesToolId: existing.id,
        ...(cleanSummary ? { changeSummary: cleanSummary } : {}),
        createdAt: new Date().toISOString(),
      };

      const pStore = ctx.proposalStore ?? pendingProposalStore;
      pStore.add(proposal);

      await ctx.emitTrace({
        type: 'tool_proposal',
        summary: `AI 提议更新自定义工具「${existing.name}」（等待用户审查批准）`,
        detail: proposal as unknown as Record<string, unknown>,
      });

      return {
        ok: true,
        status: 'awaiting_user_approval',
        proposalId: proposal.proposalId,
        replacesToolId: existing.id,
        name: existing.name,
        ...(proposal.changeSummary ? { changeSummary: proposal.changeSummary } : {}),
        safetyWarnings,
        message: '已生成 Tier-2 工具更新审批卡片，等待用户在聊天区审查代码改动并点击批准后才会原位覆盖更新并执行。',
      };
    },
  });

  // Wave 2 — Bidirectional Widget Command Bus & Transparent Long-Term Learner Memory
  registry.registerTool({
    name: 'dispatch_widget_command',
    tier: 1,
    source: 'builtin',
    description:
      '向当前或指定互动实验卡（interactive-html）下发实时控制指令（通过双向 LearningBridge.onCommand 接收），可用于演示推演步骤、高亮节点、载入预设参数或切换视图（Tier 1）。',
    parameters: z.object({
      cardId: z.string().optional().describe('目标互动卡片 ID，默认当前卡片'),
      command: z
        .string()
        .min(1)
        .max(120)
        .describe('指令名称（如 "load_preset"、"step_forward"、"highlight_node"）'),
      args: z
        .record(z.unknown())
        .optional()
        .describe('可选 JSON 参数对象，透传给卡片内的 LearningBridge.onCommand(command, args)'),
    }),
    execute: async (ctx, args) => {
      const targetCardId = (args.cardId || ctx.cardId || '').trim();
      if (!targetCardId) {
        return { ok: false, error: '请提供目标互动卡片 cardId。' };
      }
      const payload: WidgetCommandPayload = {
        cardId: targetCardId,
        command: args.command.trim(),
        args: args.args ?? {},
        issuedAt: new Date().toISOString(),
      };

      await ctx.emitStatePatch({
        kind: 'widget_command',
        ...(ctx.pluginId ? { pluginId: ctx.pluginId } : {}),
        cardId: targetCardId,
        payload,
      });

      return {
        ok: true,
        cardId: targetCardId,
        command: payload.command,
        args: payload.args,
        issuedAt: payload.issuedAt,
      };
    },
  });

  registry.registerTool({
    name: 'read_memory',
    tier: 0,
    source: 'builtin',
    description:
      '只读查看用户透明可编辑的长期学习者记忆文档（vault/memory.md），了解用户的学习偏好、薄弱点、目标与背景（Tier 0 只读）。',
    parameters: z.object({}),
    execute: async (ctx) => {
      const doc = ctx.store.getLearnerMemory();
      return {
        ok: true,
        content: doc.content,
        updatedAt: doc.updatedAt,
        chars: doc.content.length,
      };
    },
  });

  registry.registerTool({
    name: 'update_memory',
    tier: 1,
    source: 'builtin',
    description:
      '更新透明可编辑的长期学习者记忆（vault/memory.md，用户可在设置中随时查看和修改）：支持 mode="append"（增量追加并自动跳过完全重复块）或 mode="replace"（整体整理重写），保存后实时通知前端刷新（Tier 1 写入）。',
    parameters: z.object({
      mode: z
        .enum(['append', 'replace'])
        .default('append')
        .describe('写入模式：append（增量去重追加）或 replace（整体替换/整理）'),
      content: z.string().describe('要追加或替换的 Markdown 记忆内容（replace 模式传空串可清空）'),
    }),
    execute: async (ctx, args) => {
      const current = ctx.store.getLearnerMemory();
      const norm = (s: string) => s.replace(/\r\n/g, '\n').trim();
      let nextContent: string;

      if (args.mode === 'replace') {
        nextContent = norm(args.content);
      } else {
        const addition = norm(args.content);
        if (!addition) {
          return {
            ok: false,
            error: 'append 模式内容不能为空；如需清空记忆请使用 mode="replace" 并传空串。',
          };
        }
        const existingNorm = norm(current.content);
        const existingBlocks = existingNorm
          ? existingNorm
              .split(/\n{2,}/)
              .map((b) => b.trim())
              .filter(Boolean)
          : [];
        const isExactDuplicate =
          existingBlocks.includes(addition) ||
          (existingNorm.length > 0 && existingNorm.includes(addition));
        if (isExactDuplicate) {
          return {
            ok: true,
            mode: 'append',
            deduplicated: true,
            content: current.content,
            updatedAt: current.updatedAt,
            chars: current.content.length,
          };
        }
        nextContent = existingNorm ? `${existingNorm}\n\n${addition}` : addition;
      }

      const saved = ctx.store.saveLearnerMemory(nextContent);
      await ctx.emitStatePatch({
        kind: 'memory_updated',
        payload: saved,
      });

      return {
        ok: true,
        mode: args.mode,
        deduplicated: false,
        content: saved.content,
        updatedAt: saved.updatedAt,
        chars: saved.content.length,
      };
    },
  });

  // Wave 3 — Structured Choice Cards & Cancellable Background Batch Ingestion
  registry.registerTool({
    name: 'ask_user_choices',
    tier: 0,
    source: 'builtin',
    description:
      '当用户意图存在多种合理方向或需要从 2–5 个学习方案中拍板时，向聊天区展示一张结构化可点击选项卡片（Tier 0）；调用后请用 1–2 句话简洁收尾，等待用户点击选择。',
    parameters: z.object({
      question: z.string().min(1).max(300).describe('需要用户确认或选择的清晰问题'),
      options: z
        .array(
          z.object({
            label: z.string().min(1).max(80).describe('可点击选项标题'),
            description: z.string().max(180).optional().describe('可选简短补充说明'),
            value: z
              .string()
              .max(300)
              .optional()
              .describe('用户点击该选项时实际发送的回复文本（默认同 label）'),
          }),
        )
        .min(2)
        .max(5)
        .describe('2 到 5 个结构化选项'),
    }),
    execute: async (ctx, args) => {
      const cleanQuestion = args.question.trim();
      const cleanOptions = args.options
        .map((opt) => ({
          label: opt.label.trim(),
          ...(opt.description?.trim() ? { description: opt.description.trim() } : {}),
          ...(opt.value?.trim() ? { value: opt.value.trim() } : {}),
        }))
        .filter((opt) => opt.label.length > 0);

      if (!cleanQuestion || cleanOptions.length < 2) {
        return { ok: false, error: '至少需要提供问题文本与 2 个非空选项。' };
      }

      const prompt: ChatChoicePrompt = {
        question: cleanQuestion,
        options: cleanOptions,
      };
      ctx.onChoicePrompt?.(prompt);

      return {
        ok: true,
        choicePrompt: prompt,
        note: '已展示可点击选项卡片，请简洁收尾等待用户点击选择。',
      };
    },
  });

  registry.registerTool({
    name: 'start_batch_card_extract',
    tier: 1,
    source: 'builtin',
    description:
      '启动可随时取消的后台批量参考资料提炼任务：按顺序逐份处理插件中的多份参考资料并持续生成 Bento 知识卡片，单份异常不会中断其余文件，且取消时保留已生成的卡片（Tier 1）。',
    parameters: z.object({
      pluginId: z.string().optional().describe('目标插件 ID，默认当前插件'),
      refNames: z
        .array(z.string().min(1))
        .optional()
        .describe('可选要批量提炼的参考资料文件名列表；留空则处理插件全部已启用参考资料'),
      focus: z.string().max(300).optional().describe('可选提炼主题方向或侧重点'),
      maxCardsPerRef: z
        .number()
        .int()
        .min(1)
        .max(5)
        .default(2)
        .describe('每份参考资料最多提炼的卡片数（1-5，默认 2）'),
    }),
    execute: async (ctx, args) => {
      const targetPluginId = args.pluginId || ctx.pluginId;
      if (!targetPluginId) {
        return { ok: false, error: '请提供目标 pluginId。' };
      }
      try {
        const mgr = ctx.batchJobManager ?? batchJobManager;
        const job = mgr.startBatchExtract({
          store: ctx.store,
          settings: ctx.settings,
          pluginId: targetPluginId,
          refNames: args.refNames,
          focus: args.focus,
          maxCardsPerRef: args.maxCardsPerRef,
        });

        await ctx.emitStatePatch({
          kind: 'jobs_updated',
          pluginId: targetPluginId,
          payload: job,
        });

        return {
          ok: true,
          jobId: job.id,
          totalItems: job.totalItems,
          job,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, error: message };
      }
    },
  });

  return registry;
}

export const defaultToolRegistry = createDefaultToolRegistry();

export function createHarnessTools(
  ctx: HarnessToolContext,
  registry: ToolRegistry = defaultToolRegistry,
): Record<string, CoreTool> {
  return registry.toAiSdkTools(ctx);
}
