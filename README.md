# VeriDocs

**AI-Powered Administrative Document Verification & Guidance System**  
VNPT AI Hackathon — Đề tài 04: AI phục vụ cơ quan nhà nước.

- **Web Live (Vercel):** https://veridocs-ten.vercel.app
- **Repository:** https://github.com/atn1108/VeriDocs

## Trạng thái triển khai thực tế (đối chiếu `note.docx`)

| Thành phần | Trạng thái | Ghi chú |
|---|---|---|
| Frontend (`web/`) — React + Vite + Tailwind | **LIVE trên Vercel** | 3 màn hình (`Trang chủ`, `Kiểm tra hồ sơ`, `Kết quả kiểm tra`), Markdown chat + auto-scroll, nút xóa phiên |
| **VNPT SmartReader OCR** (`api/ocr.js` & `app/vnpt_adapters.py`) | **LIVE thật (`HTTP 200`)** | Đã nối đúng luồng 2 bước: `POST /file-service/v1/addFile` → `POST /rpa-service/aidigdoc/v1/ocr/scan` (`details=true`). Secret lưu dạng encrypted env trên Vercel *(JWT hiện có hạn 24h)* |
| **Phân loại giấy tờ & chặn ảnh ngoài phạm vi** | **LIVE trên Vercel** | Yêu cầu khớp tiêu đề chính hoặc `>= 2` từ khóa; kiểm tra tín hiệu văn bản hành chính (`ADMIN_DOC_SIGNALS`); ảnh không liên quan rẽ sang `OUT_OF_SCOPE_OR_UNVERIFIED` |
| **Kho tri thức pháp lý (`legal_docs/`)** | **21 PDF • 711 RAG chunks** | 6 văn bản text gốc Công báo đã chunking (`kb_chunks.jsonl`); 15 văn bản PDF scan chưa có text layer |
| **Chatbot LLM đa lượt (`api/chat.js`)** | **Sẵn sàng — chờ LLM key** | Đã bỏ reply hardcode; tự nhận `VNPT_SMARTBOT_*`, `AI_GATEWAY_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `CUSTOM_LLM_URL`, hoặc `GEMINI_COOKIES` |
| **Danh mục thủ tục (`data/procedures_rules.json`)** | **5 `mvp_candidate` + 9 `draft`** | Toàn bộ gắn `review_status` & `needs_official_verification: true` để rà soát nghiệp vụ trước khi chốt `verified` |
| **Database Supabase (`supabase/schema.sql`)** | **Đã tạo schema `veridocs`** | 7 bảng đều bật RLS + Storage bucket riêng tư `veridocs-uploads` (nằm trong schema riêng của project `bot`). *Cần siết policy RLS & auth trước khi dùng hồ sơ cá nhân thật* |
| **Backend FastAPI (`app/`)** | **Local / SQLite** | Đã đồng bộ `SmartReaderClient` sang endpoint thật; mặc định `VERIDOCS_MOCK_MODE=true` khi chạy local chưa điền token (5/5 `pytest` pass) |
| **VNPT eKYC** | **Tùy chọn (chưa nối live)** | Chỉ bật khi thủ tục thật sự cần và có sự đồng ý người dùng |

> **Phân biệt kiến trúc đang chạy:** Bản **live trên Vercel** dùng `web/` + Vercel Serverless Functions (`/api/ocr.js`, `/api/chat.js`) + Supabase (`veridocs` schema). Bản **local backend** `app/` dùng FastAPI + SQLite (`runtime_storage/veridocs.sqlite3`).

## Cấu trúc thư mục
- `web/` — Frontend React + TypeScript + Tailwind CSS (deploy Vercel)
- `api/` — Vercel Serverless Functions (`/api/ocr.js` gọi VNPT SmartReader thật, `/api/chat.js` gọi LLM + RAG 711 chunks)
- `app/` — Backend FastAPI, Validation Engine, AI Orchestrator, VNPT Adapters
- `data/` — Bộ rule 14 thủ tục (5 `mvp_candidate`, 9 `draft`) & 13 loại giấy tờ
- `legal_docs/` — 21 PDF văn bản pháp luật chính thức (`vanban.chinhphu.vn`) & `kb_chunks.jsonl` (711 RAG chunks)
- `supabase/schema.sql` — Schema PostgreSQL (`veridocs`), RLS & hàm dọn TTL 24h
- `scripts/` — Script crawl văn bản pháp luật & tách text/chunk KB
- `tests/` — Kiểm thử pytest cho backend FastAPI & Validation Engine

## Chạy local
### 1. Frontend (`web/`)
```bash
cd web
npm install
npm run dev
```

### 2. Backend (`app/`)
```bash
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 3. Chạy test backend
```bash
pytest -v
```

## Biến môi trường
Xem đầy đủ trong [.env.example](.env.example). **Không bao giờ** commit token/cookie/API key vào GitHub — cấu hình trên Vercel dạng **Encrypted / Sensitive**.

> **Lưu ý:** Kết quả của VeriDocs chỉ là **kiểm tra sơ bộ theo bộ quy tắc hiện có**, không thay thế cán bộ và không phải quyết định tiếp nhận hoặc xác nhận giá trị pháp lý. Không dùng hồ sơ cá nhân thật trên bản demo công khai trước khi hoàn thiện xác thực, phân quyền và siết RLS.
