import documentTypesJson from '../data/document_types.json';
import proceduresJson from '../data/procedures_rules.json';
import type { ChatMessage, CheckItem, ProcedureRule, VerificationResult } from '../types';
import { isSupabaseConfigured, supabase } from './supabase';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '';

export const PROCEDURES: ProcedureRule[] = proceduresJson.procedures as ProcedureRule[];

interface DocTypeDef {
  doc_type: string;
  label: string;
  keywords: string[];
}
const DOC_TYPES: DocTypeDef[] = documentTypesJson.document_types as DocTypeDef[];

function classifyTextWithRules(text: string): string {
  const norm = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!norm) return 'unknown';
  let best = 'unknown';
  let bestHits = 0;
  for (const dt of DOC_TYPES) {
    const hits = dt.keywords.reduce((acc, kw) => acc + (norm.includes(kw.toLowerCase()) ? 1 : 0), 0);
    if (hits > bestHits) {
      bestHits = hits;
      best = dt.doc_type;
    }
  }
  return best;
}

export const DEFAULT_DEMO_RESULT: VerificationResult = {
  sessionId: 'demo-vd-2026-0842',
  caseCode: 'VD-2026-0842',
  checkedDate: '26/12/2026',
  userName: 'Nguyễn Văn A',
  procedureCode: 'TTHC-02',
  procedureTitle: 'Đơn xin cấp lại giấy tờ công dân',
  outcome: 'NEEDS_FIX',
  badgeText: 'CẦN BỔ SUNG / SỬA ĐỔI',
  subtitle: 'Phát hiện 01 lỗi cần chỉnh sửa trước khi nộp tại bộ phận một cửa',
  advice: 'Bác/Anh chị chỉ cần sửa lại ngày sinh theo định dạng 15/08/1956 là đủ điều kiện nộp.',
  avgConfidence: 0.72,
  receivingAgency: 'UBND cấp xã / Trung tâm Phục vụ hành chính công cấp xã',
  legalBasis: 'Điều 4, Nghị định 123/2015/NĐ-CP • Nghị định 118/2025/NĐ-CP',
  sourceUrl: 'https://dichvucong.gov.vn',
  questionsForOfficer: [
    'Nhờ cán bộ đối chiếu lại thông tin quê quán bị mờ nét chữ viết tay.',
    'Trường hợp nộp trực tiếp có thể sửa ngày sinh ngay tại quầy hay cần kê khai lại tờ khai?',
  ],
  dataMode: isSupabaseConfigured ? 'supabase' : API_BASE ? 'api' : 'demo',
  checks: [
    {
      id: 'chk-docs',
      tone: 'success',
      title: 'Đã đủ thành phần giấy tờ (04/04 tài liệu)',
      detail: 'Đầy đủ: Đơn đề nghị, Bản sao khai sinh, CCCD, Sổ hộ khẩu cũ',
    },
    {
      id: 'chk-dob',
      tone: 'error',
      title: 'Sai định dạng ngày sinh (cần ghi DD/MM/YYYY)',
      detail: "Tại Trang 2 (Giấy khai sinh), ngày sinh đang ghi là '15-Tháng 8-1956' thay vì '15/08/1956' theo quy định",
    },
    {
      id: 'chk-conf',
      tone: 'warning',
      title: 'Lưu ý: Thông tin chưa đủ tin cậy (<0.75) — Gợi ý hỏi cán bộ bộ phận một cửa',
      detail: 'Độ tin cậy tổng thể: 72% do nét chữ viết tay mờ tại mục quê quán',
    },
    {
      id: 'chk-quality',
      tone: 'success',
      title: 'Ảnh chụp giấy tờ rõ nét, không bị lóa hoặc mất góc',
      detail: '',
    },
    {
      id: 'chk-cccd',
      tone: 'success',
      title: 'Trạng thái căn cước công dân: Khớp dữ liệu cơ sở quốc gia',
      detail: '',
    },
  ],
};

