import vm from 'node:vm';

export interface HtmlValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const NON_JS_SCRIPT_TYPES = new Set([
  'application/json',
  'application/ld+json',
  'text/template',
  'text/x-template',
  'text/html',
  'text/plain',
  'text/css',
  'importmap',
  'speculationrules',
]);

function countLinesUpTo(source: string, index: number): number {
  let lines = 1;
  for (let i = 0; i < index && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

function extractAttr(attrs: string, attrName: string): string | null {
  const re = new RegExp(
    `(?:^|\\s)${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`,
    'i',
  );
  const match = re.exec(attrs);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

function isExternalCdnUrl(url: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim().toLowerCase();
  return trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('//');
}

function extractVmSyntaxErrorLocation(
  err: unknown,
  filename: string,
): { line?: number; column?: number; message: string } {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error && typeof err.stack === 'string' ? err.stack : '';
  const stackLines = stack.split(/\r?\n/);

  let line: number | undefined;
  let column: number | undefined;

  // Node vm.Script stack format:
  // card-script-1.js:3
  //   const x = ;
  //             ^
  // SyntaxError: Unexpected token ';'
  const escapedName = filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const locRe = new RegExp(`${escapedName}:(\\d+)(?::(\\d+))?`);
  for (let i = 0; i < stackLines.length; i++) {
    const match = locRe.exec(stackLines[i]);
    if (match) {
      line = Number(match[1]);
      if (match[2]) {
        column = Number(match[2]);
      } else if (i + 2 < stackLines.length && /^\s*\^/.test(stackLines[i + 2])) {
        column = stackLines[i + 2].indexOf('^') + 1;
      }
      break;
    }
  }

  return { line, column, message };
}

/**
 * Static, parse-only HTML/JS validator for `interactive-html` knowledge cards.
 * - Verifies balanced `<script>` / `</script>` tags.
 * - Extracts inline JavaScript blocks (skipping JSON/template/importmap blocks) and syntax-checks
 *   them via `new vm.Script(code)` WITHOUT ever executing code.
 * - Flags external CDN `<script src="http(s)://...">` and `<link href="http(s)://...">` as non-blocking warnings.
 */
export function validateInteractiveHtml(html: string): HtmlValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const source = typeof html === 'string' ? html : '';

  // Scan sequentially through HTML comments, <script ...>, </script>, and <link ...>
  const tokenRe = /<!--[\s\S]*?-->|<script\b([^>]*)>|<\/script\s*>|<link\b([^>]*)>/gi;
  let scriptBlockCount = 0;
  let cursor = 0;

  while (cursor < source.length) {
    tokenRe.lastIndex = cursor;
    const match = tokenRe.exec(source);
    if (!match) break;

    const full = match[0];
    const startIdx = match.index;
    const endIdx = tokenRe.lastIndex;

    // Ignore HTML comments outside script tags
    if (full.startsWith('<!--')) {
      cursor = endIdx;
      continue;
    }

    // Check external <link href="http(s)://...">
    if (/^<link\b/i.test(full)) {
      const attrs = match[2] ?? '';
      const href = extractAttr(attrs, 'href');
      if (isExternalCdnUrl(href)) {
        warnings.push(
          `External CDN link detected (line ${countLinesUpTo(source, startIdx)}): ${href} — interactive cards should remain 100% offline self-contained.`,
        );
      }
      cursor = endIdx;
      continue;
    }

    // Stray closing </script> outside any open <script>
    if (/^<\/script/i.test(full)) {
      errors.push(`Unmatched </script> closing tag at HTML line ${countLinesUpTo(source, startIdx)}.`);
      cursor = endIdx;
      continue;
    }

    // Opening <script ...>
    const attrs = match[1] ?? '';
    const openLine = countLinesUpTo(source, startIdx);
    const closeRe = /<\/script\s*>/gi;
    closeRe.lastIndex = endIdx;
    const closeMatch = closeRe.exec(source);

    if (!closeMatch) {
      errors.push(`Unclosed <script> tag starting at HTML line ${openLine}.`);
      break;
    }

    const bodyStart = endIdx;
    const bodyEnd = closeMatch.index;
    const scriptBody = source.slice(bodyStart, bodyEnd);
    cursor = closeRe.lastIndex;

    // Warn on nested <script> opening tags accidentally left inside body
    const srcAttr = extractAttr(attrs, 'src');
    if (isExternalCdnUrl(srcAttr)) {
      warnings.push(
        `External CDN script detected (line ${openLine}): ${srcAttr} — interactive cards should remain 100% offline self-contained.`,
      );
    }

    const typeAttr = (extractAttr(attrs, 'type') ?? '').toLowerCase().split(';')[0].trim();
    if (typeAttr && NON_JS_SCRIPT_TYPES.has(typeAttr)) {
      continue;
    }
    if (
      typeAttr &&
      typeAttr !== 'text/javascript' &&
      typeAttr !== 'application/javascript' &&
      typeAttr !== 'application/ecmascript' &&
      typeAttr !== 'text/ecmascript' &&
      typeAttr !== 'module'
    ) {
      continue;
    }

    if (!scriptBody.trim()) {
      continue;
    }

    scriptBlockCount += 1;
    const filename = `card-script-${scriptBlockCount}.js`;
    try {
      // Parse-only check: NEVER execute!
      new vm.Script(scriptBody, { filename });
    } catch (err) {
      const loc = extractVmSyntaxErrorLocation(err, filename);
      const isModuleImportOnly =
        typeAttr === 'module' &&
        /Cannot use import statement outside a module|Unexpected token ['"]export['"]/i.test(
          loc.message,
        );
      if (isModuleImportOnly) {
        warnings.push(
          `Script block #${scriptBlockCount} uses ES module import/export syntax (line ${openLine}); inline classic <script> is recommended for offline cards.`,
        );
      } else {
        const bodyStartLine = countLinesUpTo(source, bodyStart);
        const localLineStr = loc.line !== undefined ? `line ${loc.line}` : 'unknown line';
        const colStr = loc.column !== undefined ? `, col ${loc.column}` : '';
        const htmlLineStr =
          loc.line !== undefined ? `, HTML line ~${bodyStartLine + loc.line - 1}` : '';
        errors.push(
          `Script block #${scriptBlockCount} (${localLineStr}${colStr}${htmlLineStr}): ${loc.message}`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
  };
}
