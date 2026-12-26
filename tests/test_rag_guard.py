from __future__ import annotations

import json
from pathlib import Path

from app.knowledge import kb
from app.vnpt_adapters import SmartBotClient

KB_CHUNKS = Path(__file__).resolve().parent.parent / "legal_docs" / "kb_chunks.jsonl"


def test_kb_chunks_have_required_citation_metadata():
    assert KB_CHUNKS.exists()
    rows = [json.loads(line) for line in KB_CHUNKS.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(rows) >= 700
    for row in rows[:50]:
        assert row.get("chunk_id")
        assert row.get("legal_code")
        assert row.get("source_url")
        assert row.get("extracted_at")
        assert row.get("text")


def test_rag_retrieves_expected_legal_codes():
    cases = [
        ("Luật Căn cước quy định số định danh cá nhân", "26/2023/QH15"),
        ("bỏ sổ hộ khẩu giấy khi làm thủ tục", "104/2022/NĐ-CP"),
        ("quyền sử dụng đất giấy chứng nhận", "31/2024/QH15"),
        ("bảo hiểm xã hội người lao động", "41/2024/QH15"),
    ]
    for query, expected_code in cases:
        hits = kb.search_chunks(query, top_k=5)
        codes = {h.get("legal_code") for h in hits}
        assert expected_code in codes, f"Expected {expected_code} for '{query}', got {codes}"


def test_smartbot_abstains_without_evidence():
    bot = SmartBotClient(mock_mode=True)
    ans = bot.answer("xyzqwerty12345 không tồn tại", {"procedure_code": None, "issues": [], "guidance": {}})
    assert ans["grounded"] is False
    assert ans["citations"] == []
    assert "Chưa có thông tin xác thực" in ans["reply"]


def test_procedures_have_review_status_metadata():
    procs = kb.list_procedures()
    assert len(procs) >= 14
    statuses = {p.get("review_status") for p in procs}
    assert "mvp_candidate" in statuses
    assert "draft" in statuses
    mvp_count = sum(1 for p in procs if p.get("review_status") == "mvp_candidate")
    assert 3 <= mvp_count <= 5
