#!/usr/bin/env python3
"""
Universal local reference file extractor for MarkLoop (圈圈划划).
Supports large local ebooks and study docs (PDF, EPUB, DOCX, XLSX, HTML, CSV,
Markdown, SRT, JSON, TXT) via 3 token-safe modes:
  - mode='toc'    : file size, page/chapter/sheet/char counts, title, TOC/outline
  - mode='search' : up to 8 compact matching snippets with page/chapter/char offsets
  - mode='chunk'  : targeted page/chapter range or char offset slice (maxChars <= 8000)
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

# Ensure UTF-8 stdout/stderr on Windows regardless of console code page
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

MAX_CHUNK_CHARS = 8000
MAX_SEARCH_MATCHES = 8
MAX_TOC_ENTRIES = 120
MAX_ZIP_MEMBER_BYTES = 20 * 1024 * 1024


def safe_zip_read(zf: zipfile.ZipFile, member_name: str, limit: int = MAX_ZIP_MEMBER_BYTES) -> bytes:
    with zf.open(member_name, "r") as stream:
        return stream.read(limit)


def read_text_with_fallback(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


class StructuredHTMLParser(HTMLParser):
    BLOCK_TAGS = {
        "p", "div", "section", "article", "header", "footer", "main", "aside", "nav",
        "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "br", "hr", "pre", "blockquote",
        "dt", "dd", "figcaption", "summary",
    }
    SKIP_TAGS = {"script", "style", "noscript", "svg", "template"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.in_script = False
        self.script_buf: list[str] = []
        self.scripts: list[tuple[str, str]] = []
        self.current_script_type = ""
        self.in_title = False
        self.title_buf: list[str] = []
        self.current_heading_level = 0
        self.heading_buf: list[str] = []
        self.chunks: list[str] = []
        self.raw_headings: list[tuple[int, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t == "script":
            self.skip_depth += 1
            if not self.in_script:
                self.in_script = True
                self.script_buf = []
                attr_map = {k.lower(): (v or "") for k, v in attrs}
                self.current_script_type = attr_map.get("type", "").lower()
            return
        if t in self.SKIP_TAGS:
            self.skip_depth += 1
            return
        if self.skip_depth > 0:
            return
        if t == "title":
            self.in_title = True
            self.title_buf = []
            return
        if t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.current_heading_level = int(t[1])
            self.heading_buf = []
            self.chunks.append(f"\n{'#' * self.current_heading_level} ")
        elif t == "li":
            self.chunks.append("\n- ")
        elif t in ("td", "th"):
            self.chunks.append(" | ")
        elif t in self.BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "script":
            self.skip_depth = max(0, self.skip_depth - 1)
            if self.in_script:
                body = "".join(self.script_buf).strip()
                if body:
                    self.scripts.append((self.current_script_type, body))
                self.in_script = False
                self.script_buf = []
                self.current_script_type = ""
            return
        if t in self.SKIP_TAGS:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        if self.skip_depth > 0:
            return
        if t == "title":
            self.in_title = False
            return
        if t in ("h1", "h2", "h3", "h4", "h5", "h6") and self.current_heading_level:
            heading_text = re.sub(r"\s+", " ", "".join(self.heading_buf)).strip()
            if heading_text and self.current_heading_level <= 3:
                self.raw_headings.append((self.current_heading_level, heading_text[:120]))
            self.current_heading_level = 0
            self.heading_buf = []
            self.chunks.append("\n")
        elif t in self.BLOCK_TAGS:
            self.chunks.append("\n")

    def handle_data(self, data: str) -> None:
        if self.in_script:
            self.script_buf.append(data)
            return
        if self.skip_depth > 0:
            return
        if self.in_title:
            self.title_buf.append(data)
            return
        if self.current_heading_level:
            self.heading_buf.append(data)
        self.chunks.append(data)

    def get_result(self) -> tuple[str, str | None, list[dict[str, Any]]]:
        title = re.sub(r"\s+", " ", "".join(self.title_buf)).strip() or None
        raw = "".join(self.chunks)
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in raw.splitlines()]
        cleaned: list[str] = []
        prev_blank = False
        for ln in lines:
            if not ln:
                if not prev_blank and cleaned:
                    cleaned.append("")
                prev_blank = True
            else:
                cleaned.append(ln)
                prev_blank = False
        full_text = "\n".join(cleaned).strip()

        # Also extract structured embedded datasets (e.g. JSON scripts or interactive app data tables)
        # without ever leaking raw executable JS code.
        embedded_sections, embedded_headings = extract_embedded_script_data(self.scripts)
        if embedded_sections:
            full_text = (full_text + "\n\n" + "\n\n".join(embedded_sections)).strip()
            self.raw_headings.extend(embedded_headings)

        # Compute exact char offsets for h1-h3 headings in cleaned body text
        toc: list[dict[str, Any]] = []
        search_cursor = 0
        for level, h_text in self.raw_headings:
            marker = f"{'#' * level} {h_text}"
            pos = full_text.find(marker, search_cursor)
            if pos == -1:
                pos = full_text.find(h_text, search_cursor)
            if pos != -1:
                search_cursor = pos + len(h_text)
            toc.append(
                {
                    "level": level,
                    "title": h_text,
                    "offset": pos if pos >= 0 else 0,
                }
            )
            if len(toc) >= MAX_TOC_ENTRIES:
                break

        return full_text, title, toc


_JS_DATA_KEYS = {
    "id", "idx", "num", "stage", "cat", "category", "topic", "section", "group",
    "title", "name", "fulltitle", "label", "slug", "diff", "difficulty",
    "hint", "summary", "desc", "description", "question", "answer", "note", "notes", "count",
}


def _find_matching_bracket(src: str, open_pos: int, open_ch: str, close_ch: str) -> int:
    depth = 0
    in_str: str | None = None
    escaped = False
    n = len(src)
    i = open_pos
    while i < n:
        ch = src[i]
        if in_str is not None:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == in_str:
                in_str = None
        else:
            if ch in ("'", '"', "`"):
                in_str = ch
            elif ch == "/" and i + 1 < n and src[i + 1] == "/":
                nl = src.find("\n", i + 2)
                if nl == -1:
                    return -1
                i = nl
            elif ch == "/" and i + 1 < n and src[i + 1] == "*":
                end_c = src.find("*/", i + 2)
                if end_c == -1:
                    return -1
                i = end_c + 1
            elif ch == open_ch:
                depth += 1
            elif ch == close_ch:
                depth -= 1
                if depth == 0:
                    return i
        i += 1
    return -1


def _parse_flat_js_object(obj_src: str) -> dict[str, str]:
    pairs: dict[str, str] = {}
    # Match key: 'val' | "val" | number | boolean
    pattern = re.compile(
        r"""(?:['"]?)([A-Za-z_][A-Za-z0-9_]*)(?:['"]?)\s*:\s*(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|(-?\d+(?:\.\d+)?|true|false))"""
    )
    for m in pattern.finditer(obj_src):
        key = m.group(1)
        val = m.group(2) if m.group(2) is not None else (m.group(3) if m.group(3) is not None else m.group(4))
        if val is not None:
            clean_val = val.replace("\\'", "'").replace('\\"', '"').replace("\\n", " ").strip()
            pairs[key] = clean_val
    return pairs


def extract_embedded_script_data(scripts: list[tuple[str, str]]) -> tuple[list[str], list[tuple[int, str]]]:
    sections: list[str] = []
    headings: list[tuple[int, str]] = []

    for script_type, body in scripts:
        if "json" in script_type:
            try:
                parsed = json.loads(body)
                pretty = json.dumps(parsed, ensure_ascii=False, indent=2)
                heading = "Embedded JSON Data"
                sections.append(f"## {heading}\n{pretty[:20000]}")
                headings.append((2, heading))
            except Exception:
                pass
            continue

        # Scan top-level JS array declarations of structured object records: `const NAME = [ { ... }, ... ]`
        for decl in re.finditer(r"\b(?:const|let|var)\s+([A-Z][A-Za-z0-9_]{1,40}|[a-z][A-Za-z0-9_]{2,40})\s*=\s*\[", body):
            var_name = decl.group(1)
            open_pos = decl.end() - 1
            close_pos = _find_matching_bracket(body, open_pos, "[", "]")
            if close_pos == -1:
                continue
            arr_body = body[open_pos + 1 : close_pos]
            if "{" not in arr_body:
                continue

            # Extract top-level `{ ... }` objects inside this array
            records: list[dict[str, str]] = []
            idx = 0
            arr_len = len(arr_body)
            while idx < arr_len and len(records) < 300:
                brace = arr_body.find("{", idx)
                if brace == -1:
                    break
                end_brace = _find_matching_bracket(arr_body, brace, "{", "}")
                if end_brace == -1:
                    break
                rec = _parse_flat_js_object(arr_body[brace + 1 : end_brace])
                if rec and any(k.lower() in _JS_DATA_KEYS for k in rec.keys()):
                    records.append(rec)
                idx = end_brace + 1

            if len(records) < 3:
                continue

            heading = f"Embedded Dataset: {var_name} ({len(records)} items)"
            headings.append((2, heading))
            lines = [f"## {heading}"]
            for rec in records:
                parts = [f"{k}: {v}" for k, v in rec.items() if v]
                if parts:
                    lines.append("- " + " | ".join(parts))
            sections.append("\n".join(lines))

    return sections, headings


def extract_html(html_str: str) -> tuple[str, str | None, list[dict[str, Any]]]:
    parser = StructuredHTMLParser()
    parser.feed(html_str)
    parser.close()
    return parser.get_result()


def format_markdown_table(rows: list[list[str]], max_cols: int = 24) -> str:
    if not rows:
        return ""
    trimmed_rows: list[list[str]] = []
    width = 0
    for row in rows:
        cells = [re.sub(r"\s+", " ", str(c)).strip().replace("|", "\\|") for c in row[:max_cols]]
        while cells and not cells[-1]:
            cells.pop()
        if any(cells):
            width = max(width, len(cells))
            trimmed_rows.append(cells)
    if not trimmed_rows or width == 0:
        return ""
    padded = [r + [""] * (width - len(r)) for r in trimmed_rows]
    header = padded[0]
    lines = [
        "| " + " | ".join(header) + " |",
        "| " + " | ".join(["---"] * width) + " |",
    ]
    for r in padded[1:]:
        lines.append("| " + " | ".join(r) + " |")
    return "\n".join(lines)


def make_snippet(text: str, match_pos: int, radius: int = 120) -> str:
    start = max(0, match_pos - radius)
    end = min(len(text), match_pos + radius + 40)
    piece = re.sub(r"\s+", " ", text[start:end]).strip()
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(text) else ""
    return f"{prefix}{piece}{suffix}"


def search_in_text(
    text: str,
    query: str,
    location_label: str,
    max_hits: int = MAX_SEARCH_MATCHES,
    extra: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    q = query.strip()
    if not q or not text:
        return []
    lower_text = text.lower()
    lower_q = q.lower()
    hits: list[dict[str, Any]] = []
    pos = 0
    min_gap = 180

    # 1. Exact case-insensitive substring search
    while len(hits) < max_hits:
        idx = lower_text.find(lower_q, pos)
        if idx == -1:
            break
        hit: dict[str, Any] = {
            "location": location_label,
            "offset": idx,
            "snippet": make_snippet(text, idx),
        }
        if extra:
            hit.update(extra)
        hits.append(hit)
        pos = idx + max(len(lower_q), min_gap)

    if hits:
        return hits

    # 2. Multi-term token search (match paragraphs/lines containing multiple query tokens)
    tokens = [t for t in re.split(r"[\s,，、/]+", lower_q) if len(t) >= 2]
    if len(tokens) <= 1:
        return []

    cursor = 0
    scored: list[tuple[int, int, str]] = []
    for block in text.split("\n"):
        blk_len = len(block) + 1
        blk_lower = block.lower()
        matched_count = sum(1 for tok in tokens if tok in blk_lower)
        if matched_count > 0:
            first_idx = min((blk_lower.find(tok) for tok in tokens if tok in blk_lower), default=0)
            scored.append((matched_count, cursor + first_idx, block))
        cursor += blk_len

    scored.sort(key=lambda item: (-item[0], item[1]))
    seen_offsets: list[int] = []
    for _, off, _ in scored:
        if any(abs(off - prev) < min_gap for prev in seen_offsets):
            continue
        seen_offsets.append(off)
        hit = {
            "location": location_label,
            "offset": off,
            "snippet": make_snippet(text, off),
        }
        if extra:
            hit.update(extra)
        hits.append(hit)
        if len(hits) >= max_hits:
            break

    return hits


def outline_strings_from_toc(toc: list[dict[str, Any]]) -> list[str]:
    out: list[str] = []
    for item in toc[:40]:
        title = str(item.get("title", "")).strip()
        if not title:
            continue
        if item.get("page") is not None:
            out.append(f"{title} (p.{item['page']})")
        elif item.get("chapter") is not None:
            out.append(f"{title} (ch.{item['chapter']})")
        elif item.get("sheet") is not None:
            out.append(f"{title}")
        else:
            out.append(title)
    return out


# ---------------------------------------------------------------------------
# PDF Handler (pypdf -> fitz -> stdlib fallback)
# ---------------------------------------------------------------------------


def _flatten_pypdf_outline(reader: Any, items: Any, level: int, out: list[dict[str, Any]]) -> None:
    for item in items:
        if len(out) >= MAX_TOC_ENTRIES:
            return
        if isinstance(item, list):
            _flatten_pypdf_outline(reader, item, level + 1, out)
        else:
            try:
                title = str(getattr(item, "title", "") or "").strip()
                page_num = reader.get_destination_page_number(item) + 1
                if title:
                    out.append({"level": min(level, 4), "title": title[:120], "page": page_num})
            except Exception:
                continue


def handle_pdf(
    file_path: Path,
    mode: str,
    query: str,
    page_start: int | None,
    page_end: int | None,
    offset: int,
    max_chars: int,
    size_bytes: int,
) -> dict[str, Any]:
    # Try pypdf first
    reader = None
    parser_name = "pypdf"
    fitz_doc = None
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(str(file_path))
    except Exception:
        reader = None

    if reader is None:
        try:
            import fitz  # type: ignore

            fitz_doc = fitz.open(str(file_path))
            parser_name = "fitz"
        except Exception:
            fitz_doc = None

    if reader is None and fitz_doc is None:
        # Pure stdlib fallback for uncompressed PDF text literals
        raw = file_path.read_bytes()
        decoded = raw.decode("latin-1", errors="ignore")
        literals = re.findall(r"\(([^()\\]{2,200})\)", decoded)
        cleaned = [re.sub(r"\s+", " ", s).strip() for s in literals if any(ch.isalnum() for ch in s)]
        full_text = "\n".join(cleaned) if cleaned else "[PDF 文本提取受限：可能为扫描版或加密 PDF]"
        return handle_linear_text(
            file_path=file_path,
            ext=".pdf",
            size_bytes=size_bytes,
            parser_name="stdlib-pdf-fallback",
            title=None,
            full_text=full_text,
            toc=[{"level": 1, "title": "PDF stdlib fallback", "offset": 0}],
            mode=mode,
            query=query,
            offset=offset,
            max_chars=max_chars,
        )

    page_count = len(reader.pages) if reader is not None else len(fitz_doc)  # type: ignore[arg-type]
    doc_title: str | None = None
    if reader is not None:
        try:
            meta_title = getattr(reader.metadata, "title", None)
            if meta_title and str(meta_title).strip():
                doc_title = str(meta_title).strip()
        except Exception:
            pass
    elif fitz_doc is not None:
        meta_title = (fitz_doc.metadata or {}).get("title")
        if meta_title and str(meta_title).strip():
            doc_title = str(meta_title).strip()

    def get_page_text(one_based_page: int) -> str:
        if reader is not None:
            return (reader.pages[one_based_page - 1].extract_text() or "").strip()
        return str(fitz_doc[one_based_page - 1].get_text("text") or "").strip()  # type: ignore[index]

    try:
        if mode == "toc":
            toc: list[dict[str, Any]] = []
            if reader is not None:
                try:
                    raw_outline = reader.outline
                    if raw_outline:
                        _flatten_pypdf_outline(reader, raw_outline, 1, toc)
                except Exception:
                    pass
            elif fitz_doc is not None:
                try:
                    for lvl, ttl, pno in fitz_doc.get_toc()[:MAX_TOC_ENTRIES]:
                        if ttl:
                            toc.append({"level": int(lvl), "title": str(ttl).strip()[:120], "page": int(pno)})
                except Exception:
                    pass

            if not toc:
                # Scan up to first 12 pages quickly so 500-page books stay instant
                scan_limit = min(page_count, 12)
                for pno in range(1, scan_limit + 1):
                    txt = get_page_text(pno)
                    if not txt:
                        continue
                    first_line = next((ln.strip() for ln in txt.splitlines() if len(ln.strip()) >= 2), "")
                    if first_line:
                        toc.append({"level": 1, "title": first_line[:100], "page": pno})

            return {
                "ok": True,
                "mode": "toc",
                "filename": file_path.name,
                "ext": ".pdf",
                "sizeBytes": size_bytes,
                "parser": parser_name,
                "title": doc_title,
                "pageCount": page_count,
                "toc": toc,
                "outline": [f"PDF 共 {page_count} 页"] + outline_strings_from_toc(toc),
                "hint": "使用 mode='search' 搜索关键词，或 mode='chunk' 指定 pageStart/pageEnd 读取目标页码区间。",
            }

        if mode == "search":
            matches: list[dict[str, Any]] = []
            if query.strip():
                for pno in range(1, page_count + 1):
                    txt = get_page_text(pno)
                    if not txt:
                        continue
                    page_hits = search_in_text(
                        txt,
                        query,
                        location_label=f"Page {pno}",
                        max_hits=min(2, MAX_SEARCH_MATCHES - len(matches)),
                        extra={"page": pno},
                    )
                    matches.extend(page_hits)
                    if len(matches) >= MAX_SEARCH_MATCHES:
                        break
            return {
                "ok": True,
                "mode": "search",
                "filename": file_path.name,
                "ext": ".pdf",
                "sizeBytes": size_bytes,
                "parser": parser_name,
                "title": doc_title,
                "pageCount": page_count,
                "query": query,
                "matchCount": len(matches),
                "matches": matches,
            }

        # mode == 'chunk'
        if page_start is not None or page_end is not None:
            p_start = max(1, min(page_start or 1, page_count))
            # Cap single-call span to 25 pages so huge ranges stay fast
            default_end = min(page_count, p_start + 9)
            p_end = max(p_start, min(page_end or default_end, page_count, p_start + 24))
            parts = [f"--- Page {p} ---\n{get_page_text(p)}" for p in range(p_start, p_end + 1)]
            combined = "\n\n".join(parts)
            safe_offset = max(0, min(offset, len(combined)))
            sliced = combined[safe_offset : safe_offset + max_chars]
            next_offset = safe_offset + len(sliced)
            more_in_range = next_offset < len(combined)
            has_more = more_in_range or p_end < page_count
            return {
                "ok": True,
                "mode": "chunk",
                "filename": file_path.name,
                "ext": ".pdf",
                "sizeBytes": size_bytes,
                "parser": parser_name,
                "title": doc_title,
                "pageCount": page_count,
                "pageStart": p_start,
                "pageEnd": p_end,
                "nextPage": p_end + 1 if (not more_in_range and p_end < page_count) else None,
                "outline": [f"PDF 第 {p_start}-{p_end} 页 / 共 {page_count} 页"],
                "totalChars": len(combined),
                "offset": safe_offset,
                "returnedChars": len(sliced),
                "hasMore": has_more,
                "nextOffset": next_offset if more_in_range else None,
                "text": sliced,
            }

        # No pageStart given: stream pages lazily until offset + max_chars + 1 is covered!
        accum: list[str] = []
        accum_len = 0
        last_page_loaded = 0
        target_len = offset + max_chars + 1
        for pno in range(1, page_count + 1):
            piece = f"--- Page {pno} ---\n{get_page_text(pno)}"
            sep = 2 if accum else 0
            accum.append(piece)
            accum_len += sep + len(piece)
            last_page_loaded = pno
            if accum_len >= target_len:
                break

        combined = "\n\n".join(accum)
        safe_offset = max(0, min(offset, len(combined)))
        sliced = combined[safe_offset : safe_offset + max_chars]
        next_offset = safe_offset + len(sliced)
        has_more = next_offset < len(combined) or last_page_loaded < page_count
        return {
            "ok": True,
            "mode": "chunk",
            "filename": file_path.name,
            "ext": ".pdf",
            "sizeBytes": size_bytes,
            "parser": parser_name,
            "title": doc_title,
            "pageCount": page_count,
            "pageStart": 1,
            "pageEnd": last_page_loaded,
            "nextPage": last_page_loaded + 1 if last_page_loaded < page_count else None,
            "outline": [f"PDF 已加载前 {last_page_loaded} 页 / 共 {page_count} 页"],
            "totalChars": len(combined),
            "offset": safe_offset,
            "returnedChars": len(sliced),
            "hasMore": has_more,
            "nextOffset": next_offset if has_more else None,
            "text": sliced,
        }
    finally:
        if fitz_doc is not None:
            try:
                fitz_doc.close()
            except Exception:
                pass


# ---------------------------------------------------------------------------
# EPUB Handler (stdlib zipfile + XML + HTMLParser)
# ---------------------------------------------------------------------------


def _read_epub_spine(zf: zipfile.ZipFile) -> tuple[str | None, list[str]]:
    names = set(zf.namelist())
    ordered_files: list[str] = []
    book_title: str | None = None

    if "META-INF/container.xml" in names:
        c_root = ET.fromstring(safe_zip_read(zf, "META-INF/container.xml"))
        rf = c_root.find(".//{*}rootfile")
        opf_path = rf.attrib.get("full-path") if rf is not None else None
        if opf_path and opf_path in names:
            opf_dir = os.path.dirname(opf_path)
            opf_root = ET.fromstring(safe_zip_read(zf, opf_path))
            title_el = opf_root.find(".//{*}title")
            if title_el is not None and title_el.text and title_el.text.strip():
                book_title = title_el.text.strip()
            manifest: dict[str, str] = {}
            for item in opf_root.findall(".//{*}manifest/{*}item"):
                item_id = item.attrib.get("id")
                href = item.attrib.get("href")
                if item_id and href:
                    full = f"{opf_dir}/{href}".lstrip("/") if opf_dir else href
                    manifest[item_id] = full
            for itemref in opf_root.findall(".//{*}spine/{*}itemref"):
                idref = itemref.attrib.get("idref")
                if idref and idref in manifest and manifest[idref] in names:
                    ordered_files.append(manifest[idref])

    if not ordered_files:
        ordered_files = sorted(
            n for n in names if n.lower().endswith((".xhtml", ".html", ".htm"))
        )
    return book_title, ordered_files


def handle_epub(
    file_path: Path,
    mode: str,
    query: str,
    page_start: int | None,
    page_end: int | None,
    offset: int,
    max_chars: int,
    size_bytes: int,
) -> dict[str, Any]:
    with zipfile.ZipFile(file_path, "r") as zf:
        book_title, spine_files = _read_epub_spine(zf)
        chapter_count = len(spine_files)

        def read_chapter(one_based_idx: int) -> tuple[str, str | None, list[dict[str, Any]]]:
            ch_path = spine_files[one_based_idx - 1]
            html_str = read_text_with_fallback(safe_zip_read(zf, ch_path))
            return extract_html(html_str)

        if mode == "toc":
            toc: list[dict[str, Any]] = []
            for idx in range(1, min(chapter_count, MAX_TOC_ENTRIES) + 1):
                txt, ch_title, ch_headings = read_chapter(idx)
                label = (
                    (ch_headings[0]["title"] if ch_headings else None)
                    or ch_title
                    or os.path.basename(spine_files[idx - 1])
                )
                toc.append(
                    {
                        "level": 1,
                        "title": label[:120],
                        "chapter": idx,
                        "chars": len(txt),
                    }
                )
            return {
                "ok": True,
                "mode": "toc",
                "filename": file_path.name,
                "ext": ".epub",
                "sizeBytes": size_bytes,
                "parser": "stdlib-epub",
                "title": book_title,
                "chapterCount": chapter_count,
                "pageCount": chapter_count,
                "toc": toc,
                "outline": [f"EPUB 共 {chapter_count} 章"] + outline_strings_from_toc(toc),
                "hint": "使用 mode='search' 搜索关键词，或 mode='chunk' 指定 pageStart/pageEnd（按章节号）读取章节内容。",
            }

        if mode == "search":
            matches: list[dict[str, Any]] = []
            if query.strip():
                for idx in range(1, chapter_count + 1):
                    txt, ch_title, ch_headings = read_chapter(idx)
                    if not txt:
                        continue
                    label = (ch_headings[0]["title"] if ch_headings else ch_title) or f"Chapter {idx}"
                    ch_hits = search_in_text(
                        txt,
                        query,
                        location_label=f"Chapter {idx}: {label[:40]}",
                        max_hits=min(2, MAX_SEARCH_MATCHES - len(matches)),
                        extra={"chapter": idx, "page": idx},
                    )
                    matches.extend(ch_hits)
                    if len(matches) >= MAX_SEARCH_MATCHES:
                        break
            return {
                "ok": True,
                "mode": "search",
                "filename": file_path.name,
                "ext": ".epub",
                "sizeBytes": size_bytes,
                "parser": "stdlib-epub",
                "title": book_title,
                "chapterCount": chapter_count,
                "query": query,
                "matchCount": len(matches),
                "matches": matches,
            }

        # mode == 'chunk'
        if chapter_count == 0:
            return {
                "ok": True,
                "mode": "chunk",
                "filename": file_path.name,
                "ext": ".epub",
                "sizeBytes": size_bytes,
                "parser": "stdlib-epub",
                "title": book_title,
                "chapterCount": 0,
                "outline": [],
                "totalChars": 0,
                "offset": 0,
                "returnedChars": 0,
                "hasMore": False,
                "nextOffset": None,
                "text": "",
            }

        c_start = max(1, min(page_start or 1, chapter_count))
        c_end = max(c_start, min(page_end or chapter_count, chapter_count))
        accum: list[str] = []
        accum_len = 0
        last_loaded = c_start - 1
        target_len = offset + max_chars + 1
        for idx in range(c_start, c_end + 1):
            txt, _, _ = read_chapter(idx)
            piece = f"--- Chapter {idx} ({os.path.basename(spine_files[idx - 1])}) ---\n{txt}"
            accum.append(piece)
            accum_len += (2 if len(accum) > 1 else 0) + len(piece)
            last_loaded = idx
            if page_start is None and page_end is None and accum_len >= target_len:
                break

        combined = "\n\n".join(accum)
        safe_offset = max(0, min(offset, len(combined)))
        sliced = combined[safe_offset : safe_offset + max_chars]
        next_offset = safe_offset + len(sliced)
        more_in_loaded = next_offset < len(combined)
        has_more = more_in_loaded or last_loaded < chapter_count
        return {
            "ok": True,
            "mode": "chunk",
            "filename": file_path.name,
            "ext": ".epub",
            "sizeBytes": size_bytes,
            "parser": "stdlib-epub",
            "title": book_title,
            "chapterCount": chapter_count,
            "pageStart": c_start,
            "pageEnd": last_loaded,
            "nextPage": last_loaded + 1 if (not more_in_loaded and last_loaded < chapter_count) else None,
            "outline": [f"EPUB 第 {c_start}-{last_loaded} 章 / 共 {chapter_count} 章"],
            "totalChars": len(combined),
            "offset": safe_offset,
            "returnedChars": len(sliced),
            "hasMore": has_more,
            "nextOffset": next_offset if more_in_loaded else None,
            "text": sliced,
        }


# ---------------------------------------------------------------------------
# XLSX Handler (openpyxl -> stdlib zipfile + XML fallback)
# ---------------------------------------------------------------------------


def _load_xlsx_sheets(file_path: Path) -> tuple[list[tuple[str, list[list[str]]]], str]:
    try:
        import openpyxl  # type: ignore

        wb = openpyxl.load_workbook(str(file_path), read_only=True, data_only=True)
        sheets: list[tuple[str, list[list[str]]]] = []
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            rows: list[list[str]] = []
            for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
                if r_idx >= 500:
                    break
                cells = ["" if v is None else str(v) for v in row]
                if any(c.strip() for c in cells):
                    rows.append(cells)
            sheets.append((sheet_name, rows))
        wb.close()
        return sheets, "openpyxl"
    except Exception:
        pass

    sheets = []
    with zipfile.ZipFile(file_path, "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            ss_root = ET.fromstring(safe_zip_read(zf, "xl/sharedStrings.xml"))
            for si in ss_root.findall(".//{*}si"):
                shared_strings.append("".join(t.text or "" for t in si.findall(".//{*}t")))

        sheet_names: list[str] = []
        if "xl/workbook.xml" in zf.namelist():
            wb_root = ET.fromstring(safe_zip_read(zf, "xl/workbook.xml"))
            for sh in wb_root.findall(".//{*}sheet"):
                nm = sh.attrib.get("name")
                if nm:
                    sheet_names.append(nm)

        sheet_files = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        for s_idx, sheet_xml in enumerate(sheet_files):
            root = ET.fromstring(safe_zip_read(zf, sheet_xml))
            rows = []
            for row_el in root.findall(".//{*}sheetData/{*}row")[:500]:
                row_vals: list[str] = []
                for c in row_el.findall("{*}c"):
                    c_type = c.attrib.get("t", "")
                    v_el = c.find("{*}v")
                    is_el = c.find("{*}is")
                    val = ""
                    if c_type == "s" and v_el is not None and v_el.text:
                        idx = int(v_el.text)
                        val = shared_strings[idx] if 0 <= idx < len(shared_strings) else ""
                    elif c_type == "inlineStr" and is_el is not None:
                        val = "".join(t.text or "" for t in is_el.findall(".//{*}t"))
                    elif v_el is not None and v_el.text:
                        val = v_el.text
                    row_vals.append(val)
                if any(v.strip() for v in row_vals):
                    rows.append(row_vals)
            name = sheet_names[s_idx] if s_idx < len(sheet_names) else f"Sheet{s_idx + 1}"
            sheets.append((name, rows))
    return sheets, "stdlib-xlsx-xml"


def handle_xlsx(
    file_path: Path,
    mode: str,
    query: str,
    page_start: int | None,
    page_end: int | None,
    offset: int,
    max_chars: int,
    size_bytes: int,
) -> dict[str, Any]:
    sheets, parser_name = _load_xlsx_sheets(file_path)
    sheet_count = len(sheets)

    if mode == "toc":
        toc: list[dict[str, Any]] = []
        for idx, (sheet_name, rows) in enumerate(sheets, start=1):
            headers = [c.strip() for c in (rows[0] if rows else []) if c.strip()][:10]
            toc.append(
                {
                    "level": 1,
                    "title": f"Sheet {idx}: {sheet_name} ({len(rows)} rows)",
                    "sheet": sheet_name,
                    "page": idx,
                    "headers": headers,
                }
            )
        return {
            "ok": True,
            "mode": "toc",
            "filename": file_path.name,
            "ext": ".xlsx",
            "sizeBytes": size_bytes,
            "parser": parser_name,
            "sheetCount": sheet_count,
            "pageCount": sheet_count,
            "toc": toc,
            "outline": [item["title"] for item in toc],
            "hint": "使用 mode='search' 搜索工作表内容，或 mode='chunk' 指定 pageStart/pageEnd（工作表序号）读取指定表格。",
        }

    if mode == "search":
        matches: list[dict[str, Any]] = []
        if query.strip():
            q_lower = query.strip().lower()
            for s_idx, (sheet_name, rows) in enumerate(sheets, start=1):
                for r_idx, row in enumerate(rows, start=1):
                    joined = " | ".join(c.strip() for c in row if c.strip())
                    if q_lower in joined.lower():
                        matches.append(
                            {
                                "location": f"Sheet {s_idx} ({sheet_name}) Row {r_idx}",
                                "sheet": sheet_name,
                                "page": s_idx,
                                "offset": r_idx,
                                "snippet": joined[:260],
                            }
                        )
                        if len(matches) >= MAX_SEARCH_MATCHES:
                            break
                if len(matches) >= MAX_SEARCH_MATCHES:
                    break
        return {
            "ok": True,
            "mode": "search",
            "filename": file_path.name,
            "ext": ".xlsx",
            "sizeBytes": size_bytes,
            "parser": parser_name,
            "sheetCount": sheet_count,
            "query": query,
            "matchCount": len(matches),
            "matches": matches,
        }

    # mode == 'chunk'
    s_start = max(1, min(page_start or 1, max(1, sheet_count)))
    s_end = max(s_start, min(page_end or sheet_count, max(1, sheet_count)))
    selected = sheets[s_start - 1 : s_end] if sheets else []
    sections: list[str] = []
    outline: list[str] = []
    for sheet_name, rows in selected:
        outline.append(f"Sheet: {sheet_name} ({len(rows)} rows)")
        sections.append(f"## Sheet: {sheet_name}\n\n{format_markdown_table(rows) or '(空工作表)'}")
    combined = "\n\n".join(sections)
    safe_offset = max(0, min(offset, len(combined)))
    sliced = combined[safe_offset : safe_offset + max_chars]
    next_offset = safe_offset + len(sliced)
    has_more = next_offset < len(combined) or s_end < sheet_count
    return {
        "ok": True,
        "mode": "chunk",
        "filename": file_path.name,
        "ext": ".xlsx",
        "sizeBytes": size_bytes,
        "parser": parser_name,
        "sheetCount": sheet_count,
        "pageStart": s_start,
        "pageEnd": s_end,
        "outline": outline,
        "totalChars": len(combined),
        "offset": safe_offset,
        "returnedChars": len(sliced),
        "hasMore": has_more,
        "nextOffset": next_offset if next_offset < len(combined) else None,
        "text": sliced,
    }


# ---------------------------------------------------------------------------
# DOCX / HTML / CSV / Markdown / Plain Linear Formats
# ---------------------------------------------------------------------------


def extract_docx(file_path: Path) -> tuple[str, list[dict[str, Any]], str]:
    try:
        import docx  # type: ignore

        document = docx.Document(str(file_path))
        parts: list[str] = []
        toc: list[dict[str, Any]] = []
        cursor = 0
        for para in document.paragraphs:
            txt = para.text.strip()
            if not txt:
                continue
            style_name = (para.style.name if para.style else "") or ""
            m = re.search(r"Heading\s*(\d)", style_name, re.IGNORECASE)
            if m:
                level = max(1, min(6, int(m.group(1))))
                line = f"{'#' * level} {txt}"
                if level <= 3 and len(toc) < MAX_TOC_ENTRIES:
                    toc.append({"level": level, "title": txt[:120], "offset": cursor})
            else:
                line = txt
            parts.append(line)
            cursor += len(line) + 2

        for t_idx, table in enumerate(document.tables, start=1):
            rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
            md_table = format_markdown_table(rows)
            if md_table:
                block = f"### Table {t_idx}\n{md_table}"
                if len(toc) < MAX_TOC_ENTRIES:
                    toc.append({"level": 3, "title": f"Table {t_idx} ({len(rows)} rows)", "offset": cursor})
                parts.append(block)
                cursor += len(block) + 2

        return "\n\n".join(parts), toc, "python-docx"
    except Exception:
        pass

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    parts = []
    toc = []
    cursor = 0
    with zipfile.ZipFile(file_path, "r") as zf:
        xml_bytes = safe_zip_read(zf, "word/document.xml")
    root = ET.fromstring(xml_bytes)
    for p in root.findall(".//w:p", ns):
        texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
        line = "".join(texts).strip()
        if not line:
            continue
        pstyle = p.find("./w:pPr/w:pStyle", ns)
        style_val = pstyle.attrib.get(f"{{{ns['w']}}}val", "") if pstyle is not None else ""
        if "Heading" in style_val or style_val.isdigit():
            formatted = f"## {line}"
            if len(toc) < MAX_TOC_ENTRIES:
                toc.append({"level": 2, "title": line[:120], "offset": cursor})
        else:
            formatted = line
        parts.append(formatted)
        cursor += len(formatted) + 2
    return "\n\n".join(parts), toc, "stdlib-docx-xml"


def extract_csv_linear(file_path: Path, delimiter: str) -> tuple[str, list[dict[str, Any]], str]:
    text = read_text_with_fallback(file_path.read_bytes())
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    rows = [row for _, row in zip(range(500), reader)]
    toc: list[dict[str, Any]] = []
    if rows:
        toc.append({"level": 1, "title": f"列数: {len(rows[0])}, 行数: {len(rows)}", "offset": 0})
        toc.append({"level": 2, "title": "表头: " + ", ".join(rows[0][:12]), "offset": 0})
    return format_markdown_table(rows), toc, "stdlib-csv"


def extract_plain_linear(file_path: Path, ext: str) -> tuple[str, list[dict[str, Any]], str]:
    text = read_text_with_fallback(file_path.read_bytes())
    toc: list[dict[str, Any]] = []
    if ext == ".json":
        try:
            data = json.loads(text)
            text = json.dumps(data, ensure_ascii=False, indent=2)
            if isinstance(data, dict):
                for k in list(data.keys())[:40]:
                    pos = text.find(f'"{k}"')
                    toc.append({"level": 1, "title": f"Key: {k}", "offset": max(0, pos)})
            elif isinstance(data, list):
                toc.append({"level": 1, "title": f"JSON array ({len(data)} items)", "offset": 0})
        except Exception:
            pass
    else:
        cursor = 0
        for ln in text.splitlines():
            s = ln.strip()
            m = re.match(r"^(#{1,3})\s+(.+)$", s)
            if m and len(toc) < MAX_TOC_ENTRIES:
                toc.append(
                    {
                        "level": len(m.group(1)),
                        "title": m.group(2).strip()[:120],
                        "offset": cursor,
                    }
                )
            cursor += len(ln) + 1
    return text, toc, "plain"


def handle_linear_text(
    file_path: Path,
    ext: str,
    size_bytes: int,
    parser_name: str,
    title: str | None,
    full_text: str,
    toc: list[dict[str, Any]],
    mode: str,
    query: str,
    offset: int,
    max_chars: int,
) -> dict[str, Any]:
    total_chars = len(full_text)
    outline = outline_strings_from_toc(toc)

    if mode == "toc":
        return {
            "ok": True,
            "mode": "toc",
            "filename": file_path.name,
            "ext": ext,
            "sizeBytes": size_bytes,
            "parser": parser_name,
            "title": title,
            "totalChars": total_chars,
            "toc": toc[:MAX_TOC_ENTRIES],
            "outline": outline,
            "hint": "使用 mode='search' 搜索关键词定位偏移量，或 mode='chunk' 传入 offset/maxChars 精读指定章节。",
        }

    if mode == "search":
        matches = search_in_text(
            full_text,
            query,
            location_label=file_path.name,
            max_hits=MAX_SEARCH_MATCHES,
        )
        return {
            "ok": True,
            "mode": "search",
            "filename": file_path.name,
            "ext": ext,
            "sizeBytes": size_bytes,
            "parser": parser_name,
            "title": title,
            "totalChars": total_chars,
            "query": query,
            "matchCount": len(matches),
            "matches": matches,
        }

    safe_offset = max(0, min(offset, total_chars))
    sliced = full_text[safe_offset : safe_offset + max_chars]
    next_offset = safe_offset + len(sliced)
    has_more = next_offset < total_chars
    return {
        "ok": True,
        "mode": "chunk",
        "filename": file_path.name,
        "ext": ext,
        "sizeBytes": size_bytes,
        "parser": parser_name,
        "title": title,
        "outline": outline,
        "totalChars": total_chars,
        "offset": safe_offset,
        "returnedChars": len(sliced),
        "hasMore": has_more,
        "nextOffset": next_offset if has_more else None,
        "text": sliced,
    }


IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
AUDIO_EXTS = {".mp3", ".wav", ".m4a", ".ogg", ".flac"}
VIDEO_EXTS = {".mp4", ".avi", ".mkv", ".mov", ".webm"}


def _parse_png_dims(raw: bytes) -> tuple[int | None, int | None]:
    if len(raw) >= 24 and raw[:8] == b"\x89PNG\r\n\x1a\n" and raw[12:16] == b"IHDR":
        w, h = struct.unpack(">II", raw[16:24])
        return int(w), int(h)
    return None, None


def _parse_gif_info(raw: bytes) -> tuple[int | None, int | None, int]:
    if len(raw) >= 10 and raw[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", raw[6:10])
        frames = max(1, raw.count(b"\x21\xf9\x04"))
        return int(w), int(h), frames
    return None, None, 1


def _parse_jpeg_dims(raw: bytes) -> tuple[int | None, int | None]:
    if len(raw) < 4 or raw[:2] != b"\xff\xd8":
        return None, None
    i = 2
    n = len(raw)
    sof_markers = {
        0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7,
        0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF,
    }
    while i + 4 < n:
        if raw[i] != 0xFF:
            i += 1
            continue
        while i < n and raw[i] == 0xFF:
            i += 1
        if i >= n:
            break
        marker = raw[i]
        i += 1
        if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
            continue
        if i + 2 > n:
            break
        seg_len = struct.unpack(">H", raw[i : i + 2])[0]
        if seg_len < 2 or i + seg_len > n:
            break
        if marker in sof_markers and i + 7 <= n:
            h, w = struct.unpack(">HH", raw[i + 3 : i + 7])
            return int(w), int(h)
        i += seg_len
    return None, None


def _parse_webp_dims(raw: bytes) -> tuple[int | None, int | None]:
    if len(raw) < 30 or raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
        return None, None
    chunk = raw[12:16]
    if chunk == b"VP8X" and len(raw) >= 30:
        w = 1 + int.from_bytes(raw[24:27], "little")
        h = 1 + int.from_bytes(raw[27:30], "little")
        return w, h
    if chunk == b"VP8 " and len(raw) >= 30:
        w = struct.unpack("<H", raw[26:28])[0] & 0x3FFF
        h = struct.unpack("<H", raw[28:30])[0] & 0x3FFF
        return int(w), int(h)
    if chunk == b"VP8L" and len(raw) >= 25:
        bits = struct.unpack("<I", raw[21:25])[0]
        w = (bits & 0x3FFF) + 1
        h = ((bits >> 14) & 0x3FFF) + 1
        return int(w), int(h)
    return None, None


def handle_image(
    file_path: Path,
    ext: str,
    mode: str,
    query: str,
    offset: int,
    max_chars: int,
    size_bytes: int,
) -> dict[str, Any]:
    fmt = ext.lstrip(".").upper()
    width: int | None = None
    height: int | None = None
    frames = 1
    parser_name = "stdlib-image-header"

    try:
        from PIL import Image  # type: ignore

        with Image.open(str(file_path)) as im:
            fmt = (im.format or fmt).upper()
            width, height = im.size
            frames = int(getattr(im, "n_frames", 1) or 1)
            parser_name = "pillow"
    except Exception:
        with open(file_path, "rb") as fh:
            head = fh.read(min(size_bytes, 512 * 1024))
        if ext == ".png":
            width, height = _parse_png_dims(head)
        elif ext == ".gif":
            width, height, frames = _parse_gif_info(head)
        elif ext in (".jpg", ".jpeg"):
            width, height = _parse_jpeg_dims(head)
        elif ext == ".webp":
            width, height = _parse_webp_dims(head)

    dim_str = f"{width}x{height}" if width and height else "未知尺寸"
    size_kb = max(1, round(size_bytes / 1024))
    lines = [
        f"# 图片资料：{file_path.name}",
        f"- 格式：{fmt}",
        f"- 分辨率：{dim_str}",
        f"- 文件大小：{size_kb} KB ({size_bytes} bytes)",
    ]
    if ext == ".gif" or frames > 1:
        lines.append(f"- 帧数：{frames}")
    lines.append("- 说明：可通过主模型原生看图能力或预览接口查看图片内容，也可按需提议自定义 OCR/图表解析工具。")

    full_text = "\n".join(lines)
    toc = [{"level": 1, "title": f"{file_path.name} ({fmt} {dim_str})", "offset": 0}]
    res = handle_linear_text(
        file_path, ext, size_bytes, parser_name, file_path.name, full_text, toc, mode, query, offset, max_chars
    )
    res["mediaMeta"] = {
        "mediaKind": "image",
        "format": fmt,
        "width": width,
        "height": height,
        "frames": frames,
    }
    return res


def handle_av_media(
    file_path: Path,
    ext: str,
    mode: str,
    query: str,
    offset: int,
    max_chars: int,
    size_bytes: int,
) -> dict[str, Any]:
    media_kind = "audio" if ext in AUDIO_EXTS else "video"
    ffprobe_bin = shutil.which("ffprobe")
    ffmpeg_bin = shutil.which("ffmpeg")
    has_ffprobe = bool(ffprobe_bin)
    has_ffmpeg = bool(ffmpeg_bin)

    duration_sec: float | None = None
    bit_rate: int | None = None
    streams_summary: list[dict[str, Any]] = []
    parser_name = "ffprobe" if has_ffprobe else "media-stat-fallback"

    if ffprobe_bin:
        try:
            proc = subprocess.run(
                [
                    ffprobe_bin,
                    "-v",
                    "quiet",
                    "-print_format",
                    "json",
                    "-show_format",
                    "-show_streams",
                    str(file_path),
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=8,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                probe = json.loads(proc.stdout)
                fmt_obj = probe.get("format") or {}
                if fmt_obj.get("duration"):
                    duration_sec = round(float(fmt_obj["duration"]), 2)
                if fmt_obj.get("bit_rate"):
                    bit_rate = int(float(fmt_obj["bit_rate"]))
                for st in (probe.get("streams") or [])[:8]:
                    st_type = st.get("codec_type", "unknown")
                    entry: dict[str, Any] = {
                        "type": st_type,
                        "codec": st.get("codec_name", ""),
                    }
                    if st_type == "video":
                        entry["width"] = st.get("width")
                        entry["height"] = st.get("height")
                        entry["fps"] = st.get("r_frame_rate")
                    elif st_type == "audio":
                        entry["sampleRate"] = st.get("sample_rate")
                        entry["channels"] = st.get("channels")
                    streams_summary.append(entry)
        except Exception:
            parser_name = "media-stat-fallback"

    size_mb = round(size_bytes / (1024 * 1024), 2)
    dur_label = "未知"
    if duration_sec is not None:
        total_s = int(duration_sec)
        h, rem = divmod(total_s, 3600)
        m, s = divmod(rem, 60)
        dur_label = f"{h:02d}:{m:02d}:{s:02d}" if h > 0 else f"{m:02d}:{s:02d}"

    lines = [
        f"# {'音频' if media_kind == 'audio' else '视频'}资料：{file_path.name}",
        f"- 媒体类型：{media_kind} ({ext})",
        f"- 文件大小：{size_mb} MB ({size_bytes} bytes)",
        f"- 时长：{dur_label}",
        f"- ffmpeg 可用：{'是' if has_ffmpeg else '否'} | ffprobe 可用：{'是' if has_ffprobe else '否'}",
    ]
    for st in streams_summary:
        if st["type"] == "video":
            lines.append(f"- 视频轨：{st.get('codec')} {st.get('width')}x{st.get('height')} (fps={st.get('fps')})")
        elif st["type"] == "audio":
            lines.append(f"- 音频轨：{st.get('codec')} {st.get('sampleRate')}Hz {st.get('channels')}ch")
        else:
            lines.append(f"- {st['type']} 轨：{st.get('codec')}")
    if not has_ffmpeg:
        lines.append("- 说明：当前环境未检测到 ffmpeg，可直接在视频伴看台播放/捕获网课窗口，或配置语音转写 API。")
    else:
        lines.append("- 说明：支持通过 /api/media/transcribe 抽取音轨进行语音转写，或在视频伴看台配合截帧提问。")

    full_text = "\n".join(lines)
    toc = [{"level": 1, "title": f"{file_path.name} ({media_kind} · {dur_label})", "offset": 0}]
    res = handle_linear_text(
        file_path, ext, size_bytes, parser_name, file_path.name, full_text, toc, mode, query, offset, max_chars
    )
    res["mediaMeta"] = {
        "mediaKind": media_kind,
        "format": ext.lstrip(".").upper(),
        "durationSec": duration_sec,
        "bitRate": bit_rate,
        "streams": streams_summary,
        "hasFfmpeg": has_ffmpeg,
        "hasFfprobe": has_ffprobe,
    }
    return res


def extract_file(
    file_path: Path,
    mode: str = "chunk",
    query: str = "",
    page_start: int | None = None,
    page_end: int | None = None,
    offset: int = 0,
    max_chars: int = 6000,
) -> dict[str, Any]:
    if not file_path.exists():
        return {"ok": False, "error": f"File not found: {file_path}"}

    ext = file_path.suffix.lower()
    size_bytes = file_path.stat().st_size
    safe_mode = mode if mode in ("toc", "search", "chunk") else "chunk"
    safe_max_chars = max(200, min(max_chars, MAX_CHUNK_CHARS))
    safe_offset = max(0, offset)

    if ext in IMAGE_EXTS:
        return handle_image(file_path, ext, safe_mode, query, safe_offset, safe_max_chars, size_bytes)
    if ext in AUDIO_EXTS or ext in VIDEO_EXTS:
        return handle_av_media(file_path, ext, safe_mode, query, safe_offset, safe_max_chars, size_bytes)

    if ext == ".pdf":
        return handle_pdf(
            file_path, safe_mode, query, page_start, page_end, safe_offset, safe_max_chars, size_bytes
        )
    if ext == ".epub":
        return handle_epub(
            file_path, safe_mode, query, page_start, page_end, safe_offset, safe_max_chars, size_bytes
        )
    if ext == ".xlsx":
        return handle_xlsx(
            file_path, safe_mode, query, page_start, page_end, safe_offset, safe_max_chars, size_bytes
        )
    if ext == ".docx":
        full_text, toc, parser_name = extract_docx(file_path)
        return handle_linear_text(
            file_path, ext, size_bytes, parser_name, None, full_text, toc, safe_mode, query, safe_offset, safe_max_chars
        )
    if ext in (".html", ".htm"):
        raw = read_text_with_fallback(file_path.read_bytes())
        full_text, title, toc = extract_html(raw)
        return handle_linear_text(
            file_path, ext, size_bytes, "html.parser", title, full_text, toc, safe_mode, query, safe_offset, safe_max_chars
        )
    if ext == ".csv":
        full_text, toc, parser_name = extract_csv_linear(file_path, delimiter=",")
        return handle_linear_text(
            file_path, ext, size_bytes, parser_name, None, full_text, toc, safe_mode, query, safe_offset, safe_max_chars
        )
    if ext == ".tsv":
        full_text, toc, parser_name = extract_csv_linear(file_path, delimiter="\t")
        return handle_linear_text(
            file_path, ext, size_bytes, parser_name, None, full_text, toc, safe_mode, query, safe_offset, safe_max_chars
        )

    full_text, toc, parser_name = extract_plain_linear(file_path, ext)
    return handle_linear_text(
        file_path, ext, size_bytes, parser_name, None, full_text, toc, safe_mode, query, safe_offset, safe_max_chars
    )


def main() -> int:
    ap = argparse.ArgumentParser(description="Structured reference file extractor (toc/search/chunk).")
    ap.add_argument("file_path", help="Path to reference file")
    ap.add_argument("--mode", choices=["toc", "search", "chunk"], default="chunk")
    ap.add_argument("--query", default="", help="Search query when --mode=search")
    ap.add_argument("--page-start", type=int, default=None, help="1-indexed start page/chapter/sheet")
    ap.add_argument("--page-end", type=int, default=None, help="1-indexed inclusive end page/chapter/sheet")
    ap.add_argument("--offset", type=int, default=0, help="Character start offset")
    ap.add_argument("--max-chars", type=int, default=6000, help="Max characters (capped at 8000)")
    args = ap.parse_args()

    try:
        result = extract_file(
            Path(args.file_path),
            mode=args.mode,
            query=args.query,
            page_start=args.page_start,
            page_end=args.page_end,
            offset=args.offset,
            max_chars=args.max_chars,
        )
        sys.stdout.write(json.dumps(result, ensure_ascii=False))
        return 0 if result.get("ok") else 1
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
