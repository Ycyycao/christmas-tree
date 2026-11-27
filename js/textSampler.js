/**
 * Offscreen Canvas Text & Digit Point-Cloud Sampler
 * Supports crisp single-line & automatic 2-line wrapping for Chinese / English phrases.
 */

const offscreen = document.createElement('canvas');
const ctx = offscreen.getContext('2d', { willReadFrequently: true });

function splitIntoLines(text) {
  // Respect explicit line breaks or spaces for 2-line balanced layout
  const explicit = text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (explicit.length >= 2) return explicit.slice(0, 2);

  // Split on spaces if phrase is long (e.g. "圣诞快乐 万事胜意")
  const spaceParts = text.split(/\s+/).filter(Boolean);
  if (spaceParts.length === 2 && text.length >= 6) {
    return spaceParts;
  }
  if (spaceParts.length > 2 && text.length >= 10) {
    const mid = Math.ceil(spaceParts.length / 2);
    return [spaceParts.slice(0, mid).join(' '), spaceParts.slice(mid).join(' ')];
  }

  // Split long unbroken Chinese/CJK string into 2 balanced lines
  const hasCJK = /[\u4e00-\u9fff]/.test(text);
  if (hasCJK && text.length >= 8) {
    const mid = Math.ceil(text.length / 2);
    return [text.slice(0, mid), text.slice(mid)];
  }

  return [text];
}

/**
 * Sample 3D coordinates for a phrase (centered in viewport).
 * @param {string} rawText
 * @param {number} count Number of target particles to fill
 * @param {object} options
 * @returns {Float32Array} length = count * 3
 */
export function sampleTextPoints(rawText, count, options = {}) {
  const text = (rawText || 'Merry Christmas').trim();
  const lines = splitIntoLines(text);
  const isMultiLine = lines.length > 1;

  const {
    maxWorldWidth = isMultiLine ? 12.6 : 13.8,
    maxWorldHeight = isMultiLine ? 5.2 : 3.2,
    centerY = 0.75,
    depthJitter = 0.11,
    fontFamily = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif'
  } = options;

  const canvasW = 1400;
  const canvasH = isMultiLine ? 560 : 360;
  offscreen.width = canvasW;
  offscreen.height = canvasH;

  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Auto-fit font size to longest line
  let fontSize = isMultiLine ? 170 : 185;
  const maxTextPx = canvasW * 0.88;
  ctx.font = `700 ${fontSize}px ${fontFamily}`;

  let maxMeasured = 0;
  for (const line of lines) {
    maxMeasured = Math.max(maxMeasured, ctx.measureText(line).width);
  }
  if (maxMeasured > maxTextPx) {
    fontSize = Math.max(54, Math.floor(fontSize * (maxTextPx / maxMeasured)));
    ctx.font = `700 ${fontSize}px ${fontFamily}`;
  }

  // Draw clean bold fill without thick stroke bloat so CJK inner gaps stay crisp
  if (isMultiLine) {
    const lineGap = fontSize * 1.28;
    const startY = canvasH / 2 - ((lines.length - 1) * lineGap) / 2;
    lines.forEach((line, idx) => {
      ctx.fillText(line, canvasW / 2, startY + idx * lineGap);
    });
  } else {
    ctx.fillText(lines[0], canvasW / 2, canvasH / 2);
  }

  return extractPointsFromCanvas(canvasW, canvasH, count, {
    maxWorldWidth,
    maxWorldHeight,
    centerX: 0,
    centerY,
    depthJitter,
    step: 2
  });
}

/**
 * Sample 3D coordinates for a side countdown digit ("1", "2", "3").
 * @param {string|number} digit
 * @param {number} count
 * @returns {Float32Array}
 */
export function sampleDigitPoints(digit, count) {
  const label = String(digit);
  const canvasW = 360;
  const canvasH = 440;
  offscreen.width = canvasW;
  offscreen.height = canvasH;

  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 310px "Cinzel", Georgia, serif';
  ctx.fillText(label, canvasW / 2, canvasH / 2 + 12);

  return extractPointsFromCanvas(canvasW, canvasH, count, {
    maxWorldWidth: 3.1,
    maxWorldHeight: 4.3,
    centerX: 0,
    centerY: 0,
    depthJitter: 0.16,
    step: 2
  });
}

function extractPointsFromCanvas(canvasW, canvasH, count, opts) {
  const { data } = ctx.getImageData(0, 0, canvasW, canvasH);
  const pixels = [];

  let minX = canvasW;
  let maxX = 0;
  let minY = canvasH;
  let maxY = 0;

  const step = opts.step || 2;
  for (let y = 0; y < canvasH; y += step) {
    for (let x = 0; x < canvasW; x += step) {
      const alpha = data[(y * canvasW + x) * 4 + 3];
      if (alpha > 135) {
        pixels.push(x, y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const out = new Float32Array(count * 3);
  const pixelCount = pixels.length / 2;

  if (pixelCount === 0) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      out[i * 3] = Math.cos(a) * 3;
      out[i * 3 + 1] = opts.centerY + Math.sin(a) * 1.2;
      out[i * 3 + 2] = (Math.random() - 0.5) * 0.2;
    }
    return out;
  }

  const bboxW = Math.max(1, maxX - minX);
  const bboxH = Math.max(1, maxY - minY);
  const scale = Math.min(opts.maxWorldWidth / bboxW, opts.maxWorldHeight / bboxH);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  for (let i = 0; i < count; i++) {
    const pick = Math.floor(Math.random() * pixelCount);
    const px = pixels[pick * 2] + (Math.random() - 0.5) * (step * 0.65);
    const py = pixels[pick * 2 + 1] + (Math.random() - 0.5) * (step * 0.65);

    const wx = (px - midX) * scale + opts.centerX;
    const wy = -(py - midY) * scale + opts.centerY;
    const wz = (Math.random() - 0.5) * opts.depthJitter;

    out[i * 3] = wx;
    out[i * 3 + 1] = wy;
    out[i * 3 + 2] = wz;
  }

  return out;
}
