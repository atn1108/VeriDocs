import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  FileCheck2,
  FileText,
  MessageSquare,
  Send,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  DEFAULT_DEMO_MESSAGES,
  DEFAULT_DEMO_RESULT,
  PROCEDURES,
  askSmartBot,
  deleteSessionRecord,
  runVerification,
} from './lib/api';
import MarkdownText from './components/MarkdownText';
import type { ChatMessage, CheckTone, ProcedureRule, VerificationResult, ViewTab } from './types';

function checkRowClasses(tone: CheckTone): string {
  switch (tone) {
    case 'success':
      return 'bg-[#e3f4e8] border-[#c8e7d2] text-[#143d25]';
    case 'error':
      return 'bg-[#fae7e4] border-[#f2c8c1] text-[#5c1e16]';
    case 'warning':
      return 'bg-[#fdf4d9] border-[#f0dfb1] text-[#5c4310]';
    default:
      return 'bg-slate-50 border-slate-200 text-slate-800';
  }
}

function bannerClasses(outcome: VerificationResult['outcome']): {
  box: string;
  badge: string;
} {
  if (outcome === 'PASS_PRECHECK') {
    return {
      box: 'bg-[#e6f4ea] border-[#c4e3ce]',
      badge: 'bg-[#ccebd5] text-[#17592d]',
    };
  }
  if (outcome === 'NEEDS_FIX') {
    return {
      box: 'bg-[#fdf6dc] border-[#ece0b8]',
      badge: 'bg-[#f4dfa1] text-[#704e10]',
    };
  }
  if (outcome === 'NEEDS_REUPLOAD') {
    return {
      box: 'bg-[#fae7e4] border-[#f2c8c1]',
      badge: 'bg-[#f4c7c0] text-[#7a2016]',
    };
  }
  return {
    box: 'bg-[#f4f5f7] border-[#d6dae0]',
    badge: 'bg-[#e2e6ec] text-[#283548]',
  };
}

