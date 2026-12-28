import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { McpServerConfig, McpServerStatus } from '@learning-os/shared';
import type { VaultStore } from '../vault/store.js';

export interface McpDiscoveredTool {
  serverId: string;
  serverName: string;
  name: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpToolCallResult {
  ok: boolean;
  text: string;
  content?: unknown;
  isError?: boolean;
  error?: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingRpcRequest {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface McpServerRuntime {
  config: McpServerConfig;
  connected: boolean;
  initialized: boolean;
  tools: McpDiscoveredTool[];
  lastError?: string;
  httpSessionId?: string;
  child?: ChildProcessWithoutNullStreams;
  stdoutBuffer: string;
  stderrTail: string;
  nextRpcId: number;
  pending: Map<number, PendingRpcRequest>;
}

const MCP_REQUEST_TIMEOUT_MS = 15_000;
const MCP_PROTOCOL_VERSION = '2024-11-05';

const SECRET_ENV_KEY_RE =
  /^(?:oc_api|OC_API|MARKLOOP_.*)$|(?:API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_?KEY|CREDENTIAL|AUTH_?HEADER)/i;

function sanitizeIdentifier(raw: string, fallback: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

/**
 * Produces a deterministic, model-safe tool name `mcp__<serverId>__<toolName>` (<= 64 chars).
 */
export function makeMcpQualifiedToolName(serverId: string, toolName: string): string {
  const safeServer = sanitizeIdentifier(serverId, 'srv').slice(0, 20);
  const safeTool = sanitizeIdentifier(toolName, 'tool').slice(0, 36);
  return `mcp__${safeServer}__${safeTool}`;
}

/**
 * Builds a sanitized environment for stdio MCP child processes.
 * Explicitly strips `oc_api`, `OC_API`, all `*API_KEY*` / `*SECRET*` / `*TOKEN*` / `*PASSWORD*`
 * and `MARKLOOP_*` variables so MarkLoop credentials can never leak to external MCP servers.
 */
export function buildSafeMcpStdioEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const safeEnv: NodeJS.ProcessEnv = {
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (SECRET_ENV_KEY_RE.test(key)) continue;
    safeEnv[key] = value;
  }
  return safeEnv;
}

function parseSseJsonRpcResponse(rawText: string, expectedId: number): JsonRpcResponse | null {
  const blocks = rawText.replace(/\r\n/g, '\n').split('\n\n');
  let fallbackParsed: JsonRpcResponse | null = null;
  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    try {
      const parsed = JSON.parse(dataLines.join('\n')) as JsonRpcResponse;
      if (parsed && typeof parsed === 'object') {
        if (parsed.id === expectedId) return parsed;
        fallbackParsed = parsed;
      }
    } catch {
      // Ignore non-JSON SSE keepalive/comment frames
    }
  }
  return fallbackParsed;
}

function extractMcpTextContent(result: unknown): { text: string; content?: unknown; isError: boolean } {
  if (!result || typeof result !== 'object') {
    return { text: String(result ?? ''), isError: false };
  }
  const obj = result as { content?: unknown; isError?: unknown; structuredContent?: unknown };
  const isError = obj.isError === true;

  if (Array.isArray(obj.content)) {
    const textParts: string[] = [];
    for (const item of obj.content) {
      if (!item || typeof item !== 'object') continue;
      const part = item as { type?: unknown; text?: unknown };
      if (part.type === 'text' && typeof part.text === 'string') {
        textParts.push(part.text);
      } else {
        textParts.push(JSON.stringify(item));
      }
    }
    return {
      text: textParts.join('\n').trim() || JSON.stringify(obj.content),
      content: obj.content,
      isError,
    };
  }

  if (obj.structuredContent !== undefined) {
    return {
      text: JSON.stringify(obj.structuredContent),
      content: obj.structuredContent,
      isError,
    };
  }

  return { text: JSON.stringify(result), content: result, isError };
}

function parseToolsListResult(
  config: McpServerConfig,
  rawResult: unknown,
): McpDiscoveredTool[] {
  const toolsArray =
    rawResult &&
    typeof rawResult === 'object' &&
    Array.isArray((rawResult as { tools?: unknown }).tools)
      ? ((rawResult as { tools: unknown[] }).tools)
      : [];

  const seenQualified = new Set<string>();
  const discovered: McpDiscoveredTool[] = [];

  for (const item of toolsArray) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;

    let qualifiedName = makeMcpQualifiedToolName(config.id, name);
    let suffix = 2;
    while (seenQualified.has(qualifiedName)) {
      qualifiedName = `${makeMcpQualifiedToolName(config.id, name).slice(0, 60)}_${suffix++}`;
    }
    seenQualified.add(qualifiedName);

    const description =
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim()
        : `MCP 工具 ${name} (${config.name})`;
    const inputSchema =
      obj.inputSchema && typeof obj.inputSchema === 'object'
        ? (obj.inputSchema as Record<string, unknown>)
        : { type: 'object', properties: {} };

    discovered.push({
      serverId: config.id,
      serverName: config.name,
      name,
      qualifiedName,
      description,
      inputSchema,
    });
  }

  return discovered;
}

/**
 * Standard JSON-RPC 2.0 MCP Client Manager supporting both `http` and `stdio` transports.
 * Manages connection lifecycle, `initialize` -> `tools/list` -> `tools/call`, secret-stripped
 * stdio child environments, and clean teardown via `closeAll()`.
 */
export class McpClientManager {
  private readonly runtimes = new Map<string, McpServerRuntime>();
  private readonly fetchImpl: typeof fetch;

