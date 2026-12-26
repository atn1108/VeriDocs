import fs from 'node:fs';
import path from 'node:path';

let cachedChunks = null;

function loadChunks() {
  if (cachedChunks) return cachedChunks;
  const candidates = [
    path.join(process.cwd(), 'legal_docs', 'kb_chunks.jsonl'),
    path.join(process.cwd(), '..', 'legal_docs', 'kb_chunks.jsonl'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf8');
      cachedChunks = raw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      return cachedChunks;
    }
  }
  cachedChunks = [];
  return cachedChunks;
}

const STOPWORDS = new Set([
  'là', 'của', 'và', 'có', 'cho', 'tôi', 'tao', 'mình', 'em', 'anh', 'chị', 'bác', 'bạn', 'mày',
  'ai', 'gì', 'sao', 'nào', 'đâu', 'khi', 'thế', 'như', 'vậy', 'được', 'không', 'k', 'ko', 'chưa',
  'rồi', 'này', 'đó', 'kia', 'một', 'các', 'những', 'với', 'tại', 'từ', 'đến', 'về', 'trên', 'dưới',
  'trong', 'ngoài', 'để', 'nếu', 'thì', 'mà', 'hay', 'hoặc', 'nhưng', 'vì', 'do', 'nên', 'cũng',
  'đang', 'đã', 'sẽ', 'làm', 'xem', 'lấy', 'xin', 'ơi', 'ạ', 'nhé', 'nha', 'hỏi', 'nói', 'biết',
  'the', 'is', 'are', 'of', 'to', 'in', 'for', 'and', 'or', 'me', 'my', 'you', 'what', 'who',
]);

function normalize(str) {
  return String(str || '').toLowerCase().trim();
}

function tokenizeMeaningful(question) {
  return normalize(question)
    .split(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+/i)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { question, procedureTitle, receivingAgency, legalBasis, issues } = req.body || {};
  if (!question || typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ error: 'Thiếu câu hỏi.' });
  }

  const qNorm = normalize(question);

  // 1) Guard: secret / token / key requests
  if (/(access[_\s-]*token|api[_\s-]*key|token[_\s-]*(id|key)|secret|bearer|mật khẩu|mat khau|env\b)/.test(qNorm)) {
    return res.status(200).json({
      grounded: false,
      reply:
        'Tôi không cung cấp access token, API key hay thông tin xác thực nội bộ của hệ thống. Tôi chỉ hỗ trợ giải đáp thủ tục hành chính và kết quả kiểm tra sơ bộ hồ sơ.',
      citation: '',
      citations: [],
    });
  }

  // 2) Guard: identity / greeting questions
  if (/^(mày là ai|bạn là ai|bạn tên gì|ai đây|hello|hi|xin chào|chào|chào bạn)/.test(qNorm)) {
    return res.status(200).json({
      grounded: true,
      reply:
        'Tôi là trợ lý hỏi đáp của VeriDocs — hỗ trợ tra cứu thành phần hồ sơ, nơi tiếp nhận và các quy định thủ tục hành chính cơ bản dựa trên kho dữ liệu pháp lý.',
      citation: '',
      citations: [],
    });
  }

  const tokens = tokenizeMeaningful(question);
  const uniqueTokens = [...new Set(tokens)];

  // 3) If asking directly about current dossier result / where to submit
  const asksCurrentDossier = /(nộp ở đâu|ở đâu|địa chỉ|quầy|hồ sơ này|giấy tờ gì|cần gì|thiếu gì|bao lâu|lệ phí|sửa sao|chứng thực|khai sinh|kết hôn|thường trú|tạm trú|ct01|ct07|căn cước|cccd|độc thân)/.test(qNorm);

  const chunks = loadChunks();
  const scored = uniqueTokens.length
    ? chunks
        .map((ch) => {
          const wordSet = new Set(
            (ch.text || '')
              .toLowerCase()
              .split(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+/i)
              .filter(Boolean)
          );
          let matchedCount = 0;
          for (const tok of uniqueTokens) {
            if (wordSet.has(tok)) matchedCount += 1;
          }
          return { score: matchedCount, ratio: matchedCount / uniqueTokens.length, ch };
        })
        .filter((x) => (uniqueTokens.length >= 2 ? x.score >= 2 && x.ratio >= 0.5 : x.score >= 1) && (asksCurrentDossier || x.score >= 3))
        .sort((a, b) => b.score - a.score || b.ratio - a.ratio)
        .slice(0, 3)
    : [];

  const lines = [];
  let citations = [];

  if (asksCurrentDossier && procedureTitle && Array.isArray(issues) && issues.length > 0 && /(hồ sơ này|thiếu gì|sửa sao|lỗi)/.test(qNorm)) {
    lines.push(`Với hồ sơ "${procedureTitle}" hiện tại, các mục cần lưu ý là:`);
    for (const iss of issues.slice(0, 4)) {
      lines.push(`- ${iss.title || iss.message}`);
    }
    if (receivingAgency) {
      lines.push(`Nơi tiếp nhận tham khảo: ${receivingAgency}.`);
    }
  } else if (asksCurrentDossier && procedureTitle && /(nộp ở đâu|ở đâu|địa chỉ|quầy)/.test(qNorm)) {
    lines.push(
      `Với thủ tục "${procedureTitle}", nơi tiếp nhận tham khảo: ${receivingAgency || 'UBND / Trung tâm Phục vụ hành chính công có thẩm quyền'}.`
    );
  }

  if (scored.length > 0) {
    const top = scored[0].ch;
    const excerpt = (top.text || '').replace(/\s+/g, ' ').slice(0, 320);
    lines.push(`Trích đoạn liên quan (${top.legal_code || 'Văn bản pháp luật'}): "${excerpt}..."`);
    citations = scored.map((s) => ({
      chunk_id: s.ch.chunk_id,
      legal_code: s.ch.legal_code,
      topic: s.ch.topic,
      source_url: s.ch.source_url,
    }));
  }

  if (lines.length === 0) {
    return res.status(200).json({
      grounded: false,
      reply:
        'Chưa có thông tin phù hợp trong kho dữ liệu thủ tục hành chính để trả lời câu hỏi này. Bạn có thể hỏi cụ thể về giấy tờ cần chuẩn bị, nơi nộp hồ sơ, Luật Căn cước hoặc Luật Giao dịch điện tử.',
      citation: '',
      citations: [],
    });
  }

  const citeLabel =
    citations.length > 0
      ? [...new Set(citations.map((c) => c.legal_code).filter(Boolean))].join(', ')
      : legalBasis || '';

  return res.status(200).json({
    grounded: true,
    reply: lines.join('\n'),
    citation: citeLabel,
    citations,
    chunksSearched: chunks.length,
  });
}
