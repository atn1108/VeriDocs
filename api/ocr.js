export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const accessToken = process.env.VNPT_SMARTREADER_ACCESS_TOKEN;
  const tokenId = process.env.VNPT_SMARTREADER_TOKEN_ID;
  const tokenKey = process.env.VNPT_SMARTREADER_TOKEN_KEY;
  const ocrUrl = process.env.VNPT_SMARTREADER_OCR_URL || '';

  if (!accessToken || !tokenId || !tokenKey) {
    return res.status(503).json({
      error: 'Thiếu cấu hình biến môi trường VNPT SmartReader trên Vercel.',
      configured: false,
    });
  }

  try {
    const { filename, mimeType, base64Data, title } = req.body || {};
    if (!filename || !base64Data) {
      return res.status(400).json({ error: 'Thiếu filename hoặc base64Data.' });
    }

    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length > 9 * 1024 * 1024) {
      return res.status(413).json({ error: 'Kích thước tệp vượt quá 9 MB cho serverless upload.' });
    }

    // Step 1: Real upload to VNPT IDG file-service (verified HTTP 200 OK)
    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
    form.append('file', blob, filename);
    form.append('title', title || filename);
    form.append('description', 'VeriDocs administrative document precheck');

    const uploadResp = await fetch('https://api.idg.vnpt.vn/file-service/v1/addFile', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'token-id': tokenId,
        'token-key': tokenKey,
      },
      body: form,
    });

    const uploadJson = await uploadResp.json().catch(() => ({}));
    if (!uploadResp.ok || uploadJson.message !== 'IDG-00000000') {
      return res.status(uploadResp.status || 502).json({
        step: 'upload',
        ok: false,
        error: uploadJson.error || uploadJson.message || 'Upload lên VNPT IDG thất bại.',
        status: uploadResp.status,
      });
    }

    const fileHash = uploadJson?.object?.hash || null;

    // Step 2: Call SmartReader OCR endpoint when configured via VNPT_SMARTREADER_OCR_URL
    let ocrResult = null;
    let ocrStatus = 'awaiting_ocr_endpoint';
    if (ocrUrl && fileHash) {
      const ocrResp = await fetch(ocrUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'token-id': tokenId,
          'token-key': tokenKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          img_front: fileHash,
          file_hash: fileHash,
          hash: fileHash,
          token: 'veridocs',
        }),
      });
      const ocrJson = await ocrResp.json().catch(() => ({}));
      ocrResult = ocrJson;
      ocrStatus = ocrResp.ok ? 'ocr_done' : `ocr_http_${ocrResp.status}`;
    }

    return res.status(200).json({
      ok: true,
      provider: 'vnpt-idg',
      uploadStatus: 'uploaded',
      fileHash,
      uploadedMeta: {
        fileName: uploadJson?.object?.fileName || filename,
        uploadedDate: uploadJson?.object?.uploadedDate || null,
        storageType: uploadJson?.object?.storageType || null,
      },
      ocrStatus,
      ocrResult,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Lỗi xử lý VNPT SmartReader.',
    });
  }
}
