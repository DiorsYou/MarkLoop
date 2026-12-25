"""
Multi-source academic paper search example tool for MarkLoop (圈圈划划).

Demonstrates the standard stdin-JSON -> stdout-JSON contract for approval-gated
custom Python tools stored under `<vault>/tools/`. Uses only the Python 3
standard library and requires no API keys.

Sources supported:
  - openalex  (OpenAlex Works API — broad coverage, citations, OA links)
  - arxiv     (arXiv Atom API — CS/AI/math/physics preprints & PDFs)
  - crossref  (Crossref REST API — DOIs, venues, metadata)
  - europepmc (Europe PMC REST API — biomedical & life sciences)

Input JSON on stdin:
  {
    "query": "PagedAttention vLLM",
    "sources": "auto",          // "auto" | ["openalex", "arxiv", "crossref", "europepmc"]
    "limit": 5,                 // 1..20 (default 5)
    "year_from": 2020,          // optional int
    "sort": "relevance"         // "relevance" | "citations" | "newest"
  }

Output JSON on stdout:
  {"ok": true, "query": "...", "count": 5, "source_status": {...}, "errors": [], "papers": [...]}
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
import html
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

USER_AGENT = "MarkLoop-ExampleTool/1.0 (https://github.com/DiorsYou/MarkLoop)"
ALL_SOURCES = ("openalex", "arxiv", "crossref", "europepmc")
PER_SOURCE_TIMEOUT_SEC = 5.5
MAX_ABSTRACT_CHARS = 1200

TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")
NON_ALNUM_RE = re.compile(r"[^a-z0-9\u4e00-\u9fff]+")
DOI_PREFIX_RE = re.compile(r"^https?://(?:dx\.)?doi\.org/", re.IGNORECASE)
ARXIV_VER_RE = re.compile(r"v\d+$", re.IGNORECASE)


def clean_text(raw: str | None, max_chars: int = MAX_ABSTRACT_CHARS) -> str:
    if not raw:
        return ""
    text = html.unescape(TAG_RE.sub(" ", str(raw)))
    text = WS_RE.sub(" ", text).strip()
    if max_chars > 0 and len(text) > max_chars:
        return text[: max_chars - 3].rstrip() + "..."
    return text


def normalize_doi(doi: str | None) -> str:
    if not doi:
        return ""
    return DOI_PREFIX_RE.sub("", str(doi).strip()).strip().lower()


def normalize_title(title: str | None) -> str:
    if not title:
        return ""
    return NON_ALNUM_RE.sub("", str(title).lower())


def reconstruct_abstract(inverted_index: dict | None) -> str:
    if not isinstance(inverted_index, dict) or not inverted_index:
        return ""
    positions: list[tuple[int, str]] = []
    for word, idxs in inverted_index.items():
        if not isinstance(idxs, list):
            continue
        for pos in idxs:
            if isinstance(pos, int):
                positions.append((pos, str(word)))
    if not positions:
        return ""
    positions.sort(key=lambda item: item[0])
    return clean_text(" ".join(word for _, word in positions), MAX_ABSTRACT_CHARS)


def http_get_bytes(url: str, accept: str = "application/json") -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "Accept": accept,
            "User-Agent": USER_AGENT,
        },
    )
    with urllib.request.urlopen(req, timeout=PER_SOURCE_TIMEOUT_SEC) as resp:
        return resp.read()


def query_openalex(query: str, limit: int, year_from: int | None, sort: str) -> list[dict]:
    params: dict[str, str] = {
        "search": query,
        "per-page": str(min(20, max(limit, 6))),
    }
    if sort == "citations":
        params["sort"] = "cited_by_count:desc"
    elif sort == "newest":
        params["sort"] = "publication_date:desc"
    if isinstance(year_from, int):
        params["filter"] = f"from_publication_date:{year_from}-01-01"

    url = f"https://api.openalex.org/works?{urllib.parse.urlencode(params)}"
    data = json.loads(http_get_bytes(url).decode("utf-8", errors="replace"))
    papers: list[dict] = []
    for work in data.get("results", []):
        if not isinstance(work, dict):
            continue
        authors = [
            a.get("author", {}).get("display_name", "")
            for a in (work.get("authorships") or [])[:6]
            if isinstance(a, dict)
        ]
        authors = [name for name in authors if name]
        primary_loc = work.get("primary_location") or {}
        source = primary_loc.get("source") or {}
        oa = work.get("open_access") or {}
        best_oa = work.get("best_oa_location") or {}
        pdf_url = best_oa.get("pdf_url") or oa.get("oa_url") or primary_loc.get("pdf_url") or ""
        doi = normalize_doi(work.get("doi"))
        papers.append(
            {
                "title": clean_text(work.get("display_name") or work.get("title") or "Untitled", 300),
                "authors": authors,
                "year": work.get("publication_year"),
                "venue": clean_text(source.get("display_name") or "", 140),
                "citations": work.get("cited_by_count") or 0,
                "doi": doi,
                "arxivId": "",
                "pdfUrl": pdf_url,
                "url": work.get("id") or (f"https://doi.org/{doi}" if doi else ""),
                "sources": ["openalex"],
                "abstract": reconstruct_abstract(work.get("abstract_inverted_index")),
            }
        )
    return papers


def query_arxiv(query: str, limit: int, year_from: int | None, sort: str) -> list[dict]:
    params: dict[str, str] = {
        "search_query": f"all:{query}",
        "start": "0",
        "max_results": str(min(20, max(limit, 6))),
        "sortBy": "submittedDate" if sort == "newest" else "relevance",
        "sortOrder": "descending",
    }
    url = f"https://export.arxiv.org/api/query?{urllib.parse.urlencode(params)}"
    xml_bytes = http_get_bytes(url, accept="application/atom+xml")
    root = ET.fromstring(xml_bytes)
    ns = {"atom": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}

    papers: list[dict] = []
    for entry in root.findall("atom:entry", ns):
        published = (entry.findtext("atom:published", "", ns) or "").strip()
        year = int(published[:4]) if len(published) >= 4 and published[:4].isdigit() else None
        if isinstance(year_from, int) and year is not None and year < year_from:
            continue
        raw_id = (entry.findtext("atom:id", "", ns) or "").strip()
        arxiv_id = ARXIV_VER_RE.sub("", raw_id.rsplit("/abs/", 1)[-1]) if "/abs/" in raw_id else ""
        authors = [
            clean_text(a.findtext("atom:name", "", ns), 80)
            for a in entry.findall("atom:author", ns)[:6]
        ]
        authors = [name for name in authors if name]
        doi = normalize_doi(entry.findtext("arxiv:doi", "", ns))
        pdf_url = f"https://arxiv.org/pdf/{arxiv_id}.pdf" if arxiv_id else ""
        papers.append(
            {
                "title": clean_text(entry.findtext("atom:title", "", ns) or "Untitled", 300),
                "authors": authors,
                "year": year,
                "venue": "arXiv",
                "citations": 0,
                "doi": doi,
                "arxivId": arxiv_id,
                "pdfUrl": pdf_url,
                "url": raw_id,
                "sources": ["arxiv"],
                "abstract": clean_text(entry.findtext("atom:summary", "", ns), MAX_ABSTRACT_CHARS),
            }
        )
    return papers


def query_crossref(query: str, limit: int, year_from: int | None, sort: str) -> list[dict]:
    params: dict[str, str] = {
        "query": query,
        "rows": str(min(20, max(limit, 6))),
    }
    if sort == "citations":
        params["sort"] = "is-referenced-by-count"
        params["order"] = "desc"
    elif sort == "newest":
        params["sort"] = "published"
        params["order"] = "desc"
    if isinstance(year_from, int):
        params["filter"] = f"from-pub-date:{year_from}-01-01"

    url = f"https://api.crossref.org/works?{urllib.parse.urlencode(params)}"
    data = json.loads(http_get_bytes(url).decode("utf-8", errors="replace"))
    papers: list[dict] = []
    for item in (data.get("message") or {}).get("items", []):
        if not isinstance(item, dict):
            continue
        titles = item.get("title") or []
        title = titles[0] if isinstance(titles, list) and titles else "Untitled"
        authors = []
        for a in (item.get("author") or [])[:6]:
            if not isinstance(a, dict):
                continue
            full = " ".join(p for p in (a.get("given"), a.get("family")) if p).strip()
            if full:
                authors.append(full)
        issued = (item.get("issued") or {}).get("date-parts") or [[]]
        year = issued[0][0] if issued and issued[0] and isinstance(issued[0][0], int) else None
        containers = item.get("container-title") or []
        venue = containers[0] if isinstance(containers, list) and containers else ""
        doi = normalize_doi(item.get("DOI"))
        papers.append(
            {
                "title": clean_text(title, 300),
                "authors": authors,
                "year": year,
                "venue": clean_text(venue, 140),
                "citations": item.get("is-referenced-by-count") or 0,
                "doi": doi,
                "arxivId": "",
                "pdfUrl": "",
                "url": item.get("URL") or (f"https://doi.org/{doi}" if doi else ""),
                "sources": ["crossref"],
                "abstract": clean_text(item.get("abstract"), MAX_ABSTRACT_CHARS),
            }
        )
    return papers


def query_europepmc(query: str, limit: int, year_from: int | None, sort: str) -> list[dict]:
    q = f"({query}) AND FIRST_PDATE:[{year_from}-01-01 TO 2100-12-31]" if isinstance(year_from, int) else query
    params: dict[str, str] = {
        "query": q,
        "format": "json",
        "resultType": "core",
        "pageSize": str(min(20, max(limit, 6))),
    }
    if sort == "citations":
        params["sort"] = "CITED desc"
    elif sort == "newest":
        params["sort"] = "P_PDATE_D desc"

    url = f"https://www.ebi.ac.uk/europepmc/webservices/rest/search?{urllib.parse.urlencode(params)}"
    data = json.loads(http_get_bytes(url).decode("utf-8", errors="replace"))
    papers: list[dict] = []
    for item in (data.get("resultList") or {}).get("result", []):
        if not isinstance(item, dict):
            continue
        raw_authors = (item.get("authorString") or "").split(",")
        authors = [a.strip().rstrip(".") for a in raw_authors[:6] if a.strip()]
        pub_year = item.get("pubYear")
        year = int(pub_year) if isinstance(pub_year, str) and pub_year.isdigit() else None
        doi = normalize_doi(item.get("doi"))
        pmcid = (item.get("pmcid") or "").strip()
        pdf_url = f"https://europepmc.org/articles/{pmcid}?pdf=render" if pmcid else ""
        page_url = f"https://europepmc.org/article/{item.get('source', 'MED')}/{item.get('id', '')}" if item.get("id") else ""
        papers.append(
            {
                "title": clean_text(item.get("title") or "Untitled", 300),
                "authors": authors,
                "year": year,
                "venue": clean_text(item.get("journalTitle") or "", 140),
                "citations": item.get("citedByCount") or 0,
                "doi": doi,
                "arxivId": "",
                "pdfUrl": pdf_url,
                "url": page_url or (f"https://doi.org/{doi}" if doi else ""),
                "sources": ["europepmc"],
                "abstract": clean_text(item.get("abstractText"), MAX_ABSTRACT_CHARS),
            }
        )
    return papers


SOURCE_HANDLERS = {
    "openalex": query_openalex,
    "arxiv": query_arxiv,
    "crossref": query_crossref,
    "europepmc": query_europepmc,
}


def merge_and_deduplicate(items: list[dict], sort: str, limit: int) -> list[dict]:
    merged: list[dict] = []
    by_doi: dict[str, int] = {}
    by_title: dict[str, int] = {}

    for paper in items:
        doi = paper.get("doi") or ""
        tkey = normalize_title(paper.get("title"))
        idx = by_doi.get(doi) if doi else None
        if idx is None and tkey:
            idx = by_title.get(tkey)

        if idx is None:
            idx = len(merged)
            merged.append(paper)
        else:
            existing = merged[idx]
            for src in paper.get("sources", []):
                if src not in existing["sources"]:
                    existing["sources"].append(src)
            if (paper.get("citations") or 0) > (existing.get("citations") or 0):
                existing["citations"] = paper["citations"]
            if not existing.get("doi") and doi:
                existing["doi"] = doi
            if not existing.get("arxivId") and paper.get("arxivId"):
                existing["arxivId"] = paper["arxivId"]
            if not existing.get("pdfUrl") and paper.get("pdfUrl"):
                existing["pdfUrl"] = paper["pdfUrl"]
            if not existing.get("venue") and paper.get("venue"):
                existing["venue"] = paper["venue"]
            if len(paper.get("abstract") or "") > len(existing.get("abstract") or ""):
                existing["abstract"] = paper["abstract"]
            if not existing.get("authors") and paper.get("authors"):
                existing["authors"] = paper["authors"]
            if not existing.get("year") and paper.get("year"):
                existing["year"] = paper["year"]

        if doi:
            by_doi[doi] = idx
        if tkey:
            by_title[tkey] = idx

    if sort == "citations":
        merged.sort(key=lambda p: (p.get("citations") or 0, p.get("year") or 0), reverse=True)
    elif sort == "newest":
        merged.sort(key=lambda p: (p.get("year") or 0, p.get("citations") or 0), reverse=True)
    else:
        merged.sort(key=lambda p: (len(p.get("sources") or []), p.get("citations") or 0), reverse=True)

    return merged[:limit]


def resolve_sources(raw_sources: object) -> list[str]:
    if raw_sources is None or raw_sources == "auto" or raw_sources == "all":
        return list(ALL_SOURCES)
    if isinstance(raw_sources, str):
        parts = [s.strip().lower() for s in raw_sources.split(",") if s.strip()]
    elif isinstance(raw_sources, list):
        parts = [str(s).strip().lower() for s in raw_sources if str(s).strip()]
    else:
        parts = []
    valid = [s for s in parts if s in SOURCE_HANDLERS]
    return list(dict.fromkeys(valid)) or list(ALL_SOURCES)


def main() -> None:
    raw = sys.stdin.read().strip()
    try:
        payload = json.loads(raw) if raw else {}
    except json.JSONDecodeError as exc:
        print(json.dumps({"ok": False, "error": f"Invalid JSON input: {exc}"}, ensure_ascii=False))
        return

    query = str(payload.get("query") or "").strip()
    if not query:
        print(json.dumps({"ok": False, "error": "Missing required field: query"}, ensure_ascii=False))
        return

    try:
        limit = max(1, min(20, int(payload.get("limit", 5))))
    except (TypeError, ValueError):
        limit = 5

    year_from_raw = payload.get("year_from")
    year_from = (
        int(year_from_raw)
        if isinstance(year_from_raw, int) and 1900 <= year_from_raw <= 2100
        else None
    )

    sort_raw = str(payload.get("sort") or "relevance").strip().lower()
    sort = sort_raw if sort_raw in ("relevance", "citations", "newest") else "relevance"
    sources = resolve_sources(payload.get("sources"))

    collected: list[dict] = []
    source_status: dict[str, dict] = {}
    errors: list[str] = []

    with ThreadPoolExecutor(max_workers=len(sources)) as pool:
        future_map = {
            pool.submit(SOURCE_HANDLERS[src], query, limit, year_from, sort): src
            for src in sources
        }
        for fut in as_completed(future_map):
            src = future_map[fut]
            try:
                rows = fut.result()
                collected.extend(rows)
                source_status[src] = {"ok": True, "count": len(rows)}
            except (urllib.error.URLError, TimeoutError, OSError, ValueError, ET.ParseError) as exc:
                source_status[src] = {"ok": False, "error": str(exc)}
                errors.append(f"{src}: {exc}")

    papers = merge_and_deduplicate(collected, sort=sort, limit=limit)
    print(
        json.dumps(
            {
                "ok": len(papers) > 0 or len(errors) < len(sources),
                "query": query,
                "count": len(papers),
                "source_status": source_status,
                "errors": errors,
                "papers": papers,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
