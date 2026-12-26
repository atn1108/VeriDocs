from __future__ import annotations

import json
import mimetypes
import time
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from app.config import (
    MOCK_MODE,
    VNPT_EKYC_ENDPOINT,
    VNPT_EKYC_TOKEN,
    VNPT_SMARTBOT_ENDPOINT,
    VNPT_SMARTBOT_TOKEN,
    VNPT_SMARTREADER_ACCESS_TOKEN,
    VNPT_SMARTREADER_OCR_URL,
    VNPT_SMARTREADER_TOKEN_ID,
    VNPT_SMARTREADER_TOKEN_KEY,
    VNPT_SMARTREADER_UPLOAD_URL,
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
    file_hash: Optional[str] = None
    num_pages: int = 1
    server_version: Optional[str] = None
    warnings: List[str] = field(default_factory=list)


def _extract_smartreader_text_and_confidence(obj: Dict[str, Any]) -> Tuple[str, Optional[float], int, List[str]]:
    """Parse VNPT SmartReader aidigdoc/v1/ocr/scan response object (details=true)."""
    texts: List[str] = []
    scores: List[float] = []

    def visit(node: Any) -> None:
        if not node:
            return
        if isinstance(node, str):
            s = node.strip()
            if s:
                texts.append(s)
            return
        if isinstance(node, list):
            for item in node:
                visit(item)
            return
        if isinstance(node, dict):
            text_val = node.get("text")
            if isinstance(text_val, str) and text_val.strip():
                texts.append(text_val.strip())
                conf = node.get("confidence_score")
                if isinstance(conf, (int, float)):
                    scores.append(float(conf))
                return
            cells = node.get("cells")
            if isinstance(cells, list) and cells:
                visit(cells)

    if obj.get("paragraphs"):
        visit(obj["paragraphs"])
    elif obj.get("lines"):
        visit(obj["lines"])
    elif obj.get("phrases"):
        visit(obj["phrases"])

    avg_conf = round(sum(scores) / len(scores), 2) if scores else None
    num_pages = int(obj.get("num_of_pages") or 1)
    warnings = [str(w) for w in (obj.get("warning_messages") or obj.get("warnings") or [])]
    return "\n".join(texts), avg_conf, num_pages, warnings


def _build_multipart_body(file_path: Path, filename: str, title: str, description: str) -> Tuple[bytes, str]:
    boundary = f"----VeriDocsBoundary{uuid.uuid4().hex}"
    content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
    file_bytes = file_path.read_bytes()

    parts: List[bytes] = []
    for k, v in (("title", title), ("description", description)):
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{k}"\r\n\r\n'
                f"{v}\r\n"
            ).encode("utf-8")
        )
    parts.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8")
        + file_bytes
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


