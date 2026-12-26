# VERIDOCS — TECHNICAL & PRODUCT SPECIFICATION (MVP v1.0)

> **Dự án:** VeriDocs — AI-Powered Administrative Document Verification & Guidance System  
> **Cuộc thi:** VNPT AI Hackathon | Đề tài 04 — AI phục vụ cơ quan nhà nước  
> **Nguồn gốc:** Xây dựng từ [VeriDocs_Proposal_AI_Methodology_Architecture_Flowchart.docx](VeriDocs_Proposal_AI_Methodology_Architecture_Flowchart.docx)  
> **Trạng thái:** Bản đặc tả MVP v1.1 — đã đồng bộ theo báo cáo rà soát `note.docx` & trạng thái live trên Vercel  
> **Cập nhật:** 2026-12-26

### Bảng trạng thái triển khai thực tế
| Thành phần | Trạng thái hiện tại | Ghi chú |
|---|---|---|
| VNPT SmartReader OCR | **LIVE thật (`HTTP 200 OK`)** | `POST /file-service/v1/addFile` → `POST /rpa-service/aidigdoc/v1/ocr/scan` (`details=true`), đã đồng bộ ở cả `api/ocr.js` và `app/vnpt_adapters.py`. Cần lưu ý JWT token hiện có hạn 24h. |
| VNPT SmartBot / Chatbot | **Sẵn sàng đa provider — chờ key LLM ổn định** | `api/chat.js` hỗ trợ `VNPT_SMARTBOT_*`, `AI_GATEWAY_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `CUSTOM_LLM_URL`, `GEMINI_COOKIES`. |
| Kho tri thức pháp lý | **21 PDF • 711 RAG chunks** | 6 văn bản text gốc đã chunking; 15 văn bản PDF scan chưa có text layer. |
| Danh mục thủ tục | **5 `mvp_candidate` + 9 `draft`** | Đã gắn `review_status` & `needs_official_verification: true` trong `data/procedures_rules.json`. |
| Lưu trữ dữ liệu | **Kép (Vercel + Supabase / Local + SQLite)** | Production Vercel kết nối Supabase schema `veridocs` (7 bảng bật RLS, bucket riêng tư `veridocs-uploads`). Local FastAPI dùng SQLite `runtime_storage/veridocs.sqlite3`. Cần siết RLS & auth trước khi dùng hồ sơ cá nhân thật. |
| Kiểm tra chất lượng ảnh | **Cơ bản (`NEEDS_REUPLOAD`)** | Hiện kiểm tra định dạng, dung lượng, magic bytes PDF và từ chối ảnh không có tín hiệu hành chính; phát hiện mờ/lóa/nghiêng bằng CV là hạng mục nâng cấp tiếp theo. |
| VNPT eKYC | **Tùy chọn (chưa tích hợp live)** | Không bắt buộc cho mọi thủ tục. |

### Phân biệt rõ `OCR confidence` và `Validation outcome`
- **`OCR confidence`** (`0..1`): chỉ phản ánh mức độ chắc chắn của SmartReader khi đọc ký tự từ ảnh/PDF; **không** chứng minh giấy tờ thật hay hợp lệ về mặt pháp lý.
- **`Validation outcome`**: kết luận kiểm tra sơ bộ dựa trên bộ quy tắc (`PASS_PRECHECK`, `NEEDS_FIX`, `OUT_OF_SCOPE_OR_UNVERIFIED`, `NEEDS_REUPLOAD`). Nhãn hiển thị luôn dùng *"đạt các tiêu chí kiểm tra sơ bộ theo bộ quy tắc hiện có"*, không dùng *"hồ sơ hợp lệ/được duyệt"*.

### Nhánh `NEEDS_REUPLOAD` trong luồng xử lý
`Upload` → `Preprocessing (định dạng, kích thước, magic bytes PDF, dung lượng tối thiểu)` → **Không đạt?** → **`NEEDS_REUPLOAD`** *(yêu cầu chụp/tải lại, kết thúc vòng lặp)* → **Đạt?** → `VNPT SmartReader OCR` → `Phân loại & kiểm tra tín hiệu văn bản hành chính` → `Confidence & Scope Gate` → Nhánh A (`VALIDATING`: `PASS_PRECHECK` / `NEEDS_FIX`) hoặc Nhánh B (`GUIDANCE_FALLBACK`: `OUT_OF_SCOPE_OR_UNVERIFIED`).

---

## 1. Mục tiêu & Nguyên tắc sản phẩm

### 1.1. Mục tiêu cốt lõi
Xây dựng nền tảng web/ứng dụng hỗ trợ người dân **tự kiểm tra sơ bộ hồ sơ hành chính** trước khi đến Trung tâm Phục vụ hành chính công / Bộ phận Một cửa (UBND cấp tỉnh/cấp xã) hoặc nộp trực tuyến qua Cổng Dịch vụ công quốc gia.

### 1.2. Ranh giới trách nhiệm (Non-Goals & Disclaimer)
- **KHÔNG** thay thế cán bộ tiếp nhận/thẩm định hồ sơ.
- **KHÔNG** xác nhận giá trị pháp lý của giấy tờ hoặc kết luận giấy tờ giả.
- **KHÔNG** cam kết hồ sơ đạt kiểm tra sơ bộ sẽ chắc chắn được tiếp nhận.
- **KHÔNG** suy diễn khi OCR không chắc chắn, thiếu dữ liệu, hoặc ngoài phạm vi MVP → bắt buộc chuyển nhánh hướng dẫn an toàn (Trường hợp C / Nhánh B).
- **KHÔNG** sử dụng hồ sơ cá nhân của người dân cho mục đích khác ngoài phiên kiểm tra đã thông báo.

### 1.3. Cơ sở pháp lý cốt lõi tham chiếu
Các văn bản pháp luật định hướng thiết kế nghiệp vụ, rule engine và bảo mật dữ liệu (được lưu trữ tại thư mục `legal_docs/`):

| Nhóm quy định | Văn bản pháp lý | Vai trò trong VeriDocs |
|---|---|---|
| Cơ chế một cửa, một cửa liên thông | **Nghị định 118/2025/NĐ-CP** (hiệu lực 01/07/2025, thay thế NĐ 61/2018 & 107/2021; sửa đổi, bổ sung bởi **NĐ 367/2025/NĐ-CP** & **NĐ 309/2026/NĐ-CP**) | Chuẩn hóa tên gọi/cơ quan tiếp nhận (Trung tâm Phục vụ HCC, Bộ phận Một cửa, Cổng DVCQG), số hóa hồ sơ & tái sử dụng dữ liệu |
| Thủ tục hành chính trên môi trường điện tử | **Nghị định 45/2020/NĐ-CP** | Nguyên tắc không yêu cầu khai/nộp lại dữ liệu đã có; giá trị pháp lý hồ sơ điện tử |
| Bảo vệ dữ liệu cá nhân | **Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15** (hiệu lực 01/01/2026, thay thế NĐ 13/2023) | Phân loại dữ liệu cơ bản/nhạy cảm, cơ chế consent rõ ràng, giới hạn lưu trữ, mã hóa, xóa dữ liệu theo yêu cầu |
| Giao dịch điện tử | **Luật Giao dịch điện tử 20/2023/QH15** (hiệu lực 01/07/2024) | Khung dữ liệu điện tử, chữ ký số, thông điệp dữ liệu |
| Căn cước & Định danh điện tử | **Luật Căn cước 26/2023/QH15**, **Nghị định 69/2024/NĐ-CP** | Trường dữ liệu định danh chuẩn (CCCD/Thẻ căn cước 12 số, VNeID), quy tắc đối chiếu khi tích hợp eKYC |
| Nghiệp vụ thủ tục MVP | **Nghị định 23/2015/NĐ-CP** (chứng thực bản sao), **Luật Hộ tịch 60/2014/QH13** & **Nghị định 123/2015/NĐ-CP**, **Luật Cư trú 68/2020/QH14** | Xây dựng rule thành phần hồ sơ, điều kiện bản gốc/bản sao và nơi tiếp nhận |

---

## 2. Phạm vi MVP (3–5 thủ tục hành chính phổ biến)

| Mã thủ tục | Tên thủ tục | Cơ quan tiếp nhận mặc định | Nhóm giấy tờ đầu vào điển hình |
|---|---|---|---|
| `TTHC-01` | Chứng thực bản sao từ bản chính | UBND cấp xã / Phòng Tư pháp / tổ chức hành nghề công chứng (không phụ thuộc nơi cư trú) | Bản chính giấy tờ cần sao y, giấy tờ tùy thân người yêu cầu |
| `TTHC-02` | Đăng ký khai sinh (hoặc trích lục khai sinh) | UBND cấp xã | Tờ khai đăng ký khai sinh, Giấy chứng sinh, CCCD/Thẻ căn cước cha/mẹ, Giấy chứng nhận kết hôn (nếu có) |
| `TTHC-03` | Đăng ký kết hôn | UBND cấp xã | Tờ khai đăng ký kết hôn, CCCD/Thẻ căn cước hai bên, giấy xác nhận tình trạng hôn nhân (nếu áp dụng) |
| `TTHC-04` | Đăng ký thường trú / tạm trú | Công an cấp xã (hoặc trực tuyến qua Cổng DVCQG/VNeID) | Tờ khai thay đổi thông tin cư trú (CT01), giấy tờ chứng minh chỗ ở hợp pháp, CCCD/Thẻ căn cước |
| `TTHC-05` | Cấp lại / xác nhận thông tin cư trú (tùy chọn) | Công an cấp xã / Cổng DVCQG | Tờ khai CT01, giấy tờ liên quan chứng minh thông tin |

> **Lưu ý:** Mọi rule nghiệp vụ, thành phần hồ sơ và địa chỉ tiếp nhận trong `Knowledge Base` phải gắn bắt buộc 3 trường siêu dữ liệu: `source_url`, `legal_basis`, `effective_date` / `last_updated_at`.

---

## 3. Kiến trúc hệ thống

Kiến trúc phân tầng 4 lớp bám sát Hình 1 trong proposal:

```
[Presentation Layer]  Web / Mobile App (Next.js / React)
        │  HTTPS (TLS 1.2+)
        ▼
