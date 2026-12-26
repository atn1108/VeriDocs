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
]);

function retrieveChunks(question, topK = 4) {
  const tokens = [
    ...new Set(
      String(question || '')
        .toLowerCase()
        .split(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+/i)
        .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
    ),
  ];
  if (tokens.length === 0) return [];

  return loadChunks()
    .map((ch) => {
      const wordSet = new Set(
        (ch.text || '')
          .toLowerCase()
          .split(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]+/i)
          .filter(Boolean)
      );
      let score = 0;
      for (const t of tokens) {
        if (wordSet.has(t)) score += 1;
      }
      return { score, ratio: score / tokens.length, ch };
    })
    .filter((x) => (tokens.length >= 2 ? x.score >= 2 && x.ratio >= 0.34 : x.score >= 1))
    .sort((a, b) => b.score - a.score || b.ratio - a.ratio)
    .slice(0, topK)
    .map((x) => x.ch);
}

function buildSystemPrompt({ procedureTitle, receivingAgency, legalBasis, issues, chunks }) {
  const lines = [
    'Bạn là trợ lý AI của VeriDocs — hệ thống hỗ trợ người dân tự kiểm tra sơ bộ hồ sơ hành chính Việt Nam.',
    'Nguyên tắc:',
    '- Trả lời tự nhiên, ngắn gọn, dễ hiểu bằng tiếng Việt (giọng lịch sự, rõ ràng).',
    '- Tuyệt đối không tiết lộ API key, access token, biến môi trường hay cấu hình nội bộ.',
    '- Không thay thế cán bộ tiếp nhận, không khẳng định chắc chắn hồ sơ sẽ được duyệt.',
    '- Nếu không có căn cứ pháp lý chắc chắn trong ngữ cảnh, hãy nói rõ là cần hỏi cán bộ tại bộ phận Một cửa để xác minh.',
    '- Nếu người dùng hỏi chuyện bình thường/chào hỏi, cứ trò chuyện tự nhiên, không ép chèn trích dẫn luật không liên quan.',
  ];

  if (procedureTitle) {
    lines.push(`\nThủ tục người dùng đang xem: ${procedureTitle}`);
    if (receivingAgency) lines.push(`Nơi tiếp nhận tham khảo: ${receivingAgency}`);
    if (legalBasis) lines.push(`Căn cứ pháp lý tham khảo: ${legalBasis}`);
  }

  if (Array.isArray(issues) && issues.length > 0) {
    lines.push('\nKết quả kiểm tra sơ bộ hiện tại của hồ sơ:');
    for (const iss of issues.slice(0, 6)) {
      lines.push(`- [${iss.tone || 'info'}] ${iss.title || iss.message}${iss.detail ? `: ${iss.detail}` : ''}`);
    }
  }

  if (chunks.length > 0) {
    lines.push('\nTrích đoạn pháp lý truy xuất từ kho dữ liệu VeriDocs (chỉ dùng khi liên quan):');
    for (const ch of chunks) {
      lines.push(`- (${ch.legal_code || 'Văn bản'}): ${(ch.text || '').replace(/\s+/g, ' ').slice(0, 500)}`);
    }
  }

  return lines.join('\n');
}

async function callOpenAICompatible({ url, apiKey, model, messages }) {
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.4,
      max_tokens: 700,
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || `LLM HTTP ${resp.status}`);
  }
  const reply = data?.choices?.[0]?.message?.content;
  if (!reply) throw new Error('LLM không trả về nội dung.');
  return reply.trim();
}

async function callGeminiWeb({ cookie, systemPrompt, history, question }) {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const pageResp = await fetch('https://gemini.google.com/app', {
    headers: {
      Cookie: cookie,
      'User-Agent': ua,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8',
    },
    signal: AbortSignal.timeout(10000),
  });
  const html = await pageResp.text();
  const at = html.match(/"SNlM0e":"([^"]+)"/)?.[1];
  const bl = html.match(/"cfb2h":"([^"]+)"/)?.[1];
  if (!at || !bl || !bl.includes('gemini-web')) {
    throw new Error('GEMINI_COOKIES đã hết hạn hoặc bị Google yêu cầu đăng nhập lại.');
  }

  const convoText = history
    .slice(-6)
    .map((m) => `${m.role === 'assistant' ? 'Trợ lý' : 'Người dùng'}: ${m.content}`)
    .join('\n');
  const fullPrompt = [
    systemPrompt,
    convoText ? `\nLịch sử hội thoại gần đây:\n${convoText}` : '',
    `\nCâu hỏi mới của người dùng: ${question}\nHãy trả lời trực tiếp, tự nhiên, ngắn gọn.`,
  ].join('\n');

  const fReq = [null, JSON.stringify([[fullPrompt], null, ['', '', '']])];
  const body = new URLSearchParams({ 'f.req': JSON.stringify(fReq), at });
  const genResp = await fetch(
    `https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?bl=${encodeURIComponent(bl)}&rt=c`,
    {
      method: 'POST',
      headers: {
        Cookie: cookie,
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Origin: 'https://gemini.google.com',
        Referer: 'https://gemini.google.com/app',
        'User-Agent': ua,
      },
      body: body.toString(),
      signal: AbortSignal.timeout(22000),
    }
  );
  if (!genResp.ok) {
    throw new Error(`Gemini Web HTTP ${genResp.status}`);
  }
  const raw = await genResp.text();
  let best = '';
  for (const line of raw.split('\n')) {
    if (!line.startsWith('[["wrb.fr"')) continue;
    try {
      const outer = JSON.parse(line);
      const innerStr = outer[0]?.[2];
      if (!innerStr) continue;
      const inner = JSON.parse(innerStr);
      const cand = inner?.[4]?.[0]?.[1]?.[0];
      if (cand && cand.length >= best.length) best = cand;
    } catch {
      // ignore partial chunk
    }
  }
  if (!best) throw new Error('Gemini Web không trả về nội dung.');
  return best.trim();
}

