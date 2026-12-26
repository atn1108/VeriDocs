from __future__ import annotations

from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class SessionStatus(str, Enum):
    UPLOADED = "UPLOADED"
    PREPROCESSING = "PREPROCESSING"
    OCR_EXTRACTING = "OCR_EXTRACTING"
    CLASSIFYING = "CLASSIFYING"
    VALIDATING = "VALIDATING"
    GUIDANCE_FALLBACK = "GUIDANCE_FALLBACK"
    COMPLETED = "COMPLETED"
    DELETED = "DELETED"


class Outcome(str, Enum):
    PASS_PRECHECK = "PASS_PRECHECK"
    NEEDS_FIX = "NEEDS_FIX"
    OUT_OF_SCOPE_OR_UNVERIFIED = "OUT_OF_SCOPE_OR_UNVERIFIED"
    NEEDS_REUPLOAD = "NEEDS_REUPLOAD"


class Severity(str, Enum):
    ERROR = "ERROR"
    WARNING = "WARNING"
    INFO = "INFO"


class CreateSessionRequest(BaseModel):
    procedure_code: Optional[str] = Field(default=None, description="Mã thủ tục nếu người dân đã biết (vd: TTHC-01)")
    consent_accepted: bool = Field(..., description="Xác nhận đồng ý xử lý dữ liệu theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15")


class AnalyzeRequest(BaseModel):
    procedure_code: Optional[str] = Field(default=None, description="Ghi đè mã thủ tục nếu muốn kiểm tra theo thủ tục khác")
    mock_override: Optional[Dict[str, Any]] = Field(
        default=None,
        description="Tùy chọn chỉ dùng trong MOCK_MODE để giả lập OCR/extracted_fields khi kiểm thử",
    )


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)


class ValidationIssue(BaseModel):
    rule_id: str
    severity: Severity
    doc_type: Optional[str] = None
    field_name: Optional[str] = None
    message: str
    suggestion: Optional[str] = None
    citation_source: Optional[str] = None


class GuidanceBlock(BaseModel):
    receiving_agency: Optional[str] = None
    non_territorial: Optional[bool] = None
    notes: Optional[str] = None
    manual_verification_notes: List[str] = Field(default_factory=list)
    questions_for_officer: List[str] = Field(default_factory=list)
    legal_basis: Optional[str] = None
    source_url: Optional[str] = None


class ChatResponse(BaseModel):
    session_id: str
    reply: str
    grounded: bool
    citations: List[Dict[str, Any]] = Field(default_factory=list)
