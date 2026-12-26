# VeriDocs

**AI-Powered Administrative Document Verification & Guidance System**  
VNPT AI Hackathon — Đề tài 04: AI phục vụ cơ quan nhà nước.

## Tính năng chính
- Tự kiểm tra sơ bộ **8 thủ tục hành chính dân sinh thường ngày** (`TTHC-01` → `TTHC-08`) và **13 loại giấy tờ hay gặp**.
- Giao diện web (React + TypeScript + Tailwind CSS, sẵn sàng deploy **Vercel**) bám sát luồng `Trang chủ → Kiểm tra hồ sơ → Kết quả kiểm tra`.
- Kết quả đối chiếu rõ ràng theo 3 hướng: **Đạt kiểm tra sơ bộ**, **Cần bổ sung / sửa đổi**, **Cần cán bộ xác minh** (kèm cảnh báo độ tin cậy `< 0.75`).
- Hỏi đáp **SmartBot** bám nguồn quy định có trích dẫn điều luật/văn bản.
- Nút **Xóa toàn bộ phiên & ảnh gốc** theo Luật Bảo vệ dữ liệu cá nhân `91/2025/QH15`.
- Schema PostgreSQL & Storage riêng tư sẵn sàng cho **Supabase** (`supabase/schema.sql`).
- Backend **FastAPI** (`app/`) có `MOCK_MODE=true` chạy ngay offline và adapter chờ nối live `VNPT SmartReader` / `SmartBot` / `eKYC`.

## Cấu trúc thư mục
- `web/` — Frontend Vite + React + TypeScript + Tailwind CSS (deploy Vercel)
- `app/` — Backend FastAPI, Validation Engine, AI Orchestrator, VNPT Adapters
- `data/` — Rule JSON cho 8 thủ tục & 13 loại giấy tờ
- `legal_docs/` — 13 PDF văn bản pháp luật chính thức (`vanban.chinhphu.vn`) & `kb_chunks.jsonl` (155 RAG chunks)
- `supabase/schema.sql` — Schema PostgreSQL, RLS policy & hàm dọn TTL 24h cho Supabase
- `scripts/` — Script crawl văn bản pháp luật & tách text/chunk KB
- `tests/` — Kiểm thử pytest cho API & Validation Engine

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

## Deploy Vercel + Supabase
1. Tạo project **Supabase** → vào **SQL Editor** → chạy [supabase/schema.sql](supabase/schema.sql).
2. Điền biến môi trường (xem [.env.example](.env.example)):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_API_BASE_URL` (tùy chọn nếu đã deploy FastAPI backend)
3. Import repo lên **Vercel** — file [vercel.json](vercel.json) đã cấu hình sẵn `web/dist`.

> **Lưu ý:** Kết quả của VeriDocs chỉ mang tính kiểm tra sơ bộ, không thay thế quyết định tiếp nhận/thẩm định của cơ quan nhà nước có thẩm quyền.
