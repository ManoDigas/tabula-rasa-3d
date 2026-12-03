export function shouldSendVision(text = '') {
  const normalized = String(text || '').toLowerCase();
  // Pure counting questions must trust exact 3D scene telemetry (small VLMs often miscount monochrome blocks)
  if (/\b(quantos|quantas)\b/.test(normalized)) return false;
  return /\b(o que|oq|qual|onde|quem|como está|como esta|vê|ve|enxerga|enxergar|olha|olhando|tocou|pegou|fazendo|acontecendo|desenhei|desenho|bola|caixa|bloco|esfera|torre|ambiente|cenário|cenario)\b/.test(normalized);
}

let offscreenVisionCanvas = null;

export function captureVisionImage(canvas, optionsOrQuality = 0.62) {
  if (!canvas) return null;
  const opts = typeof optionsOrQuality === 'number'
    ? { quality: optionsOrQuality }
    : (optionsOrQuality || {});
  const quality = typeof opts.quality === 'number' ? opts.quality : 0.62;
  const maxWidth = typeof opts.maxWidth === 'number' && opts.maxWidth > 0 ? opts.maxWidth : 512;
  const renderNow = typeof opts.renderNow === 'function' ? opts.renderNow : null;

  try {
    // WebGL canvases with preserveDrawingBuffer: false clear their backbuffer between rAF ticks.
    // Re-rendering immediately before readback guarantees a non-black frame.
    if (renderNow) renderNow();

    const srcW = Number(canvas.width) || 0;
    const srcH = Number(canvas.height) || 0;
    if (
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function' &&
      srcW > 0 &&
      srcH > 0
    ) {
      const scale = srcW > maxWidth ? maxWidth / srcW : 1;
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));
      if (!offscreenVisionCanvas) {
        offscreenVisionCanvas = document.createElement('canvas');
      }
      if (offscreenVisionCanvas.width !== targetW) offscreenVisionCanvas.width = targetW;
      if (offscreenVisionCanvas.height !== targetH) offscreenVisionCanvas.height = targetH;
      const ctx = offscreenVisionCanvas.getContext('2d');
      if (ctx && typeof ctx.drawImage === 'function') {
        ctx.drawImage(canvas, 0, 0, targetW, targetH);
        return offscreenVisionCanvas.toDataURL('image/jpeg', quality);
      }
    }

    if (typeof canvas.toDataURL !== 'function') return null;
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return null;
  }
}