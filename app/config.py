from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
LEGAL_DIR = BASE_DIR / "legal_docs"
STORAGE_DIR = BASE_DIR / "runtime_storage"
UPLOAD_DIR = STORAGE_DIR / "uploads"
DB_PATH = STORAGE_DIR / "veridocs.sqlite3"

PROCEDURES_PATH = DATA_DIR / "procedures_rules.json"
DOC_TYPES_PATH = DATA_DIR / "document_types.json"
KB_CHUNKS_PATH = LEGAL_DIR / "kb_chunks.jsonl"

MOCK_MODE: bool = os.getenv("VERIDOCS_MOCK_MODE", "true").lower() in ("1", "true", "yes")
MIN_CONFIDENCE: float = float(os.getenv("VERIDOCS_MIN_CONFIDENCE", "0.75"))
MAX_FILE_BYTES: int = int(os.getenv("VERIDOCS_MAX_FILE_BYTES", str(10 * 1024 * 1024)))
FILE_RETENTION_HOURS: int = int(os.getenv("VERIDOCS_FILE_RETENTION_HOURS", "24"))

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".pdf"}

DISCLAIMER_TEXT = (
    "Kết quả chỉ mang tính kiểm tra sơ bộ dựa trên dữ liệu bạn cung cấp và bộ quy tắc hiện hành. "
    "VeriDocs không thay thế cán bộ và không cam kết hồ sơ chắc chắn được tiếp nhận; "
    "quyết định cuối cùng thuộc cơ quan nhà nước có thẩm quyền."
)

# VNPT SmartReader official endpoints (verified HTTP 200 OK via live test)
VNPT_IDG_BASE_URL = os.getenv("VNPT_IDG_BASE_URL", "https://api.idg.vnpt.vn").rstrip("/")
VNPT_SMARTREADER_UPLOAD_URL = os.getenv(
    "VNPT_SMARTREADER_UPLOAD_URL",
    f"{VNPT_IDG_BASE_URL}/file-service/v1/addFile",
)
VNPT_SMARTREADER_OCR_URL = os.getenv(
    "VNPT_SMARTREADER_OCR_URL",
    f"{VNPT_IDG_BASE_URL}/rpa-service/aidigdoc/v1/ocr/scan",
)
VNPT_SMARTREADER_ACCESS_TOKEN = os.getenv("VNPT_SMARTREADER_ACCESS_TOKEN", "")
VNPT_SMARTREADER_TOKEN_ID = os.getenv("VNPT_SMARTREADER_TOKEN_ID", "")
VNPT_SMARTREADER_TOKEN_KEY = os.getenv("VNPT_SMARTREADER_TOKEN_KEY", "")

# VNPT SmartBot & eKYC (optional / pending BTC credentials)
VNPT_SMARTBOT_ENDPOINT = os.getenv("VNPT_SMARTBOT_ENDPOINT", "")
VNPT_SMARTBOT_TOKEN = os.getenv("VNPT_SMARTBOT_TOKEN", "")
VNPT_EKYC_ENDPOINT = os.getenv("VNPT_EKYC_ENDPOINT", "")
VNPT_EKYC_TOKEN = os.getenv("VNPT_EKYC_TOKEN", "")