[Application Layer]   Backend API + AI Orchestrator (FastAPI / Python)
        │  Quản lý phiên, kiểm tra tệp, tiền xử lý ảnh/PDF, điều phối pipeline
        ├──────────────────┬──────────────────┬──────────────────┐
        ▼                  ▼                  ▼                  ▼
[AI Processing Layer]   VNPT SmartReader   VNPT SmartBot    VNPT eKYC (Optional)
                        (OCR, extract,     (LLM Q&A / RAG   (ID OCR, liveness,
                         summarize)         trên KB nguồn)   compare face)
        │                                     │
        ▼                                     ▼
[Validation & Knowledge Layer]         [Data & Security Layer]
  - Validation Engine (Rule Runner)      - PostgreSQL (sessions, audit, metadata)
  - Knowledge Base (TTHC, rules,         - Object Storage mã hóa (AES-256) + TTL
    đơn vị tiếp nhận, trích dẫn nguồn)   - Policy auto-delete & user deletion API
```

### 3.1. Phân tách trách nhiệm các thành phần VNPT AI
- **VNPT SmartReader (Cốt lõi):**
  - OCR tài liệu scan/ảnh chụp (trả văn bản + confidence score nếu API cung cấp).
  - Bóc tách thông tin có cấu trúc cho các loại giấy tờ đã có mẫu hỗ trợ.
  - Tóm tắt văn bản (tùy chọn khi tài liệu dài nhiều trang).
- **VNPT SmartBot (Cốt lõi):**
  - Diễn giải kết quả kiểm tra có cấu trúc thành hướng dẫn ngôn ngữ tự nhiên dễ hiểu.
  - Hỏi đáp theo ngữ cảnh (RAG) trên kho tài liệu hướng dẫn chính thức đã nạp.
  - Guardrail bắt buộc: không có căn cứ trong tài liệu nguồn → trả lời `"Chưa có thông tin xác thực trong nguồn dữ liệu"` và gợi ý hỏi cán bộ.
- **VNPT eKYC (Tùy chọn):**
  - Chỉ kích hoạt cho thủ tục cấu hình `requires_ekyc: true` và khi người dùng đã đồng ý rõ ràng (explicit consent).
- **Không dùng cho MVP:** `vnFace`, `SmartVoice`, `vnSocial`, `SmartVision`, `SmartUX`, `GenAI ROBOT`.

---

## 4. Pipeline xử lý hồ sơ & Flowchart logic

Ánh xạ trực tiếp Hình 2 trong proposal sang luồng trạng thái máy (state machine):

1. **`UPLOADED`**: Nhận 1..N tệp ảnh (`JPG`, `PNG`, `WEBP`) hoặc `PDF`, tùy chọn `procedure_code`.
2. **`PREPROCESSING`**:
   - Kiểm tra MIME type thật (magic bytes), kích thước tệp (≤ 10 MB/tệp, ≤ 10 trang/PDF), quét lỗi file hỏng.
   - Đánh giá chất lượng ảnh sơ bộ: độ phân giải tối thiểu, độ mờ (Laplacian variance), độ nghiêng/lóa sáng.
   - Nếu không đạt ngưỡng đọc tối thiểu → trả trạng thái `NEEDS_REUPLOAD` kèm lý do cụ thể (mờ, lóa, thiếu góc, file lỗi).
3. **`OCR_EXTRACTING`**:
   - Gọi `VNPT SmartReader OCR` cho từng trang/tệp.
   - Lưu raw OCR text + bounding/confidence (nếu có).
4. **`CLASSIFYING`**:
   - Nhận diện loại giấy tờ (`doc_type`) bằng kết hợp tiêu đề/từ khóa/cấu trúc biểu mẫu và `procedure_code` (nếu user chọn trước).
   - Nếu `doc_type` nằm trong danh sách mẫu SmartReader hỗ trợ → gọi API bóc tách trường dữ liệu (`extracted_fields`).
5. **`CONFIDENCE_SCOPE_GATE`** (Điểm rẽ nhánh cốt lõi):
   - Điều kiện đi vào **Nhánh A (`VALIDATING`)**:
     - `procedure_code` thuộc danh mục MVP đang bật (`is_mvp_supported == true`).
     - Độ tin cậy OCR/extraction trung bình ≥ `MIN_CONFIDENCE` (mặc định `0.75`, cấu hình được).
     - Các trường khóa (họ tên, ngày sinh, số định danh...) không bị đánh dấu không chắc chắn.
   - Ngược lại → chuyển sang **Nhánh B (`GUIDANCE_FALLBACK`)**.
6. **Nhánh A — `VALIDATING` (Validation Engine):**
   - Rule 1 (`COMPLETENESS`): Kiểm tra đủ các giấy tờ bắt buộc của thủ tục.
   - Rule 2 (`REQUIRED_FIELDS`): Kiểm tra trường bắt buộc không rỗng.
   - Rule 3 (`FORMAT_CHECK`): Regex/schema định dạng ngày tháng (`DD/MM/YYYY`), số định danh cá nhân (12 chữ số), v.v.
   - Rule 4 (`CROSS_DOC_CONSISTENCY`): So khớp chéo trường tương ứng giữa nhiều giấy tờ (chuẩn hóa Unicode NFC, hoa/thường, khoảng trắng) — chỉ chạy khi cả hai trường đều đạt ngưỡng tin cậy.
   - Rule 5 (`MANUAL_VERIFICATION_FLAG`): Đánh dấu trường hợp biên (giấy tờ tẩy xóa, yếu tố nước ngoài, khác địa giới...) cần cán bộ xác minh.
7. **Nhánh B — `GUIDANCE_FALLBACK`:**
   - Truy vấn `Knowledge Base` bằng thông tin an toàn đã nhận dạng được (từ khóa, nhóm thủ tục, địa bàn).
   - Sinh danh sách câu hỏi cụ thể để người dân hỏi cán bộ và địa chỉ/bộ phận tiếp nhận có khả năng phụ trách.
   - Nếu không xác định được cơ quan đáng tin cậy → hướng dẫn liên hệ Trung tâm Phục vụ HCC / UBND địa phương hoặc Cổng DVCQG.
8. **`COMPLETED` — Trả kết quả theo 3 hướng:**
   - `PASS_PRECHECK` (Trường hợp A): Đạt tiêu chí kiểm tra sơ bộ + checklist bản gốc/bản sao + nơi nộp + disclaimer.
   - `NEEDS_FIX` (Trường hợp B): Thiếu/sai/không nhất quán + chỉ rõ giấy tờ/trường/giá trị lệch + giải thích SmartBot.
   - `OUT_OF_SCOPE_OR_UNVERIFIED` (Trường hợp C): Chưa đủ căn cứ / ngoài phạm vi + nơi cần hỏi + danh sách câu hỏi cho cán bộ.

---

## 5. Đặc tả dữ liệu & Schema Rule Engine

### 5.1. Schema Rule JSON (`rules/<procedure_code>.json`)
```json
{
  "procedure_code": "TTHC-02",
  "procedure_name": "Đăng ký khai sinh",
  "version": "1.0.0",
  "effective_date": "2025-07-01",
  "last_updated_at": "2026-12-26",
  "source": {
    "legal_basis": "Luật Hộ tịch 60/2014/QH13; Nghị định 118/2025/NĐ-CP",
    "source_url": "https://dichvucong.gov.vn"
  },
  "receiving_agency": {
    "name": "UBND cấp xã / Trung tâm Phục vụ hành chính công cấp xã",
    "online_portal": "https://dichvucong.gov.vn",
    "notes": "Hướng dẫn chung; cần kiểm tra địa phương cụ thể trước khi nộp."
  },
  "requires_ekyc": false,
  "required_documents": [
    { "doc_type": "to_khai_khai_sinh", "label": "Tờ khai đăng ký khai sinh", "mandatory": true, "accept_copy": false },
    { "doc_type": "giay_chung_sinh", "label": "Giấy chứng sinh", "mandatory": true, "accept_copy": false },
    { "doc_type": "cccd", "label": "CCCD/Thẻ căn cước người đi đăng ký", "mandatory": true, "accept_copy": true }
  ],
  "field_rules": [
    { "doc_type": "cccd", "field": "id_number", "required": true, "pattern": "^\\d{12}$", "min_confidence": 0.85 },
    { "doc_type": "giay_chung_sinh", "field": "child_dob", "required": true, "format": "DD/MM/YYYY", "min_confidence": 0.80 }
  ],
  "consistency_rules": [
    {
      "rule_id": "MATCH_PARENT_NAME",
      "left": { "doc_type": "to_khai_khai_sinh", "field": "parent_full_name" },
      "right": { "doc_type": "cccd", "field": "full_name" },
      "comparator": "normalized_exact_match",
      "severity": "ERROR"
    }
  ]
}
```

### 5.2. Mô hình bảng cơ sở dữ liệu (PostgreSQL)
- `sessions`: `id (UUID)`, `procedure_code`, `status`, `outcome` (`PASS_PRECHECK` | `NEEDS_FIX` | `OUT_OF_SCOPE_OR_UNVERIFIED` | `NEEDS_REUPLOAD`), `consent_accepted_at`, `expires_at`, `deleted_at`, `created_at`.
- `uploaded_files`: `id (UUID)`, `session_id`, `storage_key` (encrypted object), `mime_type`, `size_bytes`, `page_count`, `quality_score`, `doc_type`, `ocr_confidence`.
- `extracted_fields`: `id (UUID)`, `file_id`, `field_name`, `field_value`, `confidence`, `is_uncertain`.
- `validation_issues`: `id (UUID)`, `session_id`, `rule_id`, `severity` (`ERROR` | `WARNING` | `INFO`), `doc_type`, `field_name`, `message`, `citation_source`.
- `chat_messages`: `id (UUID)`, `session_id`, `role` (`user` | `assistant`), `content`, `citations (JSONB)`, `created_at`.
- `knowledge_documents`: `id (UUID)`, `procedure_code`, `title`, `content_chunk`, `source_url`, `legal_basis`, `effective_date`, `last_updated_at`.
- `audit_logs`: `id (UUID)`, `session_id`, `action`, `actor`, `ip_hash`, `created_at` (không ghi raw nội dung PII vào log).

---

## 6. Đặc tả API Backend (RESTful)

Base URL: `/api/v1`

| Method | Endpoint | Mô tả |
|---|---|---|
| `GET` | `/procedures` | Danh sách thủ tục MVP, thành phần hồ sơ yêu cầu và nguồn pháp lý |
| `POST` | `/sessions` | Tạo phiên kiểm tra mới (yêu cầu `consent_accepted: true`, optional `procedure_code`) |
| `POST` | `/sessions/{id}/files` | Upload ảnh/PDF (`multipart/form-data`), kiểm tra tệp và chất lượng sơ bộ |
| `POST` | `/sessions/{id}/analyze` | Chạy AI Orchestrator pipeline (OCR → Classify/Extract → Gate → Validation/Fallback) |
| `GET` | `/sessions/{id}` | Lấy trạng thái phiên, danh sách tệp, kết quả kiểm tra, lỗi/cảnh báo, nguồn trích dẫn |
| `POST` | `/sessions/{id}/chat` | Gửi câu hỏi tới SmartBot (gắn kết quả kiểm tra có cấu trúc của phiên) |
| `DELETE` | `/sessions/{id}` | Xóa toàn bộ tệp gốc và dữ liệu cá nhân của phiên theo yêu cầu người dùng |
| `GET` | `/health` | Kiểm tra trạng thái dịch vụ và kết nối adapter VNPT API |

### 6.1. Mẫu phản hồi `GET /api/v1/sessions/{id}`
```json
{
  "session_id": "550e8400-e29b-41d4-a716-446655440000",
  "status": "COMPLETED",
  "outcome": "NEEDS_FIX",
  "disclaimer": "Kết quả chỉ mang tính kiểm tra sơ bộ, không thay thế quyết định tiếp nhận của cơ quan nhà nước.",
  "procedure": {
    "code": "TTHC-02",
    "name": "Đăng ký khai sinh",
    "source_url": "https://dichvucong.gov.vn",
    "last_updated_at": "2026-12-26"
  },
  "issues": [
    {
      "rule_id": "MISSING_REQUIRED_DOC",
      "severity": "ERROR",
      "doc_type": "giay_chung_sinh",
      "message": "Chưa tìm thấy Giấy chứng sinh trong bộ hồ sơ tải lên.",
      "suggestion": "Vui lòng tải ảnh/PDF Giấy chứng sinh rõ nét hoặc mang bản chính khi đến nộp."
    }
  ],
  "guidance": {
    "receiving_agency": "UBND cấp xã / Trung tâm Phục vụ hành chính công cấp xã",
    "questions_for_officer": []
  },
  "expires_at": "2026-12-27T08:30:00Z"
}
```

---

## 7. Yêu cầu phi chức năng, Bảo mật & Tuân thủ

1. **Bảo vệ dữ liệu cá nhân (theo Luật 91/2025/QH15):**
   - Bắt buộc màn hình đồng ý (explicit consent) trước khi upload tài liệu chứa PII.
   - Mã hóa đường truyền (TLS 1.2+) và mã hóa lưu trữ (AES-256).
   - TTL tự động xóa tệp gốc mặc định sau `24 giờ` (cấu hình qua biến môi trường `FILE_RETENTION_HOURS`).
   - Hỗ trợ nút **"Xóa hồ sơ ngay"** gọi `DELETE /api/v1/sessions/{id}`.
   - Masking dữ liệu nhạy cảm (`id_number`, số điện thoại) trong logs và báo cáo lỗi.
2. **Độ an toàn AI & Chống suy diễn:**
   - Khi SmartBot không tìm thấy thông tin trong `Knowledge Base` → bắt buộc trả lời không đủ căn cứ, không bịa điều luật/địa chỉ.
   - Khi độ tin cậy OCR thấp → hiển thị rõ trường nào bị mờ/nghi ngờ và cho phép người dùng tải lại hoặc hỏi cán bộ.
3. **Hiệu năng mục tiêu (MVP):**
   - Kiểm tra tệp & chất lượng ảnh sơ bộ: `< 2s`/tệp.
   - Toàn pipeline 1 bộ hồ sơ (3–5 trang): `< 20s` (phụ thuộc latency thực tế của API VNPT).
4. **Kiến trúc Adapter cho VNPT API:**
   - Bọc `SmartReaderClient`, `SmartBotClient`, `EkycClient` sau interface chuẩn để có thể chạy chế độ `MOCK_MODE=true` khi dev/demo ngoại tuyến hoặc đổi endpoint nhanh khi BTC cấp tài liệu kỹ thuật.

---

## 8. Chỉ số đánh giá MVP (Evaluation Metrics)

| Nhóm chỉ số | Metric đo lường | Cách kiểm thử |
|---|---|---|
| OCR / trích xuất | CER/WER (text), Exact Match / F1 theo trường | So sánh đầu ra AI với tập 30–50 hồ sơ mẫu đã gán nhãn |
| Kiểm tra hồ sơ | Precision / Recall phát hiện thiếu giấy tờ, trống trường, lệch thông tin | Chèn lỗi có chủ đích (thiếu trang, sai tên, sai định dạng ngày) vào bộ test |
| Hướng dẫn sửa | Citation Accuracy (%) & rubric tính hành động (1–5) | Rà soát thủ công câu trả lời SmartBot đối chiếu tài liệu nguồn |
| Chỉ dẫn cơ quan | Routing Accuracy (%) | So sánh cơ quan/bộ phận gợi ý với dữ liệu chính thức theo từng thủ tục |
| An toàn khi không chắc chắn | Safe Abstention Rate (%) | Đưa ảnh mờ/thiếu góc/giấy tờ ngoài phạm vi → đo tỷ lệ chuyển đúng Nhánh B / `NEEDS_REUPLOAD` |

---

## 9. Kế hoạch triển khai MVP

| Giai đoạn | Hạng mục chính | Đầu ra |
|---|---|---|
| **Giai đoạn 1** | Chốt 3–5 thủ tục, rà soát văn bản pháp lý trong `legal_docs/`, xây `Knowledge Base` & file rule JSON | `rules/*.json`, bảng nguồn `source_url` |
| **Giai đoạn 2** | Xây Backend FastAPI, Validation Engine, Adapter SmartReader/SmartBot (có `MOCK_MODE`), DB migration | API `/api/v1/*` chạy được |
| **Giai đoạn 3** | Tích hợp key/endpoint thật của VNPT SmartReader & SmartBot; kiểm thử ảnh chụp/PDF thực tế | Pipeline E2E với dữ liệu thật |
| **Giai đoạn 4** | Xây Frontend (upload, trạng thái xử lý, 3 thẻ kết quả A/B/C, chat SmartBot, nút xóa dữ liệu) | Web app hoàn chỉnh |
| **Giai đoạn 5** | Chạy bộ hồ sơ test (đúng/thiếu/lệch/mờ/ngoài phạm vi), đo 5 nhóm metric và đóng gói demo | Báo cáo metric & kịch bản demo |

---

## 10. Các rủi ro kỹ thuật & điểm cần xác nhận từ BTC/VNPT

- **Endpoint & quota API thực tế:** Cần xác nhận danh sách mẫu giấy tờ SmartReader hỗ trợ bóc tách trực tiếp (CCCD, Giấy khai sinh, Giấy chứng sinh, CT01...).
- **Ngưỡng `confidence` thực tế:** SmartReader có trả confidence theo từng ký tự/trường hay không; nếu không có, cần dùng heuristic kiểm tra chất lượng ảnh + regex/dictionary cross-check.
- **Tốc độ xử lý & giới hạn file:** Cần xác nhận giới hạn dung lượng/trang/RPS của SmartReader và SmartBot để cấu hình hàng đợi (background task) phù hợp.
- **Thay đổi đơn vị hành chính địa phương:** Sau sắp xếp đơn vị hành chính và Nghị định 118/2025/NĐ-CP, địa chỉ UBND/Trung tâm Phục vụ HCC cần lưu theo bảng cấu hình có `last_updated_at` để cập nhật không cần sửa code.