async function callGeminiDirect({ apiKey, model, systemPrompt, history, question }) {
  const contents = [];
  for (const m of history.slice(-10)) {
    if (!m?.content) continue;
    contents.push({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content) }],
    });
  }
  contents.push({ role: 'user', parts: [{ text: question }] });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data?.error?.message || `Gemini HTTP ${resp.status}`);
  }
  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!reply) throw new Error('Gemini không trả về nội dung.');
  return reply.trim();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { question, history = [], procedureTitle, receivingAgency, legalBasis, issues } = req.body || {};
  if (!question || typeof question !== 'string' || !question.trim()) {
    return res.status(400).json({ error: 'Thiếu câu hỏi.' });
  }

  const chunks = retrieveChunks(question, 4);
  const citations = chunks.map((c) => ({
    chunk_id: c.chunk_id,
    legal_code: c.legal_code,
    topic: c.topic,
    source_url: c.source_url,
  }));
  const citeLabel = [...new Set(chunks.map((c) => c.legal_code).filter(Boolean))].join(', ');
  const systemPrompt = buildSystemPrompt({ procedureTitle, receivingAgency, legalBasis, issues, chunks });

  const safeHistory = Array.isArray(history)
    ? history
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-10)
    : [];

  const chatMessages = [
    { role: 'system', content: systemPrompt },
    ...safeHistory.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: question.trim() },
  ];

  try {
    // 1. VNPT SmartBot (when provided by BTC/VNPT)
    if (process.env.VNPT_SMARTBOT_ENDPOINT && process.env.VNPT_SMARTBOT_TOKEN) {
      const resp = await fetch(process.env.VNPT_SMARTBOT_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.VNPT_SMARTBOT_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: question.trim(), context: systemPrompt, history: safeHistory }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && (data.answer || data.reply)) {
        return res.status(200).json({
          grounded: chunks.length > 0,
          provider: 'vnpt-smartbot',
          reply: String(data.answer || data.reply).trim(),
          citation: citeLabel,
          citations,
        });
      }
    }

    // 1.5. Custom OpenAI-compatible proxy (e.g. ntthanh2603/gemini-web-to-api hosted on Render/Railway/VPS)
    if (process.env.CUSTOM_LLM_URL) {
      const base = process.env.CUSTOM_LLM_URL.replace(/\/$/, '');
      const url = base.endsWith('/chat/completions') ? base : `${base}/v1/chat/completions`;
      const reply = await callOpenAICompatible({
        url,
        apiKey: process.env.CUSTOM_LLM_API_KEY || 'gemini-web-to-api',
        model: process.env.CUSTOM_LLM_MODEL || 'gemini-2.5-flash',
        messages: chatMessages,
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'custom-llm', reply, citation: citeLabel, citations });
    }

    // 2. Vercel AI Gateway
    if (process.env.AI_GATEWAY_API_KEY) {
      const reply = await callOpenAICompatible({
        url: 'https://ai-gateway.vercel.sh/v1/chat/completions',
        apiKey: process.env.AI_GATEWAY_API_KEY,
        model: process.env.LLM_MODEL || 'google/gemini-2.5-flash',
        messages: chatMessages,
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'vercel-ai-gateway', reply, citation: citeLabel, citations });
    }

    // 3. Google Gemini direct API
    if (process.env.GEMINI_API_KEY) {
      const reply = await callGeminiDirect({
        apiKey: process.env.GEMINI_API_KEY,
        model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
        systemPrompt,
        history: safeHistory,
        question: question.trim(),
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'gemini', reply, citation: citeLabel, citations });
    }

    // 3.5. Gemini Web cookie direct mode (no Go/Docker required)
    if (process.env.GEMINI_COOKIES) {
      const reply = await callGeminiWeb({
        cookie: process.env.GEMINI_COOKIES,
        systemPrompt,
        history: safeHistory,
        question: question.trim(),
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'gemini-web', reply, citation: citeLabel, citations });
    }

    // 4. Groq (fast free tier)
    if (process.env.GROQ_API_KEY) {
      const reply = await callOpenAICompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: process.env.GROQ_API_KEY,
        model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        messages: chatMessages,
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'groq', reply, citation: citeLabel, citations });
    }

    // 5. OpenRouter / OpenAI
    if (process.env.OPENROUTER_API_KEY) {
      const reply = await callOpenAICompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model: process.env.OPENROUTER_MODEL || 'google/gemini-2.5-flash',
        messages: chatMessages,
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'openrouter', reply, citation: citeLabel, citations });
    }

    if (process.env.OPENAI_API_KEY) {
      const reply = await callOpenAICompatible({
        url: 'https://api.openai.com/v1/chat/completions',
        apiKey: process.env.OPENAI_API_KEY,
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        messages: chatMessages,
      });
      return res.status(200).json({ grounded: chunks.length > 0, provider: 'openai', reply, citation: citeLabel, citations });
    }

    // No fake hardcoded chatbot reply — report clearly that an LLM key must be configured
    return res.status(503).json({
      error: 'Chưa cấu hình API key cho LLM chatbot (cần một trong: AI_GATEWAY_API_KEY, GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY hoặc VNPT_SMARTBOT_TOKEN).',
      needsKey: true,
    });
  } catch (err) {
    return res.status(502).json({
      error: err instanceof Error ? err.message : 'Lỗi gọi dịch vụ LLM.',
    });
  }
}
