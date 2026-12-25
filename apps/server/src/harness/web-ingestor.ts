import dns from 'node:dns';
import net from 'node:net';

export type WebSourceKind = 'webpage' | 'llms-txt' | 'github';

export interface IngestWebSourceInput {
  url: string;
  kind?: 'auto' | WebSourceKind;
  fetchImpl?: typeof fetch;
}

export interface IngestedWebSource {
  filename: string;
  title: string;
  content: string;
  url: string;
  sourceKind: WebSourceKind;
  pageCount: number;
}

const USER_AGENT = 'MarkLoop/1.0 (Local Personal Study Library)';
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_SNAPSHOT_CHARS = 180_000;
const MAX_REDIRECT_HOPS = 5;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // Reject integer / hex obfuscated IP literals (e.g. 2130706433 or 0x7f000001)
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    return isPrivateIpv4(host);
  }
  if (ipVersion === 6) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return true;
    const mappedV4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
    if (mappedV4) {
      return isPrivateIpv4(mappedV4[1]);
    }
  }

  return false;
}

/**
 * SSRF-safe public HTTP(S) URL validator.
 * Rejects non-HTTP(S) protocols, loopback, link-local, and RFC1918 private network addresses.
 */
export function validatePublicHttpUrl(rawUrl: string): URL {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('URL 不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`无效的 URL: ${trimmed}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`仅支持 http/https 网址，已拒绝协议: ${parsed.protocol}`);
  }
  if (isBlockedHostname(parsed.hostname)) {
    throw new Error(`安全拦截（SSRF 防护）：禁止抓取本机或局域网私有地址 (${parsed.hostname})`);
  }
  return parsed;
}

export function detectWebSourceKind(
  url: URL,
  requestedKind?: 'auto' | WebSourceKind,
): WebSourceKind {
  if (requestedKind && requestedKind !== 'auto') {
    return requestedKind;
  }
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname.toLowerCase();

  if (pathname.endsWith('/llms.txt') || pathname.endsWith('/llms-full.txt') || pathname === '/llms.txt' || pathname === '/llms-full.txt') {
    return 'llms-txt';
  }
  if (host === 'github.com' || host === 'www.github.com') {
    const segs = url.pathname.split('/').filter(Boolean);
    if (segs.length >= 2) {
      return 'github';
    }
  }
  return 'webpage';
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    });
}

/**
 * Strips scripts, styles, navs, footers, SVGs and converts HTML into clean readable Markdown.
 */