  constructor(options?: { fetchImpl?: typeof fetch }) {
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  private getOrCreateRuntime(config: McpServerConfig): McpServerRuntime {
    const existing = this.runtimes.get(config.id);
    if (existing) {
      existing.config = config;
      return existing;
    }
    const created: McpServerRuntime = {
      config,
      connected: false,
      initialized: false,
      tools: [],
      stdoutBuffer: '',
      stderrTail: '',
      nextRpcId: 1,
      pending: new Map(),
    };
    this.runtimes.set(config.id, created);
    return created;
  }

  private rejectAllPending(rt: McpServerRuntime, reason: string): void {
    for (const [id, req] of rt.pending.entries()) {
      clearTimeout(req.timer);
      req.reject(new Error(reason));
      rt.pending.delete(id);
    }
  }

  private async terminateChild(rt: McpServerRuntime): Promise<void> {
    const child = rt.child;
    rt.child = undefined;
    rt.initialized = false;
    rt.stdoutBuffer = '';
    if (!child) return;
    try {
      child.stdin.end();
    } catch {
      // ignore
    }
    try {
      if (!child.killed && child.exitCode === null) {
        if (process.platform === 'win32' && typeof child.pid === 'number' && child.pid > 0) {
          const pid = child.pid;
          await new Promise<void>((resolve) => {
            execFile(
              'taskkill',
              ['/PID', String(pid), '/T', '/F'],
              { windowsHide: true, timeout: 3000 },
              (err) => {
                if (err) {
                  try {
                    if (!child.killed && child.exitCode === null) {
                      child.kill();
                    }
                  } catch {
                    // ignore
                  }
                }
                resolve();
              },
            );
          });
          return;
        }
        child.kill('SIGTERM');
        setTimeout(() => {
          try {
            if (!child.killed && child.exitCode === null) {
              child.kill('SIGKILL');
            }
          } catch {
            // ignore
          }
        }, 1200).unref?.();
      }
    } catch {
      // ignore
    }
  }

  private ensureStdioChild(rt: McpServerRuntime): ChildProcessWithoutNullStreams {
    if (rt.child && !rt.child.killed && rt.child.exitCode === null) {
      return rt.child;
    }

    const command = rt.config.command?.trim();
    if (!command) {
      throw new Error(`MCP 服务「${rt.config.name}」缺少 stdio 启动命令 (command)`);
    }

    const child = spawn(command, rt.config.args ?? [], {
      env: buildSafeMcpStdioEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    rt.child = child;
    rt.stdoutBuffer = '';
    rt.stderrTail = '';
    rt.initialized = false;

    child.stdout.on('data', (chunk: Buffer) => {
      rt.stdoutBuffer += chunk.toString('utf8');
      this.drainStdioBuffer(rt);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      rt.stderrTail = (rt.stderrTail + chunk.toString('utf8')).slice(-2000);
    });

    child.on('error', (err) => {
      rt.connected = false;
      rt.lastError = err.message;
      this.rejectAllPending(rt, `MCP stdio 进程启动失败: ${err.message}`);
    });

    child.on('close', (code) => {
      if (rt.child === child) {
        rt.child = undefined;
        rt.connected = false;
        rt.initialized = false;
      }
      this.rejectAllPending(
        rt,
        `MCP stdio 进程已退出 (code=${String(code)})${rt.stderrTail ? `: ${rt.stderrTail.trim().slice(-200)}` : ''}`,
      );
    });

    return child;
  }

  private drainStdioBuffer(rt: McpServerRuntime): void {
    // Support standard newline-delimited JSON-RPC frames
    while (true) {
      const nlIdx = rt.stdoutBuffer.indexOf('\n');
      if (nlIdx === -1) break;
      const line = rt.stdoutBuffer.slice(0, nlIdx).trim();
      rt.stdoutBuffer = rt.stdoutBuffer.slice(nlIdx + 1);
      if (!line) continue;
      if (line.startsWith('Content-Length:')) continue;

      let parsed: JsonRpcResponse;
      try {
        parsed = JSON.parse(line) as JsonRpcResponse;
      } catch {
        continue;
      }
      if (typeof parsed.id === 'number') {
        const pending = rt.pending.get(parsed.id);
        if (pending) {
          clearTimeout(pending.timer);
          rt.pending.delete(parsed.id);
          if (parsed.error) {
            pending.reject(
              new Error(parsed.error.message || `MCP RPC error ${String(parsed.error.code ?? '')}`),
            );
          } else {
            pending.resolve(parsed.result);
          }
        }
      }
    }
  }

  private async sendRpc(
    rt: McpServerRuntime,
    method: string,
    params?: Record<string, unknown>,
    isNotification = false,
  ): Promise<unknown> {
    if (rt.config.transport === 'http') {
      return this.sendHttpRpc(rt, method, params, isNotification);
    }
    return this.sendStdioRpc(rt, method, params, isNotification);
  }

  private async sendHttpRpc(
    rt: McpServerRuntime,
    method: string,
    params?: Record<string, unknown>,
    isNotification = false,
  ): Promise<unknown> {
    const url = rt.config.url?.trim();
    if (!url) {
      throw new Error(`MCP 服务「${rt.config.name}」缺少 HTTP 地址 (url)`);
    }

    const rpcId = isNotification ? undefined : rt.nextRpcId++;
    const payload = isNotification
      ? { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }
      : { jsonrpc: '2.0', id: rpcId, method, ...(params !== undefined ? { params } : {}) };

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(rt.config.headers ?? {}),
    };
    if (rt.httpSessionId) {
      headers['Mcp-Session-Id'] = rt.httpSessionId;
    }

    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(MCP_REQUEST_TIMEOUT_MS),
    });

    const sessionHeader = res.headers.get('mcp-session-id');
    if (sessionHeader) {
      rt.httpSessionId = sessionHeader;
    }

    if (isNotification) {
      return undefined;
    }

    const rawText = await res.text();
    if (!res.ok) {
      throw new Error(`MCP HTTP ${res.status}: ${rawText.slice(0, 200) || res.statusText}`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    let parsed: JsonRpcResponse | null = null;
    if (contentType.includes('text/event-stream')) {
      parsed = parseSseJsonRpcResponse(rawText, rpcId!);
    } else if (rawText.trim()) {
      parsed = JSON.parse(rawText) as JsonRpcResponse;
    }

    if (!parsed) {
      throw new Error('MCP HTTP 响应为空或无法解析 JSON-RPC');
    }
    if (parsed.error) {
      throw new Error(parsed.error.message || `MCP RPC error ${String(parsed.error.code ?? '')}`);
    }
    return parsed.result;
  }

  private async sendStdioRpc(
    rt: McpServerRuntime,
    method: string,
    params?: Record<string, unknown>,
    isNotification = false,
  ): Promise<unknown> {
    const child = this.ensureStdioChild(rt);
    if (isNotification) {
      const notif = JSON.stringify({
        jsonrpc: '2.0',
        method,
        ...(params !== undefined ? { params } : {}),
      });
      child.stdin.write(`${notif}\n`, 'utf8');
      return undefined;
    }

    const rpcId = rt.nextRpcId++;
    const line = JSON.stringify({
      jsonrpc: '2.0',
      id: rpcId,
      method,
      ...(params !== undefined ? { params } : {}),
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        rt.pending.delete(rpcId);
        reject(new Error(`MCP stdio 请求超时 (${method}, >${MCP_REQUEST_TIMEOUT_MS / 1000}s)`));
      }, MCP_REQUEST_TIMEOUT_MS);

      rt.pending.set(rpcId, { resolve, reject, timer });
      try {
        child.stdin.write(`${line}\n`, 'utf8');
      } catch (err) {
        clearTimeout(timer);
        rt.pending.delete(rpcId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private toStatus(config: McpServerConfig, rt?: McpServerRuntime): McpServerStatus {
    return {
      id: config.id,
      name: config.name,
      enabled: config.enabled,
      connected: Boolean(config.enabled && rt?.connected),
      toolCount: config.enabled && rt?.connected ? rt.tools.length : 0,
      tools:
        config.enabled && rt?.connected
          ? rt.tools.map((t) => ({ name: t.name, description: t.description }))
          : [],
      ...(rt?.lastError ? { lastError: rt.lastError } : {}),
    };
  }

  /**
   * Connects (or refreshes) an MCP server via `initialize` -> `notifications/initialized` -> `tools/list`.
   * Fail-soft: never throws, always returns a clean `McpServerStatus` with `lastError` if unreachable.
   */
  async connectOrRefresh(config: McpServerConfig): Promise<McpServerStatus> {
    if (!config.enabled) {
      await this.disconnectServer(config.id);
      return this.toStatus(config, undefined);
    }

    const existing = this.runtimes.get(config.id);
    if (existing && existing.config.transport === 'stdio') {
      // Restart stdio child on explicit refresh in case command/args changed
      this.rejectAllPending(existing, 'MCP server refreshing');
      await this.terminateChild(existing);
    }

    const rt = this.getOrCreateRuntime(config);
    rt.lastError = undefined;
    rt.httpSessionId = undefined;

    try {
      await this.sendRpc(rt, 'initialize', {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'markloop', version: '0.1.0' },
      });
      rt.initialized = true;

      // Best-effort MCP initialized notification (some simple servers omit notification handlers)
      try {
        await this.sendRpc(rt, 'notifications/initialized', {}, true);
      } catch {
        // Ignore notification rejection
      }

      const listResult = await this.sendRpc(rt, 'tools/list', {});
      rt.tools = parseToolsListResult(config, listResult);
      rt.connected = true;
      rt.lastError = undefined;
    } catch (err) {
      rt.connected = false;
      rt.tools = [];
      rt.lastError = err instanceof Error ? err.message : String(err);
      if (rt.config.transport === 'stdio') {
        await this.terminateChild(rt);
      }
    }

    return this.toStatus(config, rt);
  }

  /**
   * Synchronizes live MCP runtimes against persisted store configs.
   * Connects newly enabled servers (skipping already-connected ones) and disconnects disabled/deleted servers.
   */
  async syncFromStore(store: VaultStore): Promise<McpServerStatus[]> {
    const configs = store.listMcpServers();
    const activeIds = new Set(configs.map((c) => c.id));

    for (const [id] of this.runtimes.entries()) {
      if (!activeIds.has(id)) {
        await this.disconnectServer(id);
      }
    }

    const statuses: McpServerStatus[] = [];
    for (const cfg of configs) {
      if (!cfg.enabled) {
        await this.disconnectServer(cfg.id);
        statuses.push(this.toStatus(cfg, undefined));
        continue;
      }
      const rt = this.runtimes.get(cfg.id);
      if (rt && rt.connected) {
        rt.config = cfg;
        statuses.push(this.toStatus(cfg, rt));
      } else {
        statuses.push(await this.connectOrRefresh(cfg));
      }
    }

    return statuses;
  }

  async disconnectServer(serverId: string): Promise<void> {
    const rt = this.runtimes.get(serverId);
    if (!rt) return;
    this.rejectAllPending(rt, 'MCP server disconnected');
    await this.terminateChild(rt);
    rt.connected = false;
    rt.tools = [];
    this.runtimes.delete(serverId);
  }

  getStatuses(configs: McpServerConfig[]): McpServerStatus[] {
    return configs.map((cfg) => this.toStatus(cfg, this.runtimes.get(cfg.id)));
  }

  getDiscoveredTools(configs?: McpServerConfig[]): McpDiscoveredTool[] {
    if (configs) {
      const enabledIds = new Set(configs.filter((c) => c.enabled).map((c) => c.id));
      const list: McpDiscoveredTool[] = [];
      for (const id of enabledIds) {
        const rt = this.runtimes.get(id);
        if (rt && rt.connected) {
          list.push(...rt.tools);
        }
      }
      return list;
    }

    const list: McpDiscoveredTool[] = [];
    for (const rt of this.runtimes.values()) {
      if (rt.config.enabled && rt.connected) {
        list.push(...rt.tools);
      }
    }
    return list;
  }

  async callTool(
    serverId: string,
    toolName: string,
    args: Record<string, unknown> = {},
    fallbackConfig?: McpServerConfig,
  ): Promise<McpToolCallResult> {
    let rt = this.runtimes.get(serverId);
    if ((!rt || !rt.connected) && fallbackConfig?.enabled) {
      const status = await this.connectOrRefresh(fallbackConfig);
      if (!status.connected) {
        return {
          ok: false,
          text: '',
          error: status.lastError || `MCP 服务 ${fallbackConfig.name} 未连接`,
        };
      }
      rt = this.runtimes.get(serverId);
    }

    if (!rt || !rt.connected) {
      return {
        ok: false,
        text: '',
        error: `MCP 服务 ${serverId} 当前未连接`,
      };
    }

    try {
      const raw = await this.sendRpc(rt, 'tools/call', {
        name: toolName,
        arguments: args ?? {},
      });
      const extracted = extractMcpTextContent(raw);
      return {
        ok: !extracted.isError,
        text: extracted.text,
        content: extracted.content,
        isError: extracted.isError,
        ...(extracted.isError ? { error: extracted.text || 'MCP 工具返回错误' } : {}),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      rt.lastError = message;
      return {
        ok: false,
        text: '',
        error: `MCP 工具调用失败 (${toolName}): ${message}`,
      };
    }
  }

  async closeAll(): Promise<void> {
    const ids = Array.from(this.runtimes.keys());
    for (const id of ids) {
      await this.disconnectServer(id);
    }
  }
}

export const defaultMcpClientManager = new McpClientManager();