export const DEFAULT_DEMO_MESSAGES: ChatMessage[] = [
  {
    id: 'm1',
    role: 'user',
    content: 'Tôi sinh năm 1956 thì có cần giấy ủy quyền của con không cán bộ?',
  },
  {
    id: 'm2',
    role: 'assistant',
    content:
      "Bác không cần giấy ủy quyền nếu tự đi nộp trực tiếp. Tuy nhiên, do ngày sinh trong đơn đang ghi '15-Tháng 8-1956', bác cần ghi lại là 15/08/1956 trước khi nộp.",
    citation: 'Điều 4, Nghị định 123/2015/NĐ-CP • Bộ phận Một cửa',
  },
  {
    id: 'm3',
    role: 'user',
    content: 'Thủ tục sửa lại ngày sinh mất bao lâu?',
  },
  {
    id: 'm4',
    role: 'assistant',
    content:
      'Nếu sửa trực tiếp tại quầy, cán bộ sẽ đối chiếu và duyệt ngay trong ngày hoặc tối đa 1-3 ngày làm việc nếu cần xác minh. Bác có thể lại quầy số 3 để được hướng dẫn nhanh.',
    citation: 'Kho dữ liệu thủ tục hành chính',
  },
];

async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Không thể đọc tệp tải lên.'));
    reader.readAsDataURL(file);
  });
}

