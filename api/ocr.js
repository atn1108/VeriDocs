function extractTextAndConfidence(obj) {
  const texts = [];
  const scores = [];

  const visit = (node) => {
    if (!node) return;
    if (typeof node === 'string') {
      const s = node.trim();
      if (s) texts.push(s);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node === 'object') {
      if (typeof node.text === 'string' && node.text.trim()) {
        texts.push(node.text.trim());
        if (typeof node.confidence_score === 'number') {
          scores.push(node.confidence_score);
        }
        return;
      }
      if (Array.isArray(node.cells) && node.cells.length > 0) {
        visit(node.cells);
      }
    }
  };

  // Prefer paragraphs -> lines -> phrases to avoid duplicates
  if (obj?.paragraphs && obj.paragraphs.length > 0) {
    visit(obj.paragraphs);
  } else if (obj?.lines && obj.lines.length > 0) {
    visit(obj.lines);
  } else if (obj?.phrases && obj.phrases.length > 0) {
    visit(obj.phrases);
  }

  const avgConfidence =
    scores.length > 0
      ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2))
      : null;

  return {
    rawText: texts.join('\n'),
    avgConfidence,
    tokenCount: scores.length,
    numPages: obj?.num_of_pages ?? 1,
    warnings: obj?.warning_messages || obj?.warnings || [],
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const accessToken = process.env.VNPT_SMARTREADER_ACCESS_TOKEN;
  const tokenId = process.env.VNPT_SMARTREADER_TOKEN_ID;
  const tokenKey = process.env.VNPT_SMARTREADER_TOKEN_KEY;
  const ocrUrl =
    process.env.VNPT_SMARTREADER_OCR_URL ||
    'https://api.idg.vnpt.vn/rpa-service/aidigdoc/v1/ocr/scan';

  if (!accessToken || !tokenId || !tokenKey) {
    return res.status(503).json({
      ok: false,
      error: 'Thiếu biến môi trường VNPT SmartReader trên Vercel.',
    });
  }

  try {
    const { filename, mimeType, base64Data, title } = req.body || {};
    if (!filename || !base64Data) {
      return res.status(400).json({ ok: false, error: 'Thiếu filename hoặc base64Data.' });
    }

    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length > 9 * 1024 * 1024) {
      return res.status(413).json({ ok: false, error: 'Kích thước tệp vượt quá 9 MB.' });
    }

    const ext = (filename.split('.').pop() || 'png').toLowerCase();
    const fileType = ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'webp'].includes(ext)
      ? ext === 'jpeg'
        ? 'jpg'
        : ext
      : 'png';

    // Step 1: Upload file to VNPT IDG file-service (description is required)
    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
    form.append('file', blob, filename);
    form.append('title', title || filename);
    form.append('description', 'VeriDocs administrative document precheck');

    const uploadResp = await fetch('https://api.idg.vnpt.vn/file-service/v1/addFile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Token-id': tokenId,
        'Token-key': tokenKey,
      },
      body: form,
    });

    const uploadJson = await uploadResp.json().catch(() => ({}));
    if (!uploadResp.ok || uploadJson.message !== 'IDG-00000000') {
      return res.status(uploadResp.status || 502).json({
        ok: false,
        step: 'upload',
        error: uploadJson.error || uploadJson.message || 'Upload lên VNPT IDG thất bại.',
      });
    }

    const fileHash = uploadJson?.object?.hash;
    if (!fileHash) {
      return res.status(502).json({ ok: false, step: 'upload', error: 'Không nhận được file_hash từ VNPT.' });
    }

    // Step 2: Call SmartReader OCR Sync (/rpa-service/aidigdoc/v1/ocr/scan)
    const ocrResp = await fetch(ocrUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Token-id': tokenId,
        'Token-key': tokenKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        token: `veridocs-${Date.now()}`,
        client_session: '00-14-22-01-23-45-1548211589291',
        file_type: fileType,
        file_hash: fileHash,
        details: true,
      }),
    });

    const ocrJson = await ocrResp.json().catch(() => ({}));
    if (!ocrResp.ok || ocrJson.message !== 'IDG-00000000') {
      return res.status(ocrResp.status || 502).json({
        ok: false,
        step: 'ocr',
        fileHash,
        error: ocrJson.error || ocrJson.message || `OCR HTTP ${ocrResp.status}`,
      });
    }

    const parsed = extractTextAndConfidence(ocrJson.object || {});

    return res.status(200).json({
      ok: true,
      provider: 'vnpt-smartreader',
      serverVersion: ocrJson.server_version || null,
      fileHash,
      ocrStatus: 'ocr_done',
      rawText: parsed.rawText,
      avgConfidence: parsed.avgConfidence,
      tokenCount: parsed.tokenCount,
      numPages: parsed.numPages,
      warnings: parsed.warnings,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi gọi VNPT SmartReader.',
    });
  }
}
