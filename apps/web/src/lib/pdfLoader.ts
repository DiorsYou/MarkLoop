/// <reference types="vite/client" />
import {
  GlobalWorkerOptions,
  RenderingCancelledException,
  Util,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PageViewport,
  type RenderTask,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

if (GlobalWorkerOptions.workerSrc !== pdfWorkerUrl) {
  GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export {
  pdfWorkerUrl,
  RenderingCancelledException,
  Util,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type PageViewport,
  type RenderTask,
};

export interface PdfOutlineItem {
  title: string;
  pageNumber: number;
  level: number;
}

/**
 * Loads a PDF document using the locally bundled offline PDF.js worker and
 * RFC 7233 HTTP Range streaming (zero external CDN requests).
 */
export function loadPdfDocument(url: string): PDFDocumentLoadingTask {
  if (GlobalWorkerOptions.workerSrc !== pdfWorkerUrl) {
    GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
  return getDocument({
    url,
    disableRange: false,
    disableStream: false,
    disableAutoFetch: true,
    useSystemFonts: true,
    isEvalSupported: false,
  });
}

type RawOutlineNode = {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineNode[];
};

async function resolveOutlineDestPage(
  pdfDoc: PDFDocumentProxy,
  dest: string | unknown[] | null | undefined,
): Promise<number | null> {
  if (!dest) return null;
  try {
    const resolved =
      typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
    if (!Array.isArray(resolved) || resolved.length === 0) return null;
    const ref = resolved[0];
    let pageIndex: number | null = null;
    if (typeof ref === 'number' && Number.isFinite(ref)) {
      pageIndex = Math.floor(ref);
    } else if (ref && typeof ref === 'object') {
      pageIndex = await pdfDoc.getPageIndex(
        ref as Parameters<PDFDocumentProxy['getPageIndex']>[0],
      );
    }
    if (pageIndex === null || !Number.isFinite(pageIndex)) return null;
    const pageNumber = pageIndex + 1;
    if (pageNumber < 1 || pageNumber > pdfDoc.numPages) return null;
    return pageNumber;
  } catch {
    return null;
  }
}

/**
 * Extracts a flattened, level-annotated table of contents from a loaded PDF document.
 */
export async function extractPdfOutline(
  pdfDoc: PDFDocumentProxy,
): Promise<PdfOutlineItem[]> {
  let rawOutline: RawOutlineNode[] | null = null;
  try {
    rawOutline = (await pdfDoc.getOutline()) as RawOutlineNode[] | null;
  } catch {
    return [];
  }
  if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];

  const result: PdfOutlineItem[] = [];
  const MAX_ITEMS = 400;
  const MAX_DEPTH = 6;

  async function walk(nodes: RawOutlineNode[], level: number): Promise<void> {
    if (level > MAX_DEPTH || result.length >= MAX_ITEMS) return;
    for (const node of nodes) {
      if (result.length >= MAX_ITEMS) break;
      const title = typeof node?.title === 'string' ? node.title.trim() : '';
      if (title) {
        const pageNumber = await resolveOutlineDestPage(pdfDoc, node.dest);
        if (pageNumber !== null) {
          result.push({ title, pageNumber, level });
        }
      }
      if (Array.isArray(node?.items) && node.items.length > 0) {
        await walk(node.items, level + 1);
      }
    }
  }

  await walk(rawOutline, 0);
  return result;
}
