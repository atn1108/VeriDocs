from __future__ import annotations

import uuid
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, HTTPException, UploadFile

from app.config import ALLOWED_EXTENSIONS, MAX_FILE_BYTES, MOCK_MODE, UPLOAD_DIR
from app.knowledge import kb
from app.models import AnalyzeRequest, ChatRequest, ChatResponse, CreateSessionRequest
from app.orchestrator import run_pipeline
from app.storage import storage
from app.vnpt_adapters import EkycClient, SmartBotClient

app = FastAPI(
    title="VeriDocs API",
    version="1.0.0",
    description="AI-Powered Administrative Document Verification & Guidance System (VNPT AI Hackathon - Đề tài 04)",
)

smartbot = SmartBotClient()
ekyc = EkycClient()


def _validate_upload(filename: str, content: bytes) -> tuple[bool, Optional[str], str]:
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        return False, f"Định dạng '{ext}' chưa được hỗ trợ (chỉ nhận JPG, PNG, WEBP, PDF).", ext
    if len(content) == 0:
        return False, "Tệp rỗng.", ext
    if len(content) > MAX_FILE_BYTES:
        return False, f"Kích thước tệp vượt quá giới hạn {MAX_FILE_BYTES // (1024 * 1024)} MB.", ext
    if ext == ".pdf" and not content.startswith(b"%PDF"):
        return False, "Tệp PDF không hợp lệ (sai magic bytes).", ext
    if len(content) < 64:
        return False, "Tệp ảnh/PDF quá nhỏ, nghi ngờ bị lỗi hoặc mờ không thể đọc.", ext
    return True, None, ext


@app.get("/api/v1/health")
def health() -> dict:
    return {
        "status": "ok",
        "mock_mode": MOCK_MODE,
        "procedures_loaded": len(kb.list_procedures()),
        "doc_types_loaded": len(kb.doc_types),
        "kb_chunks_loaded": len(kb.kb_chunks),
        "ekyc": ekyc.status(),
    }


@app.get("/api/v1/procedures")
def list_procedures() -> dict:
    return {
        "version": kb.procedures_data.get("version"),
        "last_updated_at": kb.procedures_data.get("last_updated_at"),
        "procedures": kb.list_procedures(),
    }


@app.get("/api/v1/document-types")
def list_document_types() -> dict:
    return {"document_types": kb.doc_types}


@app.post("/api/v1/sessions")
def create_session(payload: CreateSessionRequest) -> dict:
    if not payload.consent_accepted:
        raise HTTPException(
            status_code=400,
            detail="Bắt buộc xác nhận đồng ý xử lý dữ liệu cá nhân trước khi tạo phiên (Luật 91/2025/QH15).",
        )
    if payload.procedure_code and not kb.get_procedure(payload.procedure_code):
        raise HTTPException(status_code=404, detail=f"Không tìm thấy thủ tục '{payload.procedure_code}'.")
    session_id = str(uuid.uuid4())
    session = storage.create_session(session_id, payload.procedure_code.upper() if payload.procedure_code else None)
    return {
        "session_id": session["id"],
        "status": session["status"],
        "procedure_code": session["procedure_code"],
        "expires_at": session["expires_at"],
    }


@app.post("/api/v1/sessions/{session_id}/files")
async def upload_file(session_id: str, file: UploadFile = File(...)) -> dict:
    session = storage.get_session(session_id)
    if not session or session["status"] == "DELETED":
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên xử lý.")

    content = await file.read()
    filename = file.filename or "upload.bin"
    quality_ok, reason, ext = _validate_upload(filename, content)

    file_id = str(uuid.uuid4())
    safe_name = f"{session_id}_{file_id}{ext if ext in ALLOWED_EXTENSIONS else '.bin'}"
    dest = UPLOAD_DIR / safe_name
    dest.write_bytes(content)

    record = storage.add_file(
        file_id=file_id,
        session_id=session_id,
        original_filename=filename,
        storage_path=dest,
        size_bytes=len(content),
        extension=ext,
        quality_ok=quality_ok,
        quality_reason=reason,
    )
    return record


@app.post("/api/v1/sessions/{session_id}/analyze")
def analyze_session(session_id: str, body: Optional[AnalyzeRequest] = None) -> dict:
    session = storage.get_session(session_id)
    if not session or session["status"] == "DELETED":
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên xử lý.")

    proc_code = (body.procedure_code if body and body.procedure_code else session.get("procedure_code"))
    mock_override = body.mock_override if (body and MOCK_MODE) else None
    files = storage.list_files(session_id)

    result = run_pipeline(
        session_id=session_id,
        files=files,
        procedure_code=proc_code,
        mock_override=mock_override,
    )
    storage.update_session_result(
        session_id=session_id,
        status=result["status"],
        outcome=result["outcome"],
        procedure_code=proc_code.upper() if proc_code else None,
        result=result,
    )
    return result


@app.get("/api/v1/sessions/{session_id}")
def get_session(session_id: str) -> dict:
    session = storage.get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên xử lý.")
    if session["status"] == "DELETED":
        return {"session_id": session_id, "status": "DELETED", "deleted_at": session.get("deleted_at")}
    return {
        "session_id": session["id"],
        "status": session["status"],
        "outcome": session["outcome"],
        "procedure_code": session["procedure_code"],
        "expires_at": session["expires_at"],
        "result": session["result"],
    }


@app.post("/api/v1/sessions/{session_id}/chat", response_model=ChatResponse)
def chat_with_bot(session_id: str, body: ChatRequest) -> ChatResponse:
    session = storage.get_session(session_id)
    if not session or session["status"] == "DELETED":
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên xử lý.")

    storage.add_chat(session_id, "user", body.message)
    ctx = session.get("result") or {"procedure_code": session.get("procedure_code"), "issues": [], "guidance": {}}
    if "procedure_code" not in ctx:
        ctx["procedure_code"] = session.get("procedure_code")
    ans = smartbot.answer(body.message, ctx)
    storage.add_chat(session_id, "assistant", ans["reply"], ans.get("citations"))
    return ChatResponse(
        session_id=session_id,
        reply=ans["reply"],
        grounded=ans["grounded"],
        citations=ans.get("citations", []),
    )


@app.delete("/api/v1/sessions/{session_id}")
def delete_session(session_id: str) -> dict:
    session = storage.get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên xử lý.")
    removed = storage.delete_session_data(session_id)
    return {"session_id": session_id, "status": "DELETED", "removed_files": removed}
