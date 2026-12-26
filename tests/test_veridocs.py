from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _dummy_png(size: int = 256) -> bytes:
    return b"\x89PNG\r\n\x1a\n" + b"\x00" * size


def test_health_and_daily_procedures():
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["procedures_loaded"] >= 8
    assert body["doc_types_loaded"] >= 10
    assert body["kb_chunks_loaded"] >= 100

    p = client.get("/api/v1/procedures")
    assert p.status_code == 200
    codes = {x["procedure_code"] for x in p.json()["procedures"]}
    assert {"TTHC-01", "TTHC-02", "TTHC-03", "TTHC-04", "TTHC-05", "TTHC-06", "TTHC-07", "TTHC-08"} <= codes


def test_consent_required():
    r = client.post("/api/v1/sessions", json={"procedure_code": "TTHC-01", "consent_accepted": False})
    assert r.status_code == 400


def test_case_a_pass_precheck_ct07():
    s = client.post("/api/v1/sessions", json={"procedure_code": "TTHC-05", "consent_accepted": True}).json()
    sid = s["session_id"]

    client.post(f"/api/v1/sessions/{sid}/files", files={"file": ("cccd_front.png", _dummy_png(), "image/png")})
    client.post(f"/api/v1/sessions/{sid}/files", files={"file": ("to_khai_ct01.png", _dummy_png(), "image/png")})

    res = client.post(f"/api/v1/sessions/{sid}/analyze").json()
    assert res["outcome"] == "PASS_PRECHECK"
    assert res["branch"] == "VALIDATING"

    # Chat grounded on session + legal KB
    chat = client.post(f"/api/v1/sessions/{sid}/chat", json={"message": "Tôi nộp hồ sơ này ở đâu? Luật căn cước quy định gì?"}).json()
    assert chat["grounded"] is True

    # Delete session & PII
    d = client.delete(f"/api/v1/sessions/{sid}").json()
    assert d["status"] == "DELETED"
    assert d["removed_files"] == 2


def test_case_b_needs_fix_missing_and_mismatch():
    s = client.post("/api/v1/sessions", json={"procedure_code": "TTHC-02", "consent_accepted": True}).json()
    sid = s["session_id"]

    client.post(f"/api/v1/sessions/{sid}/files", files={"file": ("cccd.png", _dummy_png(), "image/png")})
    client.post(f"/api/v1/sessions/{sid}/files", files={"file": ("to_khai_khai_sinh.png", _dummy_png(), "image/png")})

    override = {
        "documents": [
            {
                "doc_type": "cccd",
                "confidence": 0.94,
                "fields": [
                    {"name": "id_number", "value": "001200012345", "confidence": 0.94},
                    {"name": "full_name", "value": "Nguyễn Văn A", "confidence": 0.93},
                ],
            },
            {
                "doc_type": "to_khai_khai_sinh",
                "confidence": 0.90,
                "fields": [
                    {"name": "applicant_full_name", "value": "Nguyễn Văn B", "confidence": 0.90},
                    {"name": "child_full_name", "value": "Nguyễn Minh C", "confidence": 0.90},
                    {"name": "child_dob", "value": "15/06/2026", "confidence": 0.90},
                ],
            },
        ]
    }
    res = client.post(f"/api/v1/sessions/{sid}/analyze", json={"mock_override": override}).json()
    assert res["outcome"] == "NEEDS_FIX"
    rule_ids = {i["rule_id"] for i in res["issues"]}
    assert "MISSING_DOC_GIAY_CHUNG_SINH" in rule_ids
    assert "BIRTH_PARENT_NAME_MATCH" in rule_ids
    client.delete(f"/api/v1/sessions/{sid}")


def test_case_c_fallback_low_confidence():
    s = client.post("/api/v1/sessions", json={"procedure_code": "TTHC-01", "consent_accepted": True}).json()
    sid = s["session_id"]

    client.post(f"/api/v1/sessions/{sid}/files", files={"file": ("anh_mo.png", _dummy_png(), "image/png")})
    res = client.post(
        f"/api/v1/sessions/{sid}/analyze",
        json={"mock_override": {"documents": [{"doc_type": "unknown", "confidence": 0.40, "fields": []}]}},
    ).json()
    assert res["outcome"] == "OUT_OF_SCOPE_OR_UNVERIFIED"
    assert res["branch"] == "GUIDANCE_FALLBACK"
    assert len(res["guidance"]["questions_for_officer"]) >= 2
    client.delete(f"/api/v1/sessions/{sid}")
