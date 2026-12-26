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

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { question, procedureTitle, receivingAgency, legalBasis, issues } = req.body || {};
  if (!question || typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ error: 'Thiếu câu hỏi.' });
  }

  const chunks = loadChunks();
  const tokens = question
    .toLowerCase()
    .split(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+/i)
    .filter((t) => t.length >= 2);

  const scored = chunks
    .map((ch) => {
      const textL = (ch.text || '').toLowerCase();
      const score = tokens.reduce((acc, tok) => acc + (textL.includes(tok) ? 1 : 0), 0);
      return { score, ch };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const lines = [];
  if (procedureTitle) {
    lines.push(
      `Với thủ tục "${procedureTitle}", nơi tiếp nhận tham khảo: ${receivingAgency || 'UBND / Trung tâm Phục vụ hành chính công có thẩm quyền'}.`
    );
  }
  if (Array.isArray(issues) && issues.length > 0) {
    lines.push('Các lưu ý từ kết quả kiểm tra hồ sơ hiện tại:');
    for (const iss of issues.slice(0, 3)) {
      lines.push(`- ${iss.title || iss.message}`);
    }
  }

  let citations = [];
  let grounded = lines.length > 0;
  if (scored.length > 0) {
    grounded = true;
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

  if (!grounded) {
    return res.status(200).json({
      grounded: false,
      reply:
        'Chưa tìm thấy căn cứ cụ thể trong kho dữ liệu pháp lý hiện có để trả lời câu hỏi này. Bác/anh chị vui lòng liên hệ trực tiếp bộ phận Một cửa / UBND địa phương để được cán bộ hướng dẫn chính xác.',
      citations: [],
    });
  }

  const citeLabel =
    citations.length > 0
      ? [...new Set(citations.map((c) => c.legal_code).filter(Boolean))].join(', ')
      : legalBasis || 'Kho dữ liệu thủ tục hành chính';

  lines.push('Lưu ý: Thông tin chỉ mang tính hướng dẫn sơ bộ, cơ quan nhà nước quyết định cuối cùng.');

  return res.status(200).json({
    grounded: true,
    reply: lines.join('\n'),
    citation: citeLabel,
    citations,
    chunksSearched: chunks.length,
  });
}
