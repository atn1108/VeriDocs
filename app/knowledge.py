from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

from app.config import DOC_TYPES_PATH, KB_CHUNKS_PATH, PROCEDURES_PATH


class KnowledgeBase:
    def __init__(self) -> None:
        self.procedures_data: Dict[str, Any] = {}
        self.procedures_by_code: Dict[str, Dict[str, Any]] = {}
        self.doc_types: List[Dict[str, Any]] = []
        self.doc_types_by_id: Dict[str, Dict[str, Any]] = {}
        self.kb_chunks: List[Dict[str, Any]] = []
        self.reload()

    def reload(self) -> None:
        if PROCEDURES_PATH.exists():
            self.procedures_data = json.loads(PROCEDURES_PATH.read_text(encoding="utf-8"))
            self.procedures_by_code = {
                p["procedure_code"]: p for p in self.procedures_data.get("procedures", [])
            }
        if DOC_TYPES_PATH.exists():
            dt = json.loads(DOC_TYPES_PATH.read_text(encoding="utf-8"))
            self.doc_types = dt.get("document_types", [])
            self.doc_types_by_id = {d["doc_type"]: d for d in self.doc_types}

        self.kb_chunks = []
        if KB_CHUNKS_PATH.exists():
            with KB_CHUNKS_PATH.open("r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if line:
                        try:
                            self.kb_chunks.append(json.loads(line))
                        except json.JSONDecodeError:
                            pass

    def list_procedures(self) -> List[Dict[str, Any]]:
        return list(self.procedures_by_code.values())

    def get_procedure(self, code: Optional[str]) -> Optional[Dict[str, Any]]:
        if not code:
            return None
        return self.procedures_by_code.get(code.strip().upper())

    def classify_text(self, text: str) -> tuple[str, float]:
        """Classify document type by keyword matching against document_types.json."""
        norm = re.sub(r"\s+", " ", text.lower()).strip()
        if not norm:
            return "unknown", 0.0
        best_type = "unknown"
        best_hits = 0
        for dt in self.doc_types:
            hits = sum(1 for kw in dt.get("keywords", []) if kw.lower() in norm)
            if hits > best_hits:
                best_hits = hits
                best_type = dt["doc_type"]
        if best_hits == 0:
            return "unknown", 0.0
        # Simple calibrated confidence from keyword hits
        conf = min(0.95, 0.58 + 0.12 * best_hits)
        return best_type, round(conf, 2)

    def search_chunks(self, query: str, top_k: int = 3) -> List[Dict[str, Any]]:
        """Word-boundary retrieval with Vietnamese stopword filtering over KB chunks."""
        if not self.kb_chunks or not query.strip():
            return []
        stopwords = {
            "là", "của", "và", "có", "cho", "tôi", "mình", "anh", "chị", "bác", "bạn",
            "ai", "gì", "sao", "nào", "đâu", "khi", "thế", "như", "vậy", "được", "không",
            "chưa", "rồi", "này", "đó", "một", "các", "những", "với", "tại", "từ", "đến",
            "về", "trên", "dưới", "trong", "ngoài", "để", "nếu", "thì", "mà", "hay", "hoặc",
            "nhưng", "vì", "do", "nên", "cũng", "đang", "đã", "sẽ", "làm", "xem", "xin",
            "tồn", "tại", "về", "việc",
        }
        tokens = list(dict.fromkeys(
            t for t in re.findall(r"\w+", query.lower()) if len(t) >= 2 and t not in stopwords
        ))
        if not tokens:
            return []
        scored: List[tuple[float, Dict[str, Any]]] = []
        for ch in self.kb_chunks:
            text_l = (ch.get("text", "") + " " + ch.get("topic", "")).lower()
            words = set(re.findall(r"\w+", text_l))
            topic_words = set(re.findall(r"\w+", ch.get("topic", "").lower()))
            matched = sum(1 for t in tokens if t in words)
            topic_matched = sum(1 for t in tokens if t in topic_words)
            ratio = matched / len(tokens)
            if (len(tokens) >= 2 and (matched < 2 or ratio < 0.45)) or matched == 0:
                continue
            score = matched + topic_matched * 1.5 + ratio
            scored.append((score, ch))
        scored.sort(key=lambda x: x[0], reverse=True)
        return [
            {
                "chunk_id": ch["chunk_id"],
                "legal_code": ch.get("legal_code"),
                "topic": ch.get("topic"),
                "source_url": ch.get("source_url"),
                "excerpt": ch.get("text", "")[:320],
            }
            for _, ch in scored[:top_k]
        ]


kb = KnowledgeBase()