export function extractCleanHtmlToMarkdown(
  html: string,
  sourceUrl: string,
): { title: string; markdown: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title =
    decodeHtmlEntities(titleMatch ? titleMatch[1] : '')
      .replace(/\s+/g, ' ')
      .trim() || new URL(sourceUrl).hostname;

  let body = html;
  const mainMatch = /<(?:main|article)[^>]*>([\s\S]*?)<\/(?:main|article)>/i.exec(html);
  if (mainMatch && mainMatch[1].length > 300) {
    body = mainMatch[1];
  } else {
    const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
    if (bodyMatch) body = bodyMatch[1];
  }

  // Remove noisy non-content elements
  body = body
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '\n')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '\n')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '\n')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '\n')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, '');

  // Preserve code blocks
  body = body.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_m, inner: string) => {
    const code = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
    return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
  });

  // Headings
  for (let level = 1; level <= 4; level++) {
    const re = new RegExp(`<h${level}[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi');
    body = body.replace(re, (_m, inner: string) => {
      const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      return clean ? `\n\n${'#'.repeat(level)} ${clean}\n\n` : '\n';
    });
  }

  // List items & tables & block separators
  body = body
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
      const clean = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim();
      return clean ? `\n- ${clean}` : '';
    })
    .replace(/<\/?(?:p|div|section|br|hr|tr|blockquote|dt|dd)[^>]*>/gi, '\n')
    .replace(/<\/?(?:td|th)[^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, '');

  body = decodeHtmlEntities(body);

  const lines = body
    .split('\n')
    .map((ln) => ln.replace(/[ \t]+/g, ' ').trim());

  const compact: string[] = [];
  let prevBlank = false;
  for (const ln of lines) {
    if (!ln) {
      if (!prevBlank && compact.length > 0) {
        compact.push('');
      }
      prevBlank = true;
    } else {
      compact.push(ln);
      prevBlank = false;
    }
  }

  const markdown = compact.join('\n').trim();
  return { title, markdown };
}

function slugifyFilename(prefix: string, raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  return `${prefix}-${cleaned || 'source'}.md`;
}

async function assertPublicHostDns(url: URL): Promise<void> {
  const host = url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host) !== 0) {
    if (isBlockedHostname(host)) {
      throw new Error(`安全拦截（SSRF 防护）：禁止访问私有 IP 地址 (${host})`);
    }
    return;
  }
  try {
    const records = await dns.promises.lookup(host, { all: true });
    for (const rec of records) {
      if (isBlockedHostname(rec.address)) {
        throw new Error(
          `安全拦截（SSRF DNS 防护）：域名 ${host} 解析到内网地址 (${rec.address})`,
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('SSRF')) {
      throw err;
    }
    // Let fetch surface DNS resolution errors naturally if lookup fails transiently
  }
}

async function readBoundedResponseText(res: Response): Promise<string> {
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    const clipped = buf.byteLength > MAX_RESPONSE_BYTES ? buf.subarray(0, MAX_RESPONSE_BYTES) : buf;
    return clipped.toString('utf8');
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = MAX_RESPONSE_BYTES - total;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

async function safeFetchText(
  url: string,
  fetchImpl: typeof fetch,
  accept = 'text/plain, text/markdown, text/html, application/json;q=0.9, */*;q=0.8',
  timeoutMs = 15_000,
): Promise<{ ok: boolean; status: number; text: string; contentType: string }> {
  const isRealNetworkFetch = fetchImpl === fetch;
  let currentUrl = validatePublicHttpUrl(url);

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (isRealNetworkFetch) {
      await assertPublicHostDns(currentUrl);
    }

    const res = await fetchImpl(currentUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        return { ok: false, status: res.status, text: '', contentType: '' };
      }
      if (hop === MAX_REDIRECT_HOPS) {
        throw new Error('重定向次数过多，已中止抓取');
      }
      currentUrl = validatePublicHttpUrl(new URL(location, currentUrl).toString());
      continue;
    }

    if (res.url) {
      validatePublicHttpUrl(res.url);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      return { ok: false, status: res.status, text: '', contentType };
    }

    const text = await readBoundedResponseText(res);
    return {
      ok: true,
      status: res.status,
      text,
      contentType,
    };
  }

  throw new Error('重定向次数过多，已中止抓取');
}

async function ingestGitHubRepo(
  url: URL,
  fetchImpl: typeof fetch,
): Promise<IngestedWebSource> {
  const segs = url.pathname.split('/').filter(Boolean);
  const owner = segs[0];
  const repo = segs[1].replace(/\.git$/i, '');
  if (!owner || !repo) {
    throw new Error('GitHub 仓库 URL 格式应为 https://github.com/<owner>/<repo>');
  }

  const repoMetaRes = await safeFetchText(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    fetchImpl,
    'application/vnd.github+json',
  );

  let defaultBranch = 'main';
  let description = '';
  let language = '';
  let stars: number | null = null;

  if (repoMetaRes.ok) {
    try {
      const meta = JSON.parse(repoMetaRes.text) as Record<string, unknown>;
      if (typeof meta.default_branch === 'string' && meta.default_branch) {
        defaultBranch = meta.default_branch;
      }
      if (typeof meta.description === 'string') description = meta.description;
      if (typeof meta.language === 'string') language = meta.language;
      if (typeof meta.stargazers_count === 'number') stars = meta.stargazers_count;
    } catch {
      // ignore meta parse error
    }
  }

  const sections: string[] = [
    `# GitHub 仓库：${owner}/${repo}`,
    '',
    `> 来源 URL：${url.toString()}`,
    description ? `> 简介：${description}` : '',
    [language ? `主语言：${language}` : '', stars !== null ? `Stars：${stars}` : '', `默认分支：${defaultBranch}`]
      .filter(Boolean)
      .map((s) => `> ${s}`)
      .join(' | '),
  ].filter(Boolean);

  let pageCount = 0;

  // Fetch README.md
  const rawBase = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(defaultBranch)}`;
  for (const readmeName of ['README.md', 'readme.md', 'README.MD']) {
    const readmeRes = await safeFetchText(`${rawBase}/${readmeName}`, fetchImpl);
    if (readmeRes.ok && readmeRes.text.trim()) {
      sections.push(`\n## README\n\n${readmeRes.text.trim().slice(0, 35_000)}`);
      pageCount += 1;
      break;
    }
  }

  // Fetch directory tree + up to 4 key .md docs
  const treeRes = await safeFetchText(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`,
    fetchImpl,
    'application/vnd.github+json',
  );

  const keyDocPaths: string[] = [];
  if (treeRes.ok) {
    try {
      const treeJson = JSON.parse(treeRes.text) as {
        tree?: Array<{ path?: string; type?: string }>;
      };
      const items = Array.isArray(treeJson.tree) ? treeJson.tree : [];
      const topTree = items
        .map((it) => it.path || '')
        .filter((p) => p && p.split('/').length <= 2)
        .slice(0, 60);
      if (topTree.length > 0) {
        sections.push(`\n## 仓库目录结构（前 ${topTree.length} 项）\n\n\`\`\`\n${topTree.join('\n')}\n\`\`\``);
      }

      const mdCandidates = items
        .filter(
          (it) =>
            it.type === 'blob' &&
            typeof it.path === 'string' &&
            it.path.toLowerCase().endsWith('.md') &&
            !/^readme\.md$/i.test(it.path),
        )
        .map((it) => it.path as string);

      // Prioritize docs/, architecture, guide, overview markdown files
      mdCandidates.sort((a, b) => {
        const rank = (p: string) =>
          /docs\/|guide|arch|overview|design|spec/i.test(p) ? 0 : p.split('/').length;
        return rank(a) - rank(b);
      });

      keyDocPaths.push(...mdCandidates.slice(0, 4));
    } catch {
      // ignore tree parse failure
    }
  }

  for (const docPath of keyDocPaths) {
    const docRes = await safeFetchText(`${rawBase}/${docPath}`, fetchImpl);
    if (docRes.ok && docRes.text.trim()) {
      sections.push(`\n## 文档：${docPath}\n\n${docRes.text.trim().slice(0, 16_000)}`);
      pageCount += 1;
    }
  }

  if (pageCount === 0 && !repoMetaRes.ok) {
    throw new Error(`无法拉取 GitHub 仓库 ${owner}/${repo}（HTTP ${repoMetaRes.status}）`);
  }

  return {
    filename: slugifyFilename('gh', `${owner}-${repo}`),
    title: `${owner}/${repo}`,
    content: sections.join('\n').slice(0, MAX_SNAPSHOT_CHARS),
    url: url.toString(),
    sourceKind: 'github',
    pageCount: Math.max(1, pageCount),
  };
}

