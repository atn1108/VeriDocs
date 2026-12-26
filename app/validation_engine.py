from __future__ import annotations

import re
import unicodedata
from datetime import datetime
from typing import Any, Dict, List, Tuple

from app.models import Severity, ValidationIssue


def normalize_text(value: Any) -> str:
    if value is None:
        return ""
    s = unicodedata.normalize("NFC", str(value)).strip().lower()
    return re.sub(r"\s+", " ", s)


def is_valid_date_ddmmyyyy(value: str) -> bool:
    try:
        datetime.strptime(value.strip(), "%d/%m/%Y")
        return True
    except ValueError:
        return False


def validate_dossier(
    procedure: Dict[str, Any],
    documents: List[Dict[str, Any]],
    min_confidence: float = 0.75,
) -> Tuple[List[ValidationIssue], List[Dict[str, Any]]]:
    """
    Run deterministic rule-based validation for a single procedure.
    Returns (issues, checklist_summary).
    """
    issues: List[ValidationIssue] = []
    checklist: List[Dict[str, Any]] = []
    citation = procedure.get("source", {}).get("legal_basis")

    # Group extracted fields by doc_type (keep highest-confidence value when multiple docs of same type)
    docs_by_type: Dict[str, List[Dict[str, Any]]] = {}
    for d in documents:
        dt = d.get("doc_type") or "unknown"
        docs_by_type.setdefault(dt, []).append(d)

    def get_field(doc_type: str, field_name: str) -> tuple[Any, float]:
        best_val = None
        best_conf = 0.0
        for d in docs_by_type.get(doc_type, []):
            for f in d.get("fields", []):
                if f.get("name") == field_name:
                    val = f.get("value")
                    conf = float(f.get("confidence", 0.0))
                    if val is not None and str(val).strip() and conf >= best_conf:
                        best_val = val
                        best_conf = conf
        return best_val, best_conf

    # 1. COMPLETENESS: required documents
    for req in procedure.get("required_documents", []):
        dt = req["doc_type"]
        present = dt in docs_by_type
        mandatory = bool(req.get("mandatory", False))
        checklist.append(
            {
                "doc_type": dt,
                "label": req.get("label", dt),
                "mandatory": mandatory,
                "accept_copy": bool(req.get("accept_copy", False)),
                "status": "PRESENT" if present else ("MISSING" if mandatory else "OPTIONAL_MISSING"),
            }
        )
        if mandatory and not present:
            issues.append(
                ValidationIssue(
                    rule_id=f"MISSING_DOC_{dt.upper()}",
                    severity=Severity.ERROR,
                    doc_type=dt,
                    message=f"Chưa tìm thấy giấy tờ bắt buộc: {req.get('label', dt)}.",
                    suggestion="Vui lòng tải lên ảnh/PDF rõ nét của giấy tờ này hoặc chuẩn bị bản gốc/bản sao theo yêu cầu khi đi nộp.",
                    citation_source=citation,
                )
            )

    # 2. REQUIRED_FIELDS & 3. FORMAT_CHECK
    for frule in procedure.get("field_rules", []):
        dt = frule["doc_type"]
        fname = frule["field"]
        label = frule.get("label", fname)
        if dt not in docs_by_type:
            continue
        val, conf = get_field(dt, fname)
        required = bool(frule.get("required", False))
        f_min_conf = float(frule.get("min_confidence", min_confidence))

        if val is None or not str(val).strip():
            if required:
                issues.append(
                    ValidationIssue(
                        rule_id=f"MISSING_FIELD_{dt.upper()}_{fname.upper()}",
                        severity=Severity.ERROR,
                        doc_type=dt,
                        field_name=fname,
                        message=f"Không đọc được hoặc bị trống trường bắt buộc '{label}' trên {dt}.",
                        suggestion="Kiểm tra lại thông tin trên giấy tờ hoặc chụp lại trang rõ nét, không bị lóa/mờ.",
                        citation_source=citation,
                    )
                )
            continue

        if conf < f_min_conf:
            issues.append(
                ValidationIssue(
                    rule_id=f"LOW_CONF_FIELD_{dt.upper()}_{fname.upper()}",
                    severity=Severity.WARNING,
                    doc_type=dt,
                    field_name=fname,
                    message=f"Trường '{label}' nhận dạng độ tin cậy thấp ({conf:.0%}).",
                    suggestion="Vui lòng tự kiểm tra lại bằng mắt hoặc tải ảnh rõ nét hơn.",
                    citation_source=citation,
                )
            )
            continue

        val_str = str(val).strip()
        pattern = frule.get("pattern")
        if pattern and not re.match(pattern, val_str):
            issues.append(
                ValidationIssue(
                    rule_id=f"INVALID_FORMAT_{dt.upper()}_{fname.upper()}",
                    severity=Severity.ERROR,
                    doc_type=dt,
                    field_name=fname,
                    message=f"Trường '{label}' chưa đúng định dạng mong đợi.",
                    suggestion=f"Giá trị cần kiểm tra lại: '{val_str}'.",
                    citation_source=citation,
                )
            )

        if frule.get("format") == "DD/MM/YYYY" and not is_valid_date_ddmmyyyy(val_str):
            issues.append(
                ValidationIssue(
                    rule_id=f"INVALID_DATE_{dt.upper()}_{fname.upper()}",
                    severity=Severity.ERROR,
                    doc_type=dt,
                    field_name=fname,
                    message=f"Trường ngày '{label}' không hợp lệ (cần DD/MM/YYYY).",
                    suggestion=f"Giá trị đọc được: '{val_str}'.",
                    citation_source=citation,
                )
            )

    # 4. CROSS_DOC_CONSISTENCY (only when both sides are sufficiently confident)
    for crule in procedure.get("consistency_rules", []):
        left_spec = crule["left"]
        right_spec = crule["right"]
        lval, lconf = get_field(left_spec["doc_type"], left_spec["field"])
        rval, rconf = get_field(right_spec["doc_type"], right_spec["field"])
        if lval is None or rval is None:
            continue
        if lconf < min_confidence or rconf < min_confidence:
            continue

        ln = normalize_text(lval)
        rn = normalize_text(rval)
        comp = crule.get("comparator", "normalized_exact_match")
        matched = (ln == rn) if comp == "normalized_exact_match" else (ln == rn or ln in rn or rn in ln)
        if not matched:
            sev = Severity(crule.get("severity", "ERROR"))
            issues.append(
                ValidationIssue(
                    rule_id=crule["rule_id"],
                    severity=sev,
                    doc_type=left_spec["doc_type"],
                    field_name=left_spec["field"],
                    message=crule.get("message", "Phát hiện thông tin chưa nhất quán giữa hai giấy tờ."),
                    suggestion=f"Đối chiếu giá trị '{lval}' ({left_spec['doc_type']}) với '{rval}' ({right_spec['doc_type']}).",
                    citation_source=citation,
                )
            )

    return issues, checklist