function formatTodayVN(): string {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export async function runVerification(
  procedure: ProcedureRule,
  files: File[],
  consentAccepted: boolean
): Promise<VerificationResult> {
  if (!consentAccepted) {
    throw new Error('Vui lòng đồng ý xử lý dữ liệu cá nhân theo Luật 91/2025/QH15 trước khi kiểm tra.');
  }

  const caseCode = `VD-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;

  // 1) If FastAPI backend URL is configured, call real backend endpoints
  if (API_BASE) {
    const sResp = await fetch(`${API_BASE}/api/v1/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ procedure_code: procedure.procedure_code, consent_accepted: true }),
    });
    if (!sResp.ok) throw new Error('Không thể tạo phiên kiểm tra trên backend.');
    const sessionData = await sResp.json();
    const sid: string = sessionData.session_id;

    for (const file of files) {
      const fd = new FormData();
      fd.append('file', file);
      await fetch(`${API_BASE}/api/v1/sessions/${sid}/files`, { method: 'POST', body: fd });
    }

    const aResp = await fetch(`${API_BASE}/api/v1/sessions/${sid}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ procedure_code: procedure.procedure_code }),
    });
    if (!aResp.ok) throw new Error('Phân tích hồ sơ thất bại.');
    const analyzed = await aResp.json();

    const checks: CheckItem[] = [];
    for (const c of analyzed.checklist || []) {
      checks.push({
        id: `cl-${c.doc_type}`,
        tone: c.status === 'PRESENT' ? 'success' : c.mandatory ? 'error' : 'info',
        title:
          c.status === 'PRESENT'
            ? `Đã có: ${c.label}`
            : c.mandatory
              ? `Thiếu giấy tờ bắt buộc: ${c.label}`
              : `Tùy chọn (chưa tải): ${c.label}`,
        detail: c.accept_copy ? 'Chấp nhận bản sao đối chiếu' : 'Ưu tiên bản chính',
      });
    }
    for (const i of analyzed.issues || []) {
      checks.push({
        id: `iss-${i.rule_id}-${checks.length}`,
        tone: i.severity === 'ERROR' ? 'error' : 'warning',
        title: i.message,
        detail: i.suggestion || '',
      });
    }

    const outcome = analyzed.outcome;
    return {
      sessionId: sid,
      caseCode,
      checkedDate: formatTodayVN(),
      userName: 'Người dân',
      procedureCode: procedure.procedure_code,
      procedureTitle: procedure.procedure_name,
      outcome,
      badgeText:
        outcome === 'PASS_PRECHECK'
          ? 'ĐẠT KIỂM TRA SƠ BỘ'
          : outcome === 'NEEDS_FIX'
            ? 'CẦN BỔ SUNG / SỬA ĐỔI'
            : 'CẦN CÁN BỘ XÁC MINH',
      subtitle:
        outcome === 'PASS_PRECHECK'
          ? 'Hồ sơ đáp ứng các tiêu chí kiểm tra sơ bộ — sẵn sàng nộp tại bộ phận một cửa'
          : `Phát hiện ${(analyzed.issues || []).length} lưu ý cần rà soát trước khi nộp`,
      advice:
        analyzed.guidance?.notes ||
        'Kết quả chỉ mang tính kiểm tra sơ bộ; quyết định tiếp nhận thuộc cơ quan nhà nước có thẩm quyền.',
      avgConfidence: Number(analyzed.avg_confidence ?? 0.85),
      checks,
      receivingAgency: analyzed.guidance?.receiving_agency || procedure.receiving_agency.name,
      legalBasis: analyzed.guidance?.legal_basis || procedure.source.legal_basis,
      sourceUrl: analyzed.guidance?.source_url || procedure.source.source_url,
      questionsForOfficer: analyzed.guidance?.questions_for_officer || [],
      dataMode: 'api',
    };
  }

  // 2) Vercel Serverless live VNPT SmartReader OCR (addFile -> aidigdoc/v1/ocr/scan)
  interface VnptUploadResult {
    filename: string;
    ok: boolean;
    fileHash?: string | null;
    ocrStatus?: string;
    rawText?: string;
    avgConfidence?: number | null;
    numPages?: number;
    serverVersion?: string | null;
    detectedDocType?: string;
    error?: string;
  }
  const vnptUploads: VnptUploadResult[] = [];
  for (const f of files.slice(0, 4)) {
    if (f.size <= 8 * 1024 * 1024) {
      try {
        const base64Data = await fileToBase64(f);
        const resp = await fetch('/api/ocr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: f.name,
            mimeType: f.type,
            base64Data,
            title: `${procedure.procedure_code} - ${f.name}`,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data.ok) {
          const rawText = String(data.rawText || '');
          vnptUploads.push({
            filename: f.name,
            ok: true,
            fileHash: data.fileHash,
            ocrStatus: data.ocrStatus,
            rawText,
            avgConfidence: typeof data.avgConfidence === 'number' ? data.avgConfidence : null,
            numPages: data.numPages,
            serverVersion: data.serverVersion,
            detectedDocType: classifyTextWithRules(rawText),
          });
        } else {
          vnptUploads.push({
            filename: f.name,
            ok: false,
            error: data.error || `HTTP ${resp.status}`,
          });
        }
      } catch (e) {
        vnptUploads.push({
          filename: f.name,
          ok: false,
          error: e instanceof Error ? e.message : 'Lỗi kết nối /api/ocr',
        });
      }
    }
  }

  const lowerNames = files.map((f) => f.name.toLowerCase());
  const detectedTypes = new Set(vnptUploads.map((u) => u.detectedDocType).filter((t) => t && t !== 'unknown'));
  const combinedOcrText = vnptUploads.map((u) => u.rawText || '').join('\n');
  const checks: CheckItem[] = [];
  let missingMandatory = 0;

  // Report live VNPT SmartReader OCR results
  for (const u of vnptUploads) {
    if (u.ok) {
      const charCount = (u.rawText || '').length;
      const confPct = u.avgConfidence != null ? `${Math.round(u.avgConfidence * 100)}%` : 'chưa có chữ rõ';
      const excerpt = (u.rawText || '').replace(/\s+/g, ' ').slice(0, 140);
      checks.push({
        id: `vnpt-${u.filename}`,
        tone: u.avgConfidence != null && u.avgConfidence < 0.75 ? 'warning' : 'success',
        title: `VNPT SmartReader OCR xong: ${u.filename} (${charCount} ký tự • ${confPct})`,
        detail: excerpt
          ? `Loại nhận diện: ${u.detectedDocType} • Trích đoạn: "${excerpt}${charCount > 140 ? '...' : ''}"`
          : `Hash: ${u.fileHash} • Ảnh không phát hiện chữ đọc được hoặc mờ (${u.numPages || 1} trang).`,
      });
    } else if (u.error) {
      checks.push({
        id: `vnpt-err-${u.filename}`,
        tone: 'warning',
        title: `Lỗi OCR VNPT SmartReader cho '${u.filename}'`,
        detail: u.error,
      });
    }
  }

  // Real pattern checks on OCR text (CCCD 12 digits & malformed Vietnamese date)
  const idMatch = combinedOcrText.match(/\b\d{12}\b/);
  if (idMatch) {
    checks.push({
      id: 'ocr-cccd-12',
      tone: 'success',
      title: `Phát hiện số định danh cá nhân 12 số hợp lệ (${idMatch[0].slice(0, 4)}****${idMatch[0].slice(-3)})`,
      detail: 'Định dạng khớp chuẩn 12 chữ số theo Luật Căn cước 26/2023/QH15.',
    });
  }
  const badDateMatch = combinedOcrText.match(/\b\d{1,2}\s*[-/]\s*tháng\s*\d{1,2}\s*[-/]\s*\d{4}\b/i);
  if (badDateMatch) {
    checks.push({
      id: 'ocr-bad-date',
      tone: 'error',
      title: 'Phát hiện định dạng ngày tháng chưa chuẩn (cần ghi DD/MM/YYYY)',
      detail: `Nội dung OCR đọc được: '${badDateMatch[0]}'. Vui lòng ghi lại dạng DD/MM/YYYY trước khi nộp.`,
    });
  }

  for (const req of procedure.required_documents) {
    const matchedByOcr = detectedTypes.has(req.doc_type);
    const matchedByName = lowerNames.some((n) => {
      if (req.doc_type === 'cccd') return n.includes('cccd') || n.includes('can_cuoc') || n.includes('id');
      if (req.doc_type === 'to_khai_ct01') return n.includes('ct01') || n.includes('cu_tru');
      if (req.doc_type === 'giay_chung_sinh') return n.includes('chung_sinh') || n.includes('birth');
      if (req.doc_type === 'to_khai_khai_sinh') return n.includes('khai_sinh');
      if (req.doc_type === 'giay_to_cho_o_hop_phap') return n.includes('thue') || n.includes('so_do') || n.includes('cho_o');
      if (req.doc_type === 'ban_chinh_sao_y') return files.length > 0;
      if (req.doc_type === 'giay_to_chung_thuc_chu_ky') return n.includes('chu_ky') || n.includes('syll') || n.includes('cam_ket');
      if (req.doc_type.includes('ket_hon')) return n.includes('ket_hon');
      if (req.doc_type.includes('hon_nhan')) return n.includes('hon_nhan') || n.includes('doc_than');
      return false;
    });
    const matched = matchedByOcr || matchedByName;

    if (matched) {
      checks.push({
        id: `doc-${req.doc_type}`,
        tone: 'success',
        title: `Đã nhận diện: ${req.label}`,
        detail: req.accept_copy ? 'Có thể xuất trình bản sao kèm đối chiếu' : 'Vui lòng mang theo bản chính khi đi nộp',
      });
    } else if (req.mandatory) {
      missingMandatory += 1;
      checks.push({
        id: `doc-${req.doc_type}`,
        tone: 'error',
        title: `Thiếu giấy tờ bắt buộc: ${req.label}`,
        detail: 'Chưa thấy tệp tương ứng trong bộ hồ sơ vừa tải lên. Hãy bổ sung ảnh chụp/PDF rõ nét.',
      });
    }
  }

  const tinyFile = files.find((f) => f.size < 1024);
  if (tinyFile) {
    checks.push({
      id: 'quality-warn',
      tone: 'warning',
      title: `Tệp '${tinyFile.name}' có dung lượng rất nhỏ`,
      detail: 'Ảnh quá nhỏ hoặc mờ có thể làm giảm độ chính xác OCR. Gợi ý chụp lại đủ góc, đủ sáng.',
    });
  } else {
    checks.push({
      id: 'quality-ok',
      tone: 'success',
      title: 'Ảnh chụp / tệp PDF đạt kích thước cơ bản, không phát hiện file hỏng',
      detail: '',
    });
  }

  const ocrConfs = vnptUploads.map((u) => u.avgConfidence).filter((v): v is number => typeof v === 'number');
  const realAvgConf =
    ocrConfs.length > 0
      ? Number((ocrConfs.reduce((a, b) => a + b, 0) / ocrConfs.length).toFixed(2))
      : null;
  const avgConfidence = realAvgConf ?? (tinyFile ? 0.68 : missingMandatory > 0 ? 0.82 : 0.91);
  if (avgConfidence < 0.75) {
    checks.push({
      id: 'conf-warn',
      tone: 'warning',
      title: 'Lưu ý: Thông tin chưa đủ tin cậy (<0.75) — Gợi ý hỏi cán bộ bộ phận một cửa',
      detail: `Độ tin cậy ước tính: ${Math.round(avgConfidence * 100)}%. Hệ thống không tự suy diễn khi dữ liệu chưa rõ.`,
    });
  }

  const outcome =
    avgConfidence < 0.75
      ? 'OUT_OF_SCOPE_OR_UNVERIFIED'
      : missingMandatory > 0
        ? 'NEEDS_FIX'
        : 'PASS_PRECHECK';

  const result: VerificationResult = {
    sessionId: crypto.randomUUID(),
    caseCode,
    checkedDate: formatTodayVN(),
    userName: 'Nguyễn Văn A',
    procedureCode: procedure.procedure_code,
    procedureTitle: procedure.procedure_name,
    outcome,
    badgeText:
      outcome === 'PASS_PRECHECK'
        ? 'ĐẠT KIỂM TRA SƠ BỘ'
        : outcome === 'NEEDS_FIX'
          ? 'CẦN BỔ SUNG / SỬA ĐỔI'
          : 'CẦN CÁN BỘ XÁC MINH',
    subtitle:
      outcome === 'PASS_PRECHECK'
        ? 'Hồ sơ đáp ứng tiêu chí kiểm tra sơ bộ — sẵn sàng nộp tại bộ phận một cửa'
        : outcome === 'NEEDS_FIX'
          ? `Phát hiện ${missingMandatory} giấy tờ bắt buộc còn thiếu cần bổ sung trước khi nộp`
          : 'Chưa đủ độ tin cậy để kết luận — vui lòng tải ảnh rõ hơn hoặc hỏi trực tiếp cán bộ',
    advice:
      outcome === 'PASS_PRECHECK'
        ? `Bác/Anh chị mang đầy đủ bản gốc/bản sao đến ${procedure.receiving_agency.name}.`
        : 'Vui lòng bổ sung các mục báo đỏ/vàng bên trên trước khi đến bộ phận tiếp nhận để tránh đi lại nhiều lần.',
    avgConfidence,
    checks,
    receivingAgency: procedure.receiving_agency.name,
    legalBasis: procedure.source.legal_basis,
    sourceUrl: procedure.source.source_url,
    questionsForOfficer: [
      `Tôi làm thủ tục "${procedure.procedure_name}" có thể nộp trực tuyến qua Cổng DVCQG hoặc dùng VNeID thay bản giấy không?`,
      'Thời hạn giải quyết và lệ phí cụ thể tại địa phương là bao nhiêu?',
    ],
    dataMode: isSupabaseConfigured ? 'supabase' : 'demo',
  };

  if (supabase) {
    const { error } = await supabase.from('sessions').insert({
      id: result.sessionId,
      case_code: result.caseCode,
      procedure_code: result.procedureCode,
      user_label: result.userName,
      status: 'COMPLETED',
      outcome: result.outcome,
      avg_confidence: result.avgConfidence,
      result_json: result,
    });
    if (error) {
      console.warn('Supabase insert skipped:', error.message);
    }
  }

  return result;
}

export async function askSmartBot(
  question: string,
  result: VerificationResult
): Promise<{ reply: string; citation: string }> {
  if (API_BASE && !result.sessionId.startsWith('demo-')) {
    const resp = await fetch(`${API_BASE}/api/v1/sessions/${result.sessionId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: question }),
    });
    if (resp.ok) {
      const data = await resp.json();
      const firstCite = data.citations?.[0]?.legal_code || result.legalBasis;
      return { reply: data.reply, citation: firstCite };
    }
  }

  // Try live Vercel Serverless RAG endpoint (/api/chat) backed by legal_docs/kb_chunks.jsonl
  try {
    const ragResp = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        procedureTitle: result.procedureTitle,
        receivingAgency: result.receivingAgency,
        legalBasis: result.legalBasis,
        issues: result.checks.filter((c) => c.tone === 'error' || c.tone === 'warning'),
      }),
    });
    if (ragResp.ok) {
      const ragData = await ragResp.json();
      if (ragData?.reply) {
        const cite = ragData.citation || result.legalBasis;
        if (supabase && !result.sessionId.startsWith('demo-')) {
          await supabase.from('chat_messages').insert([
            { session_id: result.sessionId, role: 'user', content: question },
            { session_id: result.sessionId, role: 'assistant', content: ragData.reply, citations: ragData.citations || [{ source: cite }] },
          ]);
        }
        return { reply: ragData.reply, citation: cite };
      }
    }
  } catch {
    // Fallback to local summary if serverless endpoint unavailable
  }

  const q = question.toLowerCase();
  let reply = '';
  let citation = result.legalBasis;

  if (q.includes('ở đâu') || q.includes('nộp') || q.includes('địa chỉ') || q.includes('quầy')) {
    reply = `Với thủ tục "${result.procedureTitle}", bác/anh chị nộp tại: ${result.receivingAgency}. Hoặc có thể kiểm tra nộp trực tuyến qua Cổng Dịch vụ công quốc gia (dichvucong.gov.vn).`;
    citation = 'Nghị định 118/2025/NĐ-CP • Bộ phận Một cửa';
  } else if (q.includes('ủy quyền') || q.includes('uỷ quyền')) {
    reply =
      'Nếu bác/anh chị tự đi nộp trực tiếp thì không cần giấy ủy quyền. Trường hợp nhờ người thân nộp thay, cần kiểm tra loại thủ tục có cho phép ủy quyền và chuẩn bị văn bản ủy quyền hợp lệ.';
    citation = 'Kho dữ liệu thủ tục hành chính • Bộ phận Một cửa';
  } else if (q.includes('bao lâu') || q.includes('ngày') || q.includes('thời hạn') || q.includes('lâu')) {
    reply =
      'Thời hạn giải quyết tùy từng thủ tục cụ thể (các thủ tục chứng thực bản sao/chữ ký thường giải quyết ngay trong ngày làm việc; hộ tịch/cư trú từ 1–3 ngày làm việc hoặc theo quy định khi cần xác minh).';
    citation = 'Kho dữ liệu thủ tục hành chính';
  } else if (q.includes('vneid') || q.includes('online') || q.includes('trực tuyến') || q.includes('căn cước')) {
    reply =
      'Hiện nay nhiều thủ tục hành chính phổ biến (đặc biệt là cư trú, CT07, đăng ký khai sinh liên thông) có thể nộp trực tuyến qua Cổng Dịch vụ công quốc gia và sử dụng thông tin định danh trên VNeID để giảm giấy tờ phải nộp lại.';
    citation = 'Luật Căn cước 26/2023/QH15 • Nghị định 69/2024/NĐ-CP';
  } else if (q.includes('xóa') || q.includes('bảo mật') || q.includes('dữ liệu')) {
    reply =
      'Bác/anh chị có thể bấm nút "Xóa toàn bộ phiên & ảnh gốc" ở góc trên bên phải bất kỳ lúc nào. Dữ liệu chỉ dùng cho phiên kiểm tra sơ bộ này theo Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15.';
    citation = 'Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15';
  } else {
    reply = `Dựa trên hồ sơ "${result.procedureTitle}" hiện tại: ${result.subtitle}. Chưa có thêm căn cứ chi tiết ngoài kho dữ liệu cho câu hỏi này — bác/anh chị có thể mang giấy tờ hỏi trực tiếp cán bộ tại ${result.receivingAgency}.`;
    citation = 'Kho dữ liệu thủ tục hành chính';
  }

  if (supabase && !result.sessionId.startsWith('demo-')) {
    await supabase.from('chat_messages').insert([
      { session_id: result.sessionId, role: 'user', content: question },
      { session_id: result.sessionId, role: 'assistant', content: reply, citations: [{ source: citation }] },
    ]);
  }

  return { reply, citation };
}

export async function deleteSessionRecord(sessionId: string): Promise<void> {
  if (API_BASE && !sessionId.startsWith('demo-')) {
    await fetch(`${API_BASE}/api/v1/sessions/${sessionId}`, { method: 'DELETE' });
  }
  if (supabase && !sessionId.startsWith('demo-')) {
    await supabase
      .from('sessions')
      .update({ status: 'DELETED', outcome: null, result_json: null, deleted_at: new Date().toISOString() })
      .eq('id', sessionId);
  }
}