async function ingestLlmsTxt(url: URL, fetchImpl: typeof fetch): Promise<IngestedWebSource> {
  const indexRes = await safeFetchText(url.toString(), fetchImpl);
  if (!indexRes.ok || !indexRes.text.trim()) {
    throw new Error(`无法获取 llms.txt（HTTP ${indexRes.status}）`);
  }

  const baseContent = indexRes.text.trim();
  const titleLine = baseContent
    .split('\n')
    .find((l) => l.trim().startsWith('#'))
    ?.replace(/^#+\s*/, '')
    .trim();
  const title = titleLine || `${url.hostname} llms.txt`;

  const sections: string[] = [
    `# ${title}`,
    '',
    `> 来源 URL：${url.toString()}`,
    `> 抓取时间：${new Date().toISOString()}`,
    '',
    baseContent.slice(0, 60_000),
  ];

  let pageCount = 1;

  // If this is an index `llms.txt` (not already `llms-full.txt`), politely fetch up to 6 linked .md docs
  if (!url.pathname.toLowerCase().endsWith('llms-full.txt')) {
    const linkMatches = Array.from(
      baseContent.matchAll(/\[([^\]]{1,80})\]\(([^)\s]+)\)/g),
    );
    const fetchedUrls = new Set<string>([url.toString()]);

    for (const match of linkMatches) {
      if (pageCount >= 7) break;
      const linkTitle = match[1].trim();
      const rawHref = match[2].trim();
      if (!/\.md(?:$|[?#])|\.txt(?:$|[?#])/i.test(rawHref)) continue;

      let resolvedUrl: URL;
      try {
        resolvedUrl = validatePublicHttpUrl(new URL(rawHref, url).toString());
      } catch {
        continue;
      }

      const targetHref = resolvedUrl.toString();
      if (fetchedUrls.has(targetHref)) continue;
      fetchedUrls.add(targetHref);

      try {
        const subRes = await safeFetchText(targetHref, fetchImpl, 'text/markdown, text/plain, */*', 10_000);
        if (subRes.ok && subRes.text.trim()) {
          sections.push(
            `\n\n---\n\n## 子文档：${linkTitle}\n> URL: ${targetHref}\n\n${subRes.text.trim().slice(0, 14_000)}`,
          );
          pageCount += 1;
        }
      } catch {
        // Skip individual failing sub-pages cleanly
      }
    }
  }

  return {
    filename: slugifyFilename('llms', `${url.hostname}-${titleLine || 'docs'}`),
    title,
    content: sections.join('\n').slice(0, MAX_SNAPSHOT_CHARS),
    url: url.toString(),
    sourceKind: 'llms-txt',
    pageCount,
  };
}

async function ingestWebpage(url: URL, fetchImpl: typeof fetch): Promise<IngestedWebSource> {
  const res = await safeFetchText(url.toString(), fetchImpl);
  if (!res.ok) {
    throw new Error(`网页抓取失败（HTTP ${res.status}）`);
  }

  const ct = res.contentType.toLowerCase();
  let title = url.hostname;
  let bodyMd = res.text.trim();

  if (ct.includes('text/html') || /<html|<body|<h1|<p\b/i.test(bodyMd.slice(0, 800))) {
    const parsed = extractCleanHtmlToMarkdown(bodyMd, url.toString());
    title = parsed.title;
    bodyMd = parsed.markdown;
  } else {
    const firstHeading = bodyMd
      .split('\n')
      .find((ln) => ln.trim().startsWith('#'))
      ?.replace(/^#+\s*/, '')
      .trim();
    if (firstHeading) title = firstHeading;
  }

  const content = [
    `# ${title}`,
    '',
    `> 来源 URL：${url.toString()}`,
    `> 抓取时间：${new Date().toISOString()}`,
    '',
    bodyMd,
  ]
    .join('\n')
    .slice(0, MAX_SNAPSHOT_CHARS);

  return {
    filename: slugifyFilename('web', title || url.hostname),
    title,
    content,
    url: url.toString(),
    sourceKind: 'webpage',
    pageCount: 1,
  };
}

/**
 * Ingests an online URL (webpage, `llms.txt`, or GitHub repository) with SSRF guards
 * into a clean offline Markdown snapshot ready for VaultStore persistence & LibraryIndex indexing.
 */
export async function ingestWebSource(input: IngestWebSourceInput): Promise<IngestedWebSource> {
  const url = validatePublicHttpUrl(input.url);
  const fetchImpl = input.fetchImpl ?? fetch;
  const sourceKind = detectWebSourceKind(url, input.kind);

  if (sourceKind === 'github') {
    return ingestGitHubRepo(url, fetchImpl);
  }
  if (sourceKind === 'llms-txt') {
    return ingestLlmsTxt(url, fetchImpl);
  }
  return ingestWebpage(url, fetchImpl);
}
