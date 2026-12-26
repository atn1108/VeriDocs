-- =============================================================================
-- VeriDocs — Supabase PostgreSQL Schema & Security Policies
-- Tuân thủ nguyên tắc tối thiểu hóa dữ liệu (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15)
-- Chạy trực tiếp trong Supabase Dashboard -> SQL Editor
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Phiên kiểm tra hồ sơ
create table if not exists public.sessions (
    id uuid primary key default gen_random_uuid(),
    case_code text unique not null,
    procedure_code text,
    user_label text default 'Người dân',
    status text not null default 'UPLOADED'
        check (status in ('UPLOADED', 'PREPROCESSING', 'OCR_EXTRACTING', 'CLASSIFYING', 'VALIDATING', 'GUIDANCE_FALLBACK', 'COMPLETED', 'DELETED')),
    outcome text
        check (outcome is null or outcome in ('PASS_PRECHECK', 'NEEDS_FIX', 'OUT_OF_SCOPE_OR_UNVERIFIED', 'NEEDS_REUPLOAD')),
    branch text,
    avg_confidence numeric(4, 2),
    consent_accepted_at timestamptz not null default now(),
    result_json jsonb,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default (now() + interval '24 hours'),
    deleted_at timestamptz
);

create index if not exists idx_sessions_expires_at on public.sessions (expires_at) where deleted_at is null;
create index if not exists idx_sessions_case_code on public.sessions (case_code);

-- 2. Tệp hồ sơ tải lên (lưu metadata; file gốc để trên Supabase Storage bucket riêng tư)
create table if not exists public.uploaded_files (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.sessions(id) on delete cascade,
    original_filename text not null,
    storage_key text not null,
    mime_type text,
    size_bytes bigint not null,
    quality_ok boolean not null default true,
    quality_reason text,
    doc_type text,
    ocr_confidence numeric(4, 2),
    created_at timestamptz not null default now()
);

create index if not exists idx_uploaded_files_session on public.uploaded_files (session_id);

-- 3. Trường thông tin đã trích xuất
create table if not exists public.extracted_fields (
    id uuid primary key default gen_random_uuid(),
    file_id uuid not null references public.uploaded_files(id) on delete cascade,
    field_name text not null,
    field_value text,
    confidence numeric(4, 2) not null default 0,
    is_uncertain boolean not null default false,
    created_at timestamptz not null default now()
);

create index if not exists idx_extracted_fields_file on public.extracted_fields (file_id);

-- 4. Kết quả kiểm tra / cảnh báo theo rule
create table if not exists public.validation_issues (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.sessions(id) on delete cascade,
    rule_id text not null,
    severity text not null check (severity in ('ERROR', 'WARNING', 'INFO')),
    doc_type text,
    field_name text,
    message text not null,
    suggestion text,
    citation_source text,
    created_at timestamptz not null default now()
);

create index if not exists idx_validation_issues_session on public.validation_issues (session_id);

-- 5. Lịch sử hỏi đáp SmartBot
create table if not exists public.chat_messages (
    id bigserial primary key,
    session_id uuid not null references public.sessions(id) on delete cascade,
    role text not null check (role in ('user', 'assistant')),
    content text not null,
    grounded boolean default true,
    citations jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now()
);

create index if not exists idx_chat_messages_session on public.chat_messages (session_id, created_at);

-- 6. Kho tri thức thủ tục hành chính & chunks pháp lý
create table if not exists public.knowledge_documents (
    id uuid primary key default gen_random_uuid(),
    chunk_id text unique not null,
    legal_code text,
    procedure_code text,
    title text,
    content_chunk text not null,
    source_url text,
    effective_date date,
    last_updated_at date not null default current_date,
    created_at timestamptz not null default now()
);

create index if not exists idx_knowledge_legal_code on public.knowledge_documents (legal_code);
create index if not exists idx_knowledge_procedure on public.knowledge_documents (procedure_code);

-- 7. Nhật ký kỹ thuật (KHÔNG lưu raw PII)
create table if not exists public.audit_logs (
    id bigserial primary key,
    session_id uuid references public.sessions(id) on delete set null,
    action text not null,
    actor text default 'system',
    detail text,
    created_at timestamptz not null default now()
);

-- =============================================================================
-- Row Level Security (RLS)
-- Mặc định bật RLS trên mọi bảng; truy cập ghi/xóa nhạy cảm nên đi qua backend service_role.
-- Knowledge base cho phép đọc công khai (anon).
-- =============================================================================
alter table public.sessions enable row level security;
alter table public.uploaded_files enable row level security;
alter table public.extracted_fields enable row level security;
alter table public.validation_issues enable row level security;
alter table public.chat_messages enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "Public read knowledge_documents" on public.knowledge_documents;
create policy "Public read knowledge_documents"
    on public.knowledge_documents for select
    using (true);

-- Demo policies cho anon client khi chưa gắn Supabase Auth (tắt khi lên production có Auth!)
drop policy if exists "Anon demo insert sessions" on public.sessions;
create policy "Anon demo insert sessions"
    on public.sessions for insert
    with check (true);

drop policy if exists "Anon demo select sessions" on public.sessions;
create policy "Anon demo select sessions"
    on public.sessions for select
    using (deleted_at is null);

drop policy if exists "Anon demo update sessions" on public.sessions;
create policy "Anon demo update sessions"
    on public.sessions for update
    using (true);

drop policy if exists "Anon demo all chat_messages" on public.chat_messages;
create policy "Anon demo all chat_messages"
    on public.chat_messages for all
    using (true) with check (true);

drop policy if exists "Anon demo all validation_issues" on public.validation_issues;
create policy "Anon demo all validation_issues"
    on public.validation_issues for all
    using (true) with check (true);

-- =============================================================================
-- Storage bucket riêng tư cho ảnh/PDF hồ sơ (tự xóa theo TTL bằng Edge Function/Cron)
-- =============================================================================
insert into storage.buckets (id, name, public)
values ('veridocs-uploads', 'veridocs-uploads', false)
on conflict (id) do nothing;

-- Hàm dọn dẹp phiên hết hạn (TTL 24h)
create or replace function public.purge_expired_veridocs_sessions()
returns integer
language plpgsql
security definer
as $$
declare
    affected integer;
begin
    delete from public.uploaded_files
    where session_id in (select id from public.sessions where expires_at < now());

    delete from public.chat_messages
    where session_id in (select id from public.sessions where expires_at < now());

    update public.sessions
    set status = 'DELETED',
        outcome = null,
        result_json = null,
        deleted_at = now()
    where expires_at < now() and deleted_at is null;

    get diagnostics affected = row_count;
    return affected;
end;
$$;