class SmartReaderClient:
    """
    Adapter for VNPT SmartReader official 2-step flow:
      1. POST /file-service/v1/addFile           -> returns object.hash (file_hash)
      2. POST /rpa-service/aidigdoc/v1/ocr/scan  -> returns OCR text & confidence_score
    """

    def __init__(self, mock_mode: bool = MOCK_MODE) -> None:
        self.has_credentials = bool(
            VNPT_SMARTREADER_ACCESS_TOKEN and VNPT_SMARTREADER_TOKEN_ID and VNPT_SMARTREADER_TOKEN_KEY
        )
        self.mock_mode = mock_mode or not self.has_credentials

    def _auth_headers(self, content_type: str) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {VNPT_SMARTREADER_ACCESS_TOKEN}",
            "Token-id": VNPT_SMARTREADER_TOKEN_ID,
            "Token-key": VNPT_SMARTREADER_TOKEN_KEY,
            "Content-Type": content_type,
        }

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
                fields = [{"name": "child_dob", "value": "15/06/2026", "confidence": 0.90}]
            elif "khai_sinh" in name_l:
                doc_type, conf = "to_khai_khai_sinh", 0.88
                fields = [
                    {"name": "applicant_full_name", "value": "Nguyễn Văn A", "confidence": 0.89},
                    {"name": "child_full_name", "value": "Nguyễn Minh B", "confidence": 0.88},
                    {"name": "child_dob", "value": "15/06/2026", "confidence": 0.88},
                ]
            elif "thue" in name_l or "so_do" in name_l or "cho_o" in name_l:
                doc_type, conf = "giay_to_cho_o_hop_phap", 0.86
                fields = [{"name": "property_address", "value": "Phường Cầu Giấy, Hà Nội", "confidence": 0.86}]
            elif "chu_ky" in name_l or "syll" in name_l or "cam_ket" in name_l:
                doc_type, conf = "giay_to_chung_thuc_chu_ky", 0.86
                fields = [{"name": "full_name", "value": "Nguyễn Văn A", "confidence": 0.86}]
            elif "sao_y" in name_l or "bang" in name_l or "hoc_ba" in name_l:
                doc_type, conf = "ban_chinh_sao_y", 0.87
                fields = [{"name": "document_title", "value": "Bản chính giấy tờ đề nghị chứng thực", "confidence": 0.87}]

            raw_text = f"[MOCK OCR] filename={original_filename} doc_type={doc_type}"
            return OcrResult(
                raw_text=raw_text,
                confidence=conf,
                doc_type=doc_type,
                fields=fields,
                summary=raw_text,
                adapter_mode="mock",
            )

        # Live Step 1: Upload file to VNPT IDG file-service (description is required)
        mp_body, mp_ctype = _build_multipart_body(
            file_path=file_path,
            filename=original_filename,
            title=original_filename,
            description="VeriDocs administrative document precheck",
        )
        upload_req = urllib.request.Request(
            VNPT_SMARTREADER_UPLOAD_URL,
            data=mp_body,
            headers=self._auth_headers(mp_ctype),
            method="POST",
        )
        with urllib.request.urlopen(upload_req, timeout=30) as resp:
            upload_json = json.loads(resp.read().decode("utf-8", errors="replace"))
        if upload_json.get("message") != "IDG-00000000":
            raise RuntimeError(f"VNPT addFile failed: {upload_json.get('error') or upload_json.get('message')}")
        file_hash = (upload_json.get("object") or {}).get("hash")
        if not file_hash:
            raise RuntimeError("VNPT addFile did not return object.hash")

        # Live Step 2: Call SmartReader OCR sync endpoint
        ext = Path(original_filename).suffix.lower().lstrip(".")
        file_type = "jpg" if ext == "jpeg" else (ext if ext in {"pdf", "jpg", "png", "heic", "webp"} else "png")
        ocr_payload = json.dumps(
            {
                "token": f"veridocs-{int(time.time() * 1000)}",
                "client_session": "00-14-22-01-23-45-1548211589291",
                "file_type": file_type,
                "file_hash": file_hash,
                "details": True,
            }
        ).encode("utf-8")
        ocr_req = urllib.request.Request(
            VNPT_SMARTREADER_OCR_URL,
            data=ocr_payload,
            headers=self._auth_headers("application/json"),
            method="POST",
        )
        with urllib.request.urlopen(ocr_req, timeout=45) as resp:
            ocr_json = json.loads(resp.read().decode("utf-8", errors="replace"))
        if ocr_json.get("message") != "IDG-00000000":
            raise RuntimeError(f"VNPT OCR scan failed: {ocr_json.get('error') or ocr_json.get('message')}")

        raw_text, avg_conf, num_pages, warnings = _extract_smartreader_text_and_confidence(
            ocr_json.get("object") or {}
        )
        doc_type, dt_conf = kb.classify_text(raw_text)
        final_conf = avg_conf if avg_conf is not None else dt_conf

        return OcrResult(
            raw_text=raw_text,
            confidence=final_conf,
            doc_type=doc_type,
            fields=[],
            summary=raw_text[:200],
            adapter_mode="live",
            file_hash=file_hash,
            num_pages=num_pages,
            server_version=ocr_json.get("server_version"),
            warnings=warnings,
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
                    "adapter_mode": "mock",
                }

            lines.append("Lưu ý: Kết quả chỉ mang tính hướng dẫn sơ bộ, cơ quan nhà nước quyết định cuối cùng.")
            return {
                "reply": "\n".join(lines),
                "grounded": True,
                "citations": citations,
                "adapter_mode": "mock",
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
            "adapter_mode": "live",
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
