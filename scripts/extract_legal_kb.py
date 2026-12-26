#!/usr/bin/env python3
"""
Extract text from downloaded official PDFs in ./legal_docs/pdfs/
and build RAG-ready JSONL chunks for SmartBot / VeriDocs Knowledge Base.

Outputs:
  - legal_docs/texts/<slug>.txt      : Full extracted text per PDF
  - legal_docs/kb_chunks.jsonl       : Chunked records with source metadata (for SmartBot/RAG)
  - legal_docs/extraction_report.json: Extraction summary & per-file stats
"""

from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path
from typing import Dict, List

BASE_DIR = Path(__file__).resolve().parent.parent
LEGAL_DIR = BASE_DIR / "legal_docs"
PDF_DIR = LEGAL_DIR / "pdfs"
TEXT_DIR = LEGAL_DIR / "texts"
INDEX_PATH = LEGAL_DIR / "index.json"
CHUNKS_PATH = LEGAL_DIR / "kb_chunks.jsonl"
REPORT_PATH = LEGAL_DIR / "extraction_report.json"

CHUNK_TARGET_CHARS = 1200
CHUNK_OVERLAP_CHARS = 180


def extract_pdf_text(pdf_path: Path) -> tuple[str, int, str]:
    """Return (text, page_count, method)."""
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(str(pdf_path))
        pages = []
        for idx, page in enumerate(reader.pages, start=1):
            raw = page.extract_text() or ""
            raw = re.sub(r"[ \t]+", " ", raw)
            raw = re.sub(r"\n{3,}", "\n\n", raw).strip()
            if raw:
                pages.append(f"[Trang {idx}]\n{raw}")
        return "\n\n".join(pages), len(reader.pages), "pypdf"
    except Exception as exc:
        return "", 0, f"error:{type(exc).__name__}: {exc}"


def split_into_chunks(text: str, target: int = CHUNK_TARGET_CHARS, overlap: int = CHUNK_OVERLAP_CHARS) -> List[str]:
    text = text.strip()
    if not text:
        return []
    # Prefer splitting at "Điều X." boundaries when present
    paragraphs = re.split(r"\n+(?=(?:Điều\s+\d+[\.:]|Chương\s+[IVXLC]+|Mục\s+\d+|\[Trang\s+\d+\]))|\n{2,}", text)
    chunks: List[str] = []
    current = ""
    for para in paragraphs:
        p = para.strip()
        if not p:
            continue
        if len(current) + len(p) + 2 <= target:
            current = f"{current}\n\n{p}".strip() if current else p
        else:
            if current:
                chunks.append(current)
            if len(p) <= target:
                tail = current[-overlap:].strip() if (current and overlap > 0) else ""
                current = f"{tail}\n\n{p}".strip() if tail else p
            else:
                # Hard-slice very long paragraph
                start = 0
                while start < len(p):
                    end = min(len(p), start + target)
                    chunks.append(p[start:end].strip())
                    if end >= len(p):
                        break
                    start = max(0, end - overlap)
                current = ""
    if current:
        chunks.append(current)
    return [c for c in chunks if len(c) >= 40]


def main() -> int:
    TEXT_DIR.mkdir(parents=True, exist_ok=True)
    if not INDEX_PATH.exists():
        print(f"[!] Missing {INDEX_PATH}")
        return 1

    index = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    docs = index.get("documents", [])

    report_items: List[Dict[str, object]] = []
    all_chunks: List[Dict[str, object]] = []

    for doc in docs:
        slug = doc["slug"]
        code = doc.get("code", "")
        topic = doc.get("topic", "")
        role = doc.get("role_in_veridocs", "")
        pdf_files = doc.get("pdf_files") or []
        if not pdf_files:
            report_items.append({"slug": slug, "code": code, "status": "no_pdf", "chars": 0, "chunks": 0})
            continue

        pdf_path = BASE_DIR / pdf_files[0]
        if not pdf_path.exists():
            report_items.append({"slug": slug, "code": code, "status": "missing_file", "chars": 0, "chunks": 0})
            continue

        text, pages, method = extract_pdf_text(pdf_path)
        txt_path = TEXT_DIR / f"{slug}.txt"
        txt_path.write_text(text, encoding="utf-8")

        chunks = split_into_chunks(text) if text else []
        status = "ok" if len(text) >= 200 else ("scanned_or_empty" if method == "pypdf" else "failed")

        source_url = (doc.get("pdf_urls") or [None])[0] or doc.get("tvpl_url") or doc.get("tvpl_search_url")
        for idx, ch in enumerate(chunks, start=1):
            all_chunks.append(
                {
                    "chunk_id": f"{slug}#{idx:04d}",
                    "slug": slug,
                    "legal_code": code,
                    "topic": topic,
                    "role_in_veridocs": role,
                    "source_url": source_url,
                    "extracted_at": time.strftime("%Y-%m-%d"),
                    "text": ch,
                }
            )

        report_items.append(
            {
                "slug": slug,
                "code": code,
                "pages": pages,
                "chars": len(text),
                "chunks": len(chunks),
                "method": method,
                "status": status,
                "text_file": str(txt_path.relative_to(BASE_DIR)).replace("\\", "/"),
            }
        )
        print(f"[{status:16}] {code:16} | pages={pages:3} | chars={len(text):7,} | chunks={len(chunks):3}")

    with CHUNKS_PATH.open("w", encoding="utf-8") as f:
        for row in all_chunks:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S+07:00"),
        "total_docs": len(report_items),
        "text_ok": sum(1 for r in report_items if r["status"] == "ok"),
        "scanned_or_empty": sum(1 for r in report_items if r["status"] == "scanned_or_empty"),
        "total_chunks": len(all_chunks),
        "items": report_items,
    }
    REPORT_PATH.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n[DONE] text_ok={report['text_ok']}/{report['total_docs']}, scanned_or_empty={report['scanned_or_empty']}, total_chunks={report['total_chunks']}")
    print(f"       Chunks: {CHUNKS_PATH}")
    print(f"       Report: {REPORT_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
