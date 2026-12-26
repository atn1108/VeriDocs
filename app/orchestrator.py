from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import DISCLAIMER_TEXT, MIN_CONFIDENCE
from app.knowledge import kb
from app.models import GuidanceBlock, Outcome, SessionStatus, Severity, ValidationIssue
from app.validation_engine import validate_dossier
from app.vnpt_adapters import SmartReaderClient

smartreader = SmartReaderClient()


def run_pipeline(
    session_id: str,
    files: List[Dict[str, Any]],
    procedure_code: Optional[str] = None,
    mock_override: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Execute VeriDocs 8-step state machine:
      UPLOADED -> PREPROCESSING -> OCR_EXTRACTING -> CLASSIFYING
      -> CONFIDENCE & SCOPE GATE -> (Branch A: VALIDATING | Branch B: GUIDANCE_FALLBACK)
      -> COMPLETED
    """
    if not files:
        return {
            "session_id": session_id,
            "status": SessionStatus.COMPLETED.value,
            "outcome": Outcome.NEEDS_REUPLOAD.value,
            "disclaimer": DISCLAIMER_TEXT,
            "procedure": None,
            "documents": [],
            "checklist": [],
            "issues": [
                ValidationIssue(
                    rule_id="NO_FILES_UPLOADED",
                    severity=Severity.ERROR,
                    message="Chưa có tệp hồ sơ nào được tải lên.",
                    suggestion="Vui lòng tải ít nhất một ảnh chụp (JPG/PNG/WEBP) hoặc tệp PDF.",
                ).model_dump()
            ],
            "guidance": GuidanceBlock(
                receiving_agency="UBND cấp xã / Trung tâm Phục vụ hành chính công cấp xã",
                notes="Tải ảnh hoặc PDF rõ nét để hệ thống kiểm tra sơ bộ.",
            ).model_dump(),
        }

    # Step 2: Check preprocessing quality gate
    bad_files = [f for f in files if not f.get("quality_ok")]
    if bad_files:
        issues = [
            ValidationIssue(
                rule_id="LOW_QUALITY_UPLOAD",
                severity=Severity.ERROR,
                message=f"Tệp '{f['original_filename']}' chưa đủ chất lượng để đọc: {f.get('quality_reason') or 'File lỗi hoặc quá nhỏ'}.",
                suggestion="Vui lòng chụp/tải lại bản rõ nét, đủ góc, không mờ hoặc lóa sáng.",
            ).model_dump()
            for f in bad_files
        ]
        return {
            "session_id": session_id,
            "status": SessionStatus.COMPLETED.value,
            "outcome": Outcome.NEEDS_REUPLOAD.value,
            "disclaimer": DISCLAIMER_TEXT,
            "procedure": None,
            "documents": [],
            "checklist": [],
            "issues": issues,
            "guidance": GuidanceBlock(
                notes="Cần tải lại tài liệu đạt chất lượng tối thiểu trước khi AI đánh giá."
            ).model_dump(),
        }

    # Step 3 & 4: OCR + Classification & Extraction
    override_docs = mock_override.get("documents") if isinstance(mock_override, dict) else None
    processed_docs: List[Dict[str, Any]] = []
    for idx, f in enumerate(files):
        ov = override_docs[idx] if (isinstance(override_docs, list) and idx < len(override_docs)) else None
        ocr = smartreader.process_file(Path(f["storage_path"]), f["original_filename"], mock_override=ov)
        processed_docs.append(
            {
                "file_id": f["id"],
                "original_filename": f["original_filename"],
                "doc_type": ocr.doc_type,
                "confidence": ocr.confidence,
                "fields": ocr.fields,
                "summary": ocr.summary,
                "adapter_mode": ocr.adapter_mode,
            }
        )

    # Step 5: Confidence & Scope Gate
    proc = kb.get_procedure(procedure_code)
    avg_conf = sum(d["confidence"] for d in processed_docs) / len(processed_docs)
    all_unknown = all(d["doc_type"] == "unknown" for d in processed_docs)

    if not proc or not proc.get("is_mvp_supported") or all_unknown or avg_conf < MIN_CONFIDENCE:
        # Branch B: GUIDANCE_FALLBACK (Case C - Out of scope / insufficient confidence)
        reasons: List[str] = []
        if not proc:
            reasons.append("Chưa xác định được thủ tục nằm trong phạm vi MVP.")
        elif not proc.get("is_mvp_supported"):
            reasons.append(f"Thủ tục {proc.get('procedure_code')} hiện ngoài phạm vi tự động kiểm tra của MVP.")
        if all_unknown:
            reasons.append("Chưa nhận diện được loại giấy tờ phù hợp từ tài liệu tải lên.")
        if avg_conf < MIN_CONFIDENCE:
            reasons.append(f"Độ tin cậy nhận dạng trung bình ({avg_conf:.0%}) thấp hơn ngưỡng an toàn ({MIN_CONFIDENCE:.0%}).")

        questions = [
            "Thành phần hồ sơ cụ thể cho trường hợp của tôi gồm những giấy tờ bản chính/bản sao nào?",
            "Có thể nộp trực tuyến qua Cổng Dịch vụ công quốc gia hoặc dùng VNeID thay thế bản giấy không?",
            "Thời hạn giải quyết dự kiến và lệ phí (nếu có) là bao nhiêu?",
        ]
        guidance = GuidanceBlock(
            receiving_agency=(
                proc["receiving_agency"]["name"]
                if proc
                else "UBND cấp xã / Trung tâm Phục vụ hành chính công địa phương (hoặc Cổng Dịch vụ công quốc gia)"
            ),
            non_territorial=(proc["receiving_agency"].get("non_territorial") if proc else None),
            notes="Hệ thống không tự suy diễn khi thiếu căn cứ. Vui lòng hỏi cán bộ tiếp nhận hoặc tải lại ảnh rõ nét hơn.",
            manual_verification_notes=(proc.get("manual_verification_notes", []) if proc else []),
            questions_for_officer=questions,
            legal_basis=(proc.get("source", {}).get("legal_basis") if proc else None),
            source_url=(proc.get("source", {}).get("source_url") if proc else "https://dichvucong.gov.vn"),
        )
        return {
            "session_id": session_id,
            "status": SessionStatus.COMPLETED.value,
            "branch": SessionStatus.GUIDANCE_FALLBACK.value,
            "outcome": Outcome.OUT_OF_SCOPE_OR_UNVERIFIED.value,
            "avg_confidence": round(avg_conf, 2),
            "disclaimer": DISCLAIMER_TEXT,
            "procedure": (
                {
                    "code": proc["procedure_code"],
                    "name": proc["procedure_name"],
                    "source_url": proc["source"]["source_url"],
                    "legal_basis": proc["source"]["legal_basis"],
                }
                if proc
                else None
            ),
            "documents": processed_docs,
            "checklist": [],
            "issues": [
                ValidationIssue(
                    rule_id="FALLBACK_INSUFFICIENT_CONFIDENCE_OR_SCOPE",
                    severity=Severity.WARNING,
                    message=" ".join(reasons),
                    suggestion="Chuyển sang hướng dẫn hành chính an toàn: mang giấy tờ đến cơ quan có thẩm quyền hoặc tải lại bản rõ hơn.",
                ).model_dump()
            ],
            "guidance": guidance.model_dump(),
        }

    # Branch A: VALIDATING (Deterministic Rule Engine)
    issues, checklist = validate_dossier(proc, processed_docs, min_confidence=MIN_CONFIDENCE)
    has_blocking = any(i.severity in (Severity.ERROR, Severity.WARNING) for i in issues)
    outcome = Outcome.NEEDS_FIX if has_blocking else Outcome.PASS_PRECHECK

    guidance = GuidanceBlock(
        receiving_agency=proc["receiving_agency"]["name"],
        non_territorial=proc["receiving_agency"].get("non_territorial"),
        notes=proc["receiving_agency"].get("notes"),
        manual_verification_notes=proc.get("manual_verification_notes", []),
        questions_for_officer=(
            ["Kiểm tra lại các mục bị cảnh báo trước khi nộp hồ sơ chính thức."] if has_blocking else []
        ),
        legal_basis=proc["source"]["legal_basis"],
        source_url=proc["source"]["source_url"],
    )
    return {
        "session_id": session_id,
        "status": SessionStatus.COMPLETED.value,
        "branch": SessionStatus.VALIDATING.value,
        "outcome": outcome.value,
        "avg_confidence": round(avg_conf, 2),
        "disclaimer": DISCLAIMER_TEXT,
        "procedure": {
            "code": proc["procedure_code"],
            "name": proc["procedure_name"],
            "source_url": proc["source"]["source_url"],
            "legal_basis": proc["source"]["legal_basis"],
            "last_updated_at": kb.procedures_data.get("last_updated_at"),
        },
        "documents": processed_docs,
        "checklist": checklist,
        "issues": [i.model_dump() for i in issues],
        "guidance": guidance.model_dump(),
    }
