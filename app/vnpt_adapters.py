from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import (
    MOCK_MODE,
    VNPT_EKYC_ENDPOINT,
    VNPT_EKYC_TOKEN,
    VNPT_SMARTBOT_ENDPOINT,
    VNPT_SMARTBOT_TOKEN,
    VNPT_SMARTREADER_ENDPOINT,
    VNPT_SMARTREADER_TOKEN,
)
from app.knowledge import kb


@dataclass
class OcrResult:
    raw_text: str
    confidence: float
    doc_type: str
    fields: List[Dict[str, Any]] = field(default_factory=list)
    summary: str = ""
    adapter_mode: str = "mock"


class SmartReaderClient:
    """Adapter for VNPT SmartReader (OCR + Template Extraction + Summarization)."""

    def __init__(self, mock_mode: bool = MOCK_MODE) -> None:
        self.mock_mode = mock_mode or not (VNPT_SMARTREADER_ENDPOINT and VNPT_SMARTREADER_TOKEN)

    def process_file(
        self,
        file_path: Path,
        original_filename: str,
        mock_override: Optional[Dict[str, Any]] = None,
    ) -> OcrResult:
        if self.mock_mode:
            if mock_override:
                raw_text = str(mock_override.get("raw_text", ""))
                doc_type = str(mock_override.get("doc_type") or kb.classify_text(raw_text)[0])
                conf = float(mock_override.get("confidence", 0.90))
                fields = list(mock_override.get("fields", []))
                return OcrResult(
                    raw_text=raw_text,
                    confidence=conf,
                    doc_type=doc_type,
                    fields=fields,
                    summary=raw_text[:200],
                    adapter_mode="mock",
                )

            # Heuristic mock extraction from filename for quick local demos
            name_l = original_filename.lower()
            doc_type, conf = kb.classify_text(name_l.replace("_", " ").replace("-", " "))
            fields: List[Dict[str, Any]] = []
            if doc_type == "cccd" or "cccd" in name_l or "can_cuoc" in name_l:
                doc_type, conf = "cccd", 0.92
                fields = [
                    {"name": "id_number", "value": "001200012345", "confidence": 0.94},
                    {"name": "full_name", "value": "Nguyễn Văn A", "confidence": 0.92},
                ]
            elif "ct01" in name_l:
                doc_type, conf = "to_khai_ct01", 0.88
                fields = [
                    {"name": "full_name", "value": "Nguyễn Văn A", "confidence": 0.89},
                    {"name": "id_number", "value": "001200012345", "confidence": 0.88},
                    {"name": "requested_address", "value": "Phường Cầu Giấy, Hà Nội", "confidence": 0.86},
                    {"name": "request_content", "value": "Xác nhận thông tin về cư trú", "confidence": 0.87},
                ]
            elif "chung_sinh" in name_l:
                doc_type, conf = "giay_chung_sinh", 0.89
                fields = [
                    {"name": "child_dob", "value": "15/06/2026", "confidence": 0.90},
                ]
            elif "khai_sinh" in name_l:
                doc_type, conf = "to_khai_khai_sinh", 0.88
                fields = [
                    {"name": "applicant_full_name", "value": "Nguyễn Văn A", "confidence": 0.89},
                    {"name": "child_full_name", "value": "Nguyễn Minh B", "confidence": 0.88},
                    {"name": "child_dob", "value": "15/06/2026", "confidence": 0.88},
                ]
            elif "thue" in name_l or "so_do" in name_l or "cho_o" in name_l:
                doc_type, conf = "giay_to_cho_o_hop_phap", 0.86
                fields = [
                    {"name": "property_address", "value": "Phường Cầu Giấy, Hà Nội", "confidence": 0.86},
                ]
            elif "chu_ky" in name_l or "syll" in name_l or "cam_ket" in name_l:
                doc_type, conf = "giay_to_chung_thuc_chu_ky", 0.86
                fields = [
                    {"name": "full_name", "value": "Nguyễn Văn A", "confidence": 0.86},
                ]
            elif "sao_y" in name_l or "bang" in name_l or "hoc_ba" in name_l:
                doc_type, conf = "ban_chinh_sao_y", 0.87
                fields = [
                    {"name": "document_title", "value": "Bản chính giấy tờ đề nghị chứng thực", "confidence": 0.87},
                ]

            raw_text = f"[MOCK OCR] filename={original_filename} doc_type={doc_type}"
            return OcrResult(
                raw_text=raw_text,
                confidence=conf,
                doc_type=doc_type,
                fields=fields,
                summary=raw_text,
                adapter_mode="mock",
            )

        # Live HTTP integration hook (adjust payload keys strictly to BTC/VNPT SmartReader docs)
        payload = json.dumps({"filename": original_filename}).encode("utf-8")
        req = urllib.request.Request(
            VNPT_SMARTREADER_ENDPOINT,
            data=payload,
            headers={
                "Authorization": f"Bearer {VNPT_SMARTREADER_TOKEN}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        raw_text = str(data.get("text", ""))
        dt, dt_conf = kb.classify_text(raw_text)
        return OcrResult(
            raw_text=raw_text,
            confidence=float(data.get("confidence", dt_conf)),
            doc_type=str(data.get("doc_type") or dt),
            fields=list(data.get("fields", [])),
            summary=str(data.get("summary", raw_text[:200])),
            adapter_mode="live",
        )


class SmartBotClient:
    """Adapter for VNPT SmartBot (LLM Q&A grounded on Knowledge Base & structured check results)."""

    def __init__(self, mock_mode: bool = MOCK_MODE) -> None:
        self.mock_mode = mock_mode or not (VNPT_SMARTBOT_ENDPOINT and VNPT_SMARTBOT_TOKEN)

    def answer(self, question: str, session_context: Dict[str, Any]) -> Dict[str, Any]:
        citations = kb.search_chunks(question, top_k=3)
        proc = kb.get_procedure(session_context.get("procedure_code"))
        issues = session_context.get("issues", [])
        guidance = session_context.get("guidance", {})

        if self.mock_mode:
            lines: List[str] = []
            grounded = False

            if proc:
                grounded = True
                lines.append(
                    f"Với thủ tục **{proc['procedure_name']}** ({proc['procedure_code']}), "
                    f"nơi tiếp nhận: {proc['receiving_agency']['name']}."
                )
            if issues:
                grounded = True
                lines.append("Các điểm cần lưu ý từ kết quả kiểm tra sơ bộ:")
                for item in issues[:4]:
                    lines.append(f"- {item.get('message')}")
            elif session_context.get("outcome") == "PASS_PRECHECK":
                grounded = True
                lines.append("Hồ sơ hiện đạt các tiêu chí kiểm tra sơ bộ. Vui lòng mang bản gốc/bản sao theo yêu cầu khi đi nộp.")

            if guidance.get("questions_for_officer"):
                grounded = True
                lines.append("Câu hỏi gợi ý khi trao đổi với cán bộ:")
                for q in guidance["questions_for_officer"][:3]:
                    lines.append(f"- {q}")

            if citations:
                grounded = True
                refs = ", ".join(sorted({str(c.get("legal_code")) for c in citations if c.get("legal_code")}))
                lines.append(f"Căn cứ pháp lý truy xuất được trong Knowledge Base: {refs}.")

            if not grounded:
                return {
                    "reply": (
                        "Chưa có thông tin xác thực trong nguồn dữ liệu hiện tại để trả lời chính xác câu hỏi này. "
                        "Bạn nên liên hệ trực tiếp Trung tâm Phục vụ hành chính công / UBND cấp xã hoặc tra cứu Cổng Dịch vụ công quốc gia."
                    ),
                    "grounded": False,
                    "citations": [],
                }

            lines.append("Lưu ý: Kết quả chỉ mang tính hướng dẫn sơ bộ, cơ quan nhà nước quyết định cuối cùng.")
            return {
                "reply": "\n".join(lines),
                "grounded": True,
                "citations": citations,
            }

        payload = json.dumps(
            {
                "question": question,
                "context": {
                    "procedure_code": session_context.get("procedure_code"),
                    "outcome": session_context.get("outcome"),
                    "issues": issues,
                    "guidance": guidance,
                    "kb_citations": citations,
                },
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            VNPT_SMARTBOT_ENDPOINT,
            data=payload,
            headers={
                "Authorization": f"Bearer {VNPT_SMARTBOT_TOKEN}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
        return {
            "reply": str(data.get("answer", "")),
            "grounded": bool(data.get("grounded", bool(citations))),
            "citations": citations,
        }


class EkycClient:
    """Optional adapter for VNPT eKYC (only enabled when procedure requires eKYC & user consents)."""

    def __init__(self, mock_mode: bool = MOCK_MODE) -> None:
        self.mock_mode = mock_mode or not (VNPT_EKYC_ENDPOINT and VNPT_EKYC_TOKEN)

    def status(self) -> Dict[str, Any]:
        return {
            "enabled": not self.mock_mode,
            "mode": "mock" if self.mock_mode else "live",
            "note": "Thành phần tùy chọn theo thủ tục, không bắt buộc cho mọi hồ sơ.",
        }