export default function App() {
  const [tab, setTab] = useState<ViewTab>('upload');
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState('');
  const [sending, setSending] = useState(false);
  const [chatDrawerOpen, setChatDrawerOpen] = useState(false);
  const resultChatEndRef = useRef<HTMLDivElement | null>(null);
  const drawerChatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tab === 'result') {
      resultChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    } else if (chatDrawerOpen) {
      drawerChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages, sending, tab, chatDrawerOpen]);

  // Upload screen state
  const [selectedCode, setSelectedCode] = useState<string>(PROCEDURES[0]?.procedure_code ?? 'TTHC-01');
  const [files, setFiles] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deletedBanner, setDeletedBanner] = useState(false);

  const selectedProcedure: ProcedureRule = useMemo(
    () => PROCEDURES.find((p) => p.procedure_code === selectedCode) ?? PROCEDURES[0],
    [selectedCode]
  );

  async function handleSendQuestion(e: React.FormEvent) {
    e.preventDefault();
    const text = question.trim();
    if (!text || sending) return;

    const contextResult: VerificationResult = result ?? {
      sessionId: 'demo-general',
      caseCode: 'HỎI-ĐÁP',
      checkedDate: '',
      userName: '',
      procedureCode: selectedProcedure.procedure_code,
      procedureTitle: selectedProcedure.procedure_name,
      outcome: 'OUT_OF_SCOPE_OR_UNVERIFIED',
      badgeText: '',
      subtitle: 'Người dùng đang hỏi đáp chung về thủ tục hành chính trước khi tải hồ sơ.',
      advice: '',
      avgConfidence: 0,
      checks: [],
      receivingAgency: selectedProcedure.receiving_agency.name,
      legalBasis: selectedProcedure.source.legal_basis,
      sourceUrl: selectedProcedure.source.source_url,
      questionsForOfficer: [],
      dataMode: 'demo',
    };

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');
    setSending(true);
    try {
      const { reply, citation } = await askSmartBot(text, contextResult, messages);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: reply,
          citation,
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteSession() {
    if (result) {
      await deleteSessionRecord(result.sessionId);
    }
    setResult(null);
    setMessages([]);
    setFiles([]);
    setConsent(false);
    setDeletedBanner(true);
    setTab('upload');
  }

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault();
    setUploadError(null);
    if (!consent) {
      setUploadError('Bắt buộc tick đồng ý xử lý dữ liệu cá nhân theo Luật 91/2025/QH15.');
      return;
    }
    if (files.length === 0) {
      setUploadError('Vui lòng chọn ít nhất 01 ảnh (JPG/PNG/WEBP) hoặc tệp PDF.');
      return;
    }
    setAnalyzing(true);
    try {
      const res = await runVerification(selectedProcedure, files, consent);
      setResult(res);
      setDeletedBanner(false);
      setMessages([
        {
          id: `sys-${Date.now()}`,
          role: 'assistant',
          content: `Đã kiểm tra sơ bộ hồ sơ "${res.procedureTitle}". ${res.subtitle}. Bác/anh chị có thể hỏi thêm về nơi nộp, giấy tờ cần mang theo hoặc cách khắc phục.`,
          citation: res.legalBasis,
        },
      ]);
      setTab('result');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Có lỗi xảy ra khi kiểm tra hồ sơ.');
    } finally {
      setAnalyzing(false);
    }
  }

  const activeBanner = result ? bannerClasses(result.outcome) : null;

  return (
    <div className="min-h-screen bg-[#f5f6f8] text-slate-900 flex flex-col">
      {/* HEADER */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20 h-[72px] flex items-center">
        <div className="max-w-[1320px] w-full mx-auto px-5 flex items-center justify-between gap-4">
          {/* Left: Logo + Breadcrumb */}
          <div className="flex flex-col justify-center min-w-0">
            <button
              type="button"
              onClick={() => setTab('home')}
              className="flex items-center gap-2 text-left w-fit"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border-2 border-[#0f213d] text-[#0f213d] shrink-0">
                <FileCheck2 className="h-5 w-5" />
              </span>
              <span className="text-[21px] font-bold tracking-tight text-[#0f213d] leading-none">
                VeriDocs
              </span>
            </button>
            <nav className="mt-1 flex items-center gap-1.5 text-[12.5px] text-slate-500 whitespace-nowrap">
              <button
                type="button"
                onClick={() => setTab('home')}
                className={`hover:text-[#0f213d] transition-colors ${tab === 'home' ? 'text-[#0f213d] font-medium' : ''}`}
              >
                Trang chủ
              </button>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <button
                type="button"
                onClick={() => setTab('upload')}
                className={`hover:text-[#0f213d] transition-colors ${tab === 'upload' ? 'text-[#0f213d] font-medium' : ''}`}
              >
                Kiểm tra hồ sơ
              </button>
              {result && (
                <>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <button
                    type="button"
                    onClick={() => setTab('result')}
                    className={`hover:text-[#0f213d] transition-colors ${tab === 'result' ? 'text-[#0f213d] font-medium' : ''}`}
                  >
                    Kết quả kiểm tra
                  </button>
                </>
              )}
            </nav>
          </div>

          {/* Right: Session info + Delete (only shown when an active session exists) */}
          <div className="flex items-center gap-3 text-[13px] shrink-0">
            {result ? (
              <>
                <div className="text-slate-600 hidden md:flex items-center gap-2 whitespace-nowrap">
                  <span>
                    Mã hồ sơ: <strong className="text-slate-900 font-semibold">{result.caseCode}</strong>
                  </span>
                  <span className="text-slate-300">•</span>
                  <span>
                    <strong className="text-slate-900 font-semibold">{result.checkedDate}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteSession}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#dc3545] text-[#c82333] bg-white hover:bg-[#fff5f5] font-medium transition-colors whitespace-nowrap"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>Xóa phiên &amp; ảnh gốc</span>
                </button>
              </>
            ) : (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                Không yêu cầu đăng nhập
              </span>
            )}
          </div>
        </div>
      </header>

      {/* MAIN CONTENT */}
      <main className="flex-1 max-w-[1320px] w-full mx-auto px-5 py-6">
        {deletedBanner && tab === 'upload' && (
          <div className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>Đã xóa toàn bộ phiên kiểm tra, dữ liệu trích xuất và ảnh gốc theo yêu cầu.</span>
          </div>
        )}

        {/* TAB: RESULT (matches uploaded reference layout) */}
        {tab === 'result' && result && activeBanner && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN (~65%) */}
            <div className="lg:col-span-8 flex flex-col gap-5">
              {/* Status Banner */}
              <section className={`rounded-2xl border p-6 shadow-sm ${activeBanner.box}`}>
                <span
                  className={`inline-block rounded-md px-3 py-1 text-[12px] font-bold uppercase tracking-wide ${activeBanner.badge}`}
                >
                  {result.badgeText}
                </span>
                <h1 className="mt-3 text-[24px] sm:text-[26px] font-bold text-[#111c2d] leading-snug">
                  Kết quả kiểm tra hồ sơ: {result.procedureTitle}
                </h1>
                <p className="mt-1.5 text-[15px] text-slate-600">{result.subtitle}</p>
              </section>

              {/* Validation Checks Card */}
              <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <h2 className="text-[14px] font-bold uppercase tracking-wide text-[#0f213d] mb-4">
                  KẾT QUẢ ĐỐI CHIẾU &amp; KIỂM TRA
                </h2>

                <div className="flex flex-col gap-3">
                  {result.checks.map((item) => (
                    <div
                      key={item.id}
                      className={`rounded-xl border px-4 py-3.5 flex items-start gap-3 ${checkRowClasses(item.tone)}`}
                    >
                      <span className="mt-0.5 shrink-0">
                        {item.tone === 'success' ? (
                          <Check className="h-5 w-5 text-[#1b7a3d]" strokeWidth={2.5} />
                        ) : item.tone === 'error' ? (
                          <AlertTriangle className="h-5 w-5 text-[#b42318]" />
                        ) : (
                          <AlertTriangle className="h-5 w-5 text-[#a16207]" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[15.5px] font-semibold leading-snug">{item.title}</div>
                        {item.detail && (
                          <p className="mt-1 text-[13.5px] opacity-85 leading-relaxed">{item.detail}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Footer Advice */}
                <div className="mt-5 pt-4 border-t border-slate-100 text-[14.5px] text-slate-800">
                  <strong className="font-semibold text-[#0f213d]">Lời khuyên:</strong> {result.advice}
                </div>
                <p className="mt-2 text-[12px] text-slate-500">
                  Lưu ý: Đây là kết quả kiểm tra sơ bộ tự động, không thay thế quyết định tiếp nhận của cơ quan nhà nước có thẩm quyền.
                </p>
              </section>
            </div>

            {/* RIGHT COLUMN (~35%): SMARTBOT Q&A */}
            <aside className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white shadow-sm flex flex-col overflow-hidden lg:sticky lg:top-[88px]">
              <div className="px-5 pt-5 pb-3.5 border-b border-slate-100">
                <h2 className="text-[18px] font-bold text-[#0f213d]">Hỏi đáp dựa trên quy định</h2>
                <span className="mt-2 inline-block rounded-md bg-slate-100 border border-slate-200 px-2.5 py-1 text-[12px] text-slate-600">
                  Nguồn: Kho dữ liệu thủ tục hành chính
                </span>
              </div>

              <div className="p-4 flex flex-col gap-3.5 max-h-[430px] overflow-y-auto bg-white">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-4 py-3 text-[14px] leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-[#eff1f4] text-slate-800'
                          : 'bg-[#ebf2f9] text-[#132238] border border-[#dce7f3]'
                      }`}
                    >
                      <MarkdownText content={m.content} />
                      {m.citation && (
                        <div className="mt-2 text-[11.5px] text-slate-500">
                          Trích dẫn: {m.citation}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {sending && (
                  <div className="text-xs text-slate-400 italic px-2">Đang tra cứu quy định...</div>
                )}
                <div ref={resultChatEndRef} />
              </div>

              <form onSubmit={handleSendQuestion} className="p-4 pt-3 border-t border-slate-100 bg-white">
                <textarea
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendQuestion(e);
                    }
                  }}
                  rows={2}
                  placeholder="Gõ câu hỏi của bác/anh chị tại đây..."
                  className="w-full resize-none rounded-xl border border-slate-300 px-3.5 py-2.5 text-[14px] text-slate-900 placeholder:text-slate-400 focus:border-[#0f213d] focus:outline-none focus:ring-2 focus:ring-[#0f213d]/10"
                />
                <button
                  type="submit"
                  disabled={sending || !question.trim()}
                  className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#10233f] hover:bg-[#19335b] disabled:opacity-50 px-4 py-3 text-[14.5px] font-semibold text-white transition-colors"
                >
                  <Send className="h-4 w-4" />
                  <span>Gửi câu hỏi</span>
                </button>
              </form>
            </aside>
          </div>
        )}

        {/* TAB: UPLOAD & SELECT PROCEDURE */}
        {tab === 'upload' && (
          <div className="max-w-4xl mx-auto rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
            <h1 className="text-2xl font-bold text-[#0f213d]">Kiểm tra sơ bộ hồ sơ hành chính</h1>
            <p className="mt-1.5 text-sm text-slate-600">
              Chọn thủ tục thường gặp, tải ảnh chụp hoặc PDF giấy tờ để VeriDocs đối chiếu thành phần và cảnh báo lỗi trước khi đến bộ phận một cửa.
            </p>

            <form onSubmit={handleAnalyze} className="mt-6 space-y-5">
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-2">
                  1. Chọn thủ tục hành chính
                </label>
                <select
                  value={selectedCode}
                  onChange={(e) => setSelectedCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm bg-white focus:border-[#0f213d] focus:outline-none"
                >
                  {PROCEDURES.map((p) => (
                    <option key={p.procedure_code} value={p.procedure_code}>
                      {p.procedure_code} — {p.procedure_name} ({p.category})
                    </option>
                  ))}
                </select>
                <div className="mt-3 rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm">
                  <div className="font-semibold text-[#0f213d] mb-2">Thành phần hồ sơ tham khảo:</div>
                  <ul className="space-y-1 text-slate-700 list-disc pl-5">
                    {selectedProcedure.required_documents.map((d) => (
                      <li key={d.doc_type}>
                        {d.label}{' '}
                        <span className="text-xs text-slate-500">
                          ({d.mandatory ? 'Bắt buộc' : 'Tùy chọn'} • {d.accept_copy ? 'Chấp nhận bản sao' : 'Ưu tiên bản chính'})
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2.5 text-xs text-slate-500">
                    Nơi tiếp nhận: {selectedProcedure.receiving_agency.name}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-2">
                  2. Tải lên ảnh chụp hoặc PDF giấy tờ
                </label>
                <label className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100/70 transition-colors px-6 py-8 cursor-pointer">
                  <UploadCloud className="h-9 w-9 text-[#0f213d] mb-2" />
                  <span className="text-sm font-medium text-slate-800">
                    Bấm để chọn tệp JPG, PNG, WEBP hoặc PDF (tối đa 10 MB/tệp)
                  </span>
                  <span className="text-xs text-slate-500 mt-1">
                    Gợi ý đặt tên rõ ràng khi chạy demo (vd: cccd.png, to_khai_ct01.png, giay_chung_sinh.pdf)
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".jpg,.jpeg,.png,.webp,.pdf"
                    className="hidden"
                    onChange={(e) => setFiles(Array.from(e.target.files || []))}
                  />
                </label>
                {files.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {files.map((f, idx) => (
                      <li
                        key={`${f.name}-${idx}`}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <FileText className="h-4 w-4 text-slate-500 shrink-0" />
                          <span className="truncate">{f.name}</span>
                        </span>
                        <span className="text-xs text-slate-500 shrink-0 ml-2">
                          {(f.size / 1024).toFixed(1)} KB
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-[#0f213d]"
                />
                <span>
                  Tôi đồng ý để VeriDocs xử lý tạm thời các tệp vừa tải lên nhằm mục đích kiểm tra sơ bộ hồ sơ hành chính (theo <strong>Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15</strong>). Tôi có thể xóa toàn bộ phiên bất kỳ lúc nào.
                </span>
              </label>

              {uploadError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">
                  {uploadError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={analyzing}
                  className="rounded-xl bg-[#10233f] hover:bg-[#19335b] disabled:opacity-50 px-6 py-3 text-sm font-semibold text-white transition-colors"
                >
                  {analyzing ? 'Đang kiểm tra...' : 'Kiểm tra sơ bộ hồ sơ'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResult(DEFAULT_DEMO_RESULT);
                    setMessages(DEFAULT_DEMO_MESSAGES);
                    setTab('result');
                  }}
                  className="rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-5 py-3 text-sm font-medium text-slate-700 transition-colors"
                >
                  Xem lại mẫu kết quả VD-2026-0842
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TAB: HOME */}
        {tab === 'home' && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-slate-200 bg-white px-7 py-8 sm:px-9 sm:py-9 shadow-sm">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
                <div className="max-w-2xl">
                  <h1 className="text-2xl sm:text-[30px] font-bold text-[#0f213d] leading-tight">
                    Tự kiểm tra sơ bộ hồ sơ hành chính trước khi ra UBND
                  </h1>
                  <p className="mt-3 text-[15px] text-slate-600 leading-relaxed">
                    Tải ảnh chụp hoặc PDF giấy tờ để hệ thống nhận diện, đối chiếu thành phần hồ sơ và hướng dẫn những mục cần sửa trước khi đến bộ phận một cửa.
                  </p>
                </div>
                <div className="shrink-0">
                  <button
                    type="button"
                    onClick={() => setTab('upload')}
                    className="w-full md:w-auto rounded-xl bg-[#10233f] hover:bg-[#19335b] px-6 py-3.5 text-[14.5px] font-semibold text-white transition-colors whitespace-nowrap"
                  >
                    Bắt đầu kiểm tra hồ sơ
                  </button>
                </div>
              </div>
            </section>

            <section>
              <h2 className="text-[17px] font-bold text-[#0f213d] mb-3.5">
                {PROCEDURES.length} thủ tục thường gặp được hỗ trợ
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {PROCEDURES.map((proc) => (
                  <button
                    key={proc.procedure_code}
                    type="button"
                    onClick={() => {
                      setSelectedCode(proc.procedure_code);
                      setTab('upload');
                    }}
                    className="h-full flex flex-col justify-between text-left rounded-2xl border border-slate-200 bg-white p-5 hover:border-[#0f213d]/40 hover:shadow-sm transition-colors"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs mb-2.5">
                        <span className="font-bold text-[#0f213d] bg-slate-100 px-2 py-0.5 rounded shrink-0">
                          {proc.procedure_code}
                        </span>
                        <span className="text-slate-500 truncate">{proc.category}</span>
                      </div>
                      <div className="font-semibold text-[15px] text-slate-900 leading-snug">
                        {proc.procedure_name}
                      </div>
                    </div>
                    <p className="mt-3 text-xs text-slate-500 line-clamp-2">
                      {proc.receiving_agency.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* FLOATING CHATBOT (always reachable on Home & Upload tabs) */}
      {tab !== 'result' && (
        <div className="fixed bottom-5 right-5 z-30 flex flex-col items-end">
          {chatDrawerOpen && (
            <div className="mb-3 w-[360px] max-w-[calc(100vw-2.5rem)] rounded-2xl border border-slate-200 bg-white shadow-xl flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-[#10233f] text-white">
                <div className="min-w-0">
                  <div className="text-[14.5px] font-semibold leading-tight">
                    Hỏi đáp dựa trên quy định
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    Nguồn: Kho dữ liệu thủ tục hành chính
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setChatDrawerOpen(false)}
                  aria-label="Đóng khung hỏi đáp"
                  className="rounded-lg p-1 text-slate-200 hover:bg-white/10 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-3.5 flex flex-col gap-3 max-h-[340px] min-h-[180px] overflow-y-auto bg-white">
                {messages.length === 0 ? (
                  <div className="text-[13px] text-slate-500 leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-3">
                    Hỏi bất kỳ điều gì về thủ tục hành chính, giấy tờ cần chuẩn bị, nơi nộp hoặc Luật Căn cước / Giao dịch điện tử.
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed ${
                          m.role === 'user'
                            ? 'bg-[#eff1f4] text-slate-800'
                            : 'bg-[#ebf2f9] text-[#132238] border border-[#dce7f3]'
                        }`}
                      >
                        <MarkdownText content={m.content} />
                        {m.citation && (
                          <div className="mt-1.5 text-[11px] text-slate-500">
                            Trích dẫn: {m.citation}
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
                {sending && (
                  <div className="text-xs text-slate-400 italic px-1">Đang tra cứu quy định...</div>
                )}
                <div ref={drawerChatEndRef} />
              </div>

              <form onSubmit={handleSendQuestion} className="p-3 border-t border-slate-100 bg-white">
                <div className="flex items-end gap-2">
                  <textarea
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendQuestion(e);
                      }
                    }}
                    rows={2}
                    placeholder="Gõ câu hỏi của bác/anh chị..."
                    className="flex-1 resize-none rounded-xl border border-slate-300 px-3 py-2 text-[13px] focus:border-[#0f213d] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || !question.trim()}
                    aria-label="Gửi câu hỏi"
                    className="h-10 w-10 shrink-0 inline-flex items-center justify-center rounded-xl bg-[#10233f] hover:bg-[#19335b] disabled:opacity-50 text-white transition-colors"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          )}

          <button
            type="button"
            onClick={() => setChatDrawerOpen((open) => !open)}
            className="inline-flex items-center gap-2 rounded-full bg-[#10233f] hover:bg-[#19335b] text-white px-4 py-3 text-[14px] font-semibold shadow-lg transition-colors"
          >
            <MessageSquare className="h-4 w-4" />
            <span>{chatDrawerOpen ? 'Thu gọn' : 'Hỏi đáp quy định'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
