export interface ImageQualityIssue {
  code: 'EMPTY_OR_TINY' | 'INVALID_PDF' | 'LOW_RESOLUTION' | 'BLURRY' | 'TOO_DARK' | 'GLARE_OR_OVEREXPOSED';
  message: string;
  suggestion: string;
}

export interface FileQualityReport {
  filename: string;
  ok: boolean;
  isImage: boolean;
  width?: number;
  height?: number;
  blurScore?: number;
  brightness?: number;
  overexposedRatio?: number;
  issues: ImageQualityIssue[];
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể giải mã tệp ảnh.'));
    };
    img.src = url;
  });
}

function computeLaplacianVariance(gray: Float32Array, width: number, height: number): number {
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const lap =
        gray[i - width] +
        gray[i + width] +
        gray[i - 1] +
        gray[i + 1] -
        4 * gray[i];
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return sumSq / count - mean * mean;
}

export async function inspectFileQuality(file: File): Promise<FileQualityReport> {
  const issues: ImageQualityIssue[] = [];
  const ext = (file.name.split('.').pop() || '').toLowerCase();

  if (file.size < 1024) {
    issues.push({
      code: 'EMPTY_OR_TINY',
      message: `Tệp '${file.name}' quá nhỏ (${file.size} bytes) hoặc rỗng.`,
      suggestion: 'Vui lòng tải lại bản chụp rõ nét hoặc tệp PDF đầy đủ.',
    });
    return { filename: file.name, ok: false, isImage: IMAGE_EXTENSIONS.has(ext), issues };
  }

  // Validate PDF magic bytes
  if (ext === 'pdf' || file.type === 'application/pdf') {
    const headerBuf = await file.slice(0, 5).arrayBuffer();
    const header = new TextDecoder().decode(headerBuf);
    if (!header.startsWith('%PDF')) {
      issues.push({
        code: 'INVALID_PDF',
        message: `Tệp '${file.name}' không phải định dạng PDF hợp lệ.`,
        suggestion: 'Kiểm tra lại tệp hoặc xuất lại dưới dạng PDF/ảnh JPG, PNG rõ nét.',
      });
    }
    return { filename: file.name, ok: issues.length === 0, isImage: false, issues };
  }

  if (!IMAGE_EXTENSIONS.has(ext) && !file.type.startsWith('image/')) {
    return { filename: file.name, ok: true, isImage: false, issues };
  }

  // Image quality analysis via offscreen canvas (blur, brightness, glare, resolution)
  let img: HTMLImageElement;
  try {
    img = await loadImageFromFile(file);
  } catch {
    issues.push({
      code: 'EMPTY_OR_TINY',
      message: `Không đọc được ảnh '${file.name}' (tệp có thể bị lỗi).`,
      suggestion: 'Vui lòng chụp hoặc lưu lại ảnh định dạng JPG/PNG rồi tải lên.',
    });
    return { filename: file.name, ok: false, isImage: true, issues };
  }

  const origW = img.naturalWidth;
  const origH = img.naturalHeight;
  if (Math.min(origW, origH) < 350 || Math.max(origW, origH) < 500) {
    issues.push({
      code: 'LOW_RESOLUTION',
      message: `Độ phân giải ảnh '${file.name}' quá thấp (${origW}×${origH}px).`,
      suggestion: 'Chụp lại gần hơn, giữ đủ 4 góc giấy tờ và không dùng ảnh thumbnail đã nén mạnh.',
    });
  }

  const maxSide = 640;
  const scale = Math.min(1, maxSide / Math.max(origW, origH));
  const w = Math.max(16, Math.round(origW * scale));
  const h = Math.max(16, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { filename: file.name, ok: issues.length === 0, isImage: true, width: origW, height: origH, issues };
  }
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const gray = new Float32Array(w * h);
  let brightSum = 0;
  let overexposedCount = 0;
  for (let i = 0; i < w * h; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = lum;
    brightSum += lum;
    if (lum > 248) overexposedCount += 1;
  }

  const brightness = brightSum / (w * h);
  const overexposedRatio = overexposedCount / (w * h);
  const blurScore = computeLaplacianVariance(gray, w, h);

  if (blurScore < 40) {
    issues.push({
      code: 'BLURRY',
      message: `Ảnh '${file.name}' bị mờ hoặc rung tay (điểm nét: ${Math.round(blurScore)}).`,
      suggestion: 'Đặt giấy tờ trên mặt phẳng, giữ chắc máy, chạm lấy nét vào vùng chữ rồi chụp lại.',
    });
  }
  if (brightness < 48) {
    issues.push({
      code: 'TOO_DARK',
      message: `Ảnh '${file.name}' quá tối (độ sáng trung bình: ${Math.round(brightness)}/255).`,
      suggestion: 'Chụp ở nơi đủ ánh sáng tự nhiên hoặc bật đèn đều, tránh bóng che mất chữ.',
    });
  }
  if (overexposedRatio > 0.42 && brightness > 215) {
    issues.push({
      code: 'GLARE_OR_OVEREXPOSED',
      message: `Ảnh '${file.name}' có dấu hiệu lóa/cháy sáng (${Math.round(overexposedRatio * 100)}% vùng trắng gắt).`,
      suggestion: 'Tắt đèn flash, nghiêng nhẹ góc máy để tránh phản chiếu bóng đèn lên mặt giấy.',
    });
  }

  return {
    filename: file.name,
    ok: issues.length === 0,
    isImage: true,
    width: origW,
    height: origH,
    blurScore: Math.round(blurScore),
    brightness: Math.round(brightness),
    overexposedRatio: Number(overexposedRatio.toFixed(2)),
    issues,
  };
}
