// src/lib/gifEncoder.js
// Language: JavaScript / Pure client-side GIF89a encoder with adaptive 256-color median-cut palette & LZW compression.

function buildAdaptivePalette(samples) {
  // Quantize RGB into 5-bit buckets (32768 max) and run median-cut to 256 colors.
  const counts = new Uint32Array(32768);
  for (let i = 0; i < samples.length; i += 4) {
    const r = samples[i] >> 3;
    const g = samples[i + 1] >> 3;
    const b = samples[i + 2] >> 3;
    counts[(r << 10) | (g << 5) | b]++;
  }

  const colors = [];
  for (let idx = 0; idx < 32768; idx++) {
    const count = counts[idx];
    if (!count) continue;
    colors.push({
      r: ((idx >> 10) & 31) << 3 | 4,
      g: ((idx >> 5) & 31) << 3 | 4,
      b: (idx & 31) << 3 | 4,
      count,
    });
  }

  if (colors.length === 0) {
    const fallback = new Uint8Array(256 * 3);
    return fallback;
  }

  const boxes = [colors];
  while (boxes.length < 256) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length < 2) continue;
      let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
      let pop = 0;
      for (let j = 0; j < box.length; j++) {
        const c = box[j];
        if (c.r < rMin) rMin = c.r;
        if (c.r > rMax) rMax = c.r;
        if (c.g < gMin) gMin = c.g;
        if (c.g > gMax) gMax = c.g;
        if (c.b < bMin) bMin = c.b;
        if (c.b > bMax) bMax = c.b;
        pop += c.count;
      }
      const span = Math.max(rMax - rMin, gMax - gMin, bMax - bMin);
      const score = span * Math.sqrt(pop);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;

    const box = boxes[bestIdx];
    let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
    for (let j = 0; j < box.length; j++) {
      const c = box[j];
      if (c.r < rMin) rMin = c.r;
      if (c.r > rMax) rMax = c.r;
      if (c.g < gMin) gMin = c.g;
      if (c.g > gMax) gMax = c.g;
      if (c.b < bMin) bMin = c.b;
      if (c.b > bMax) bMax = c.b;
    }
    const rSpan = rMax - rMin;
    const gSpan = gMax - gMin;
    const bSpan = bMax - bMin;
    const ch = rSpan >= gSpan && rSpan >= bSpan ? "r" : gSpan >= bSpan ? "g" : "b";
    box.sort((a, b) => a[ch] - b[ch]);
    const mid = Math.max(1, box.length >> 1);
    boxes.splice(bestIdx, 1, box.slice(0, mid), box.slice(mid));
  }

  const palette = new Uint8Array(256 * 3);
  for (let i = 0; i < boxes.length && i < 256; i++) {
    const box = boxes[i];
    let rSum = 0, gSum = 0, bSum = 0, total = 0;
    for (let j = 0; j < box.length; j++) {
      const c = box[j];
      rSum += c.r * c.count;
      gSum += c.g * c.count;
      bSum += c.b * c.count;
      total += c.count;
    }
    const base = i * 3;
    palette[base] = total ? Math.round(rSum / total) : 0;
    palette[base + 1] = total ? Math.round(gSum / total) : 0;
    palette[base + 2] = total ? Math.round(bSum / total) : 0;
  }
  return palette;
}

function buildColorLut(palette) {
  const lut = new Uint8Array(32768);
  for (let idx = 0; idx < 32768; idx++) {
    const r = ((idx >> 10) & 31) << 3 | 4;
    const g = ((idx >> 5) & 31) << 3 | 4;
    const b = (idx & 31) << 3 | 4;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < 256; i++) {
      const p = i * 3;
      const dr = r - palette[p];
      const dg = g - palette[p + 1];
      const db = b - palette[p + 2];
      const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
      if (d < bestDist) {
        bestDist = d;
        best = i;
        if (d === 0) break;
      }
    }
    lut[idx] = best;
  }
  return lut;
}

function lzwEncode(indices, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;
  let codeLimit = 1 << codeSize;

  // Flat hash table for (prefix << 8 | k) -> code (capacity 8192)
  const TABLE_SIZE = 8192;
  const keys = new Int32Array(TABLE_SIZE);
  const vals = new Int16Array(TABLE_SIZE);
  const resetTable = () => {
    keys.fill(-1);
    codeSize = minCodeSize + 1;
    nextCode = endCode + 1;
    codeLimit = 1 << codeSize;
  };

  const out = [];
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  resetTable();
  emit(clearCode);

  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    let slot = ((key * 2654435761) >>> 19) & (TABLE_SIZE - 1);
    let found = -1;
    while (keys[slot] !== -1) {
      if (keys[slot] === key) {
        found = vals[slot];
        break;
      }
      slot = (slot + 1) & (TABLE_SIZE - 1);
    }

    if (found !== -1) {
      prefix = found;
    } else {
      emit(prefix);
      if (nextCode < 4096) {
        keys[slot] = key;
        vals[slot] = nextCode++;
        if (nextCode > codeLimit && codeSize < 12) {
          codeSize++;
          codeLimit = 1 << codeSize;
        }
      } else {
        emit(clearCode);
        resetTable();
      }
      prefix = k;
    }
  }

  emit(prefix);
  emit(endCode);
  if (bitCount > 0) out.push(bitBuf & 0xff);
  return out;
}

/**
 * Encode RGBA frames into an infinitely looping GIF89a Blob.
 * @param {{ width: number, height: number, frames: Uint8ClampedArray[], delayMs: number }} opts
 * @returns {Blob}
 */
export function encodeAnimatedGif({ width, height, frames, delayMs }) {
  if (!frames || !frames.length) throw new Error("No GIF frames provided");

  // Sample pixels across up to 4 evenly spaced frames for a rich global palette
  const sampleStride = Math.max(1, Math.floor(frames.length / 4));
  const sampleParts = [];
  for (let f = 0; f < frames.length; f += sampleStride) {
    const raw = frames[f];
    for (let i = 0; i < raw.length; i += 16) {
      sampleParts.push(raw[i], raw[i + 1], raw[i + 2], 255);
    }
  }
  const palette = buildAdaptivePalette(sampleParts);
  const lut = buildColorLut(palette);

  const bytes = [];
  const pushStr = (s) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const pushU16 = (v) => {
    bytes.push(v & 0xff, (v >> 8) & 0xff);
  };

  // Header
  pushStr("GIF89a");
  // Logical Screen Descriptor
  pushU16(width);
  pushU16(height);
  bytes.push(0xf7, 0x00, 0x00); // Global color table flag + 8-bit color (256 entries)
  for (let i = 0; i < palette.length; i++) bytes.push(palette[i]);

  // Netscape 2.0 Application Extension (infinite loop)
  bytes.push(0x21, 0xff, 0x0b);
  pushStr("NETSCAPE2.0");
  bytes.push(0x03, 0x01, 0x00, 0x00, 0x00);

  const delayCs = Math.max(2, Math.round(delayMs / 10));
  const pixelCount = width * height;
  const indices = new Uint8Array(pixelCount);

  for (let f = 0; f < frames.length; f++) {
    const rgba = frames[f];
    for (let p = 0, j = 0; p < pixelCount; p++, j += 4) {
      const r = rgba[j] >> 3;
      const g = rgba[j + 1] >> 3;
      const b = rgba[j + 2] >> 3;
      indices[p] = lut[(r << 10) | (g << 5) | b];
    }

    // Graphic Control Extension
    bytes.push(0x21, 0xf9, 0x04, 0x00);
    pushU16(delayCs);
    bytes.push(0x00, 0x00);

    // Image Descriptor
    bytes.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(width);
    pushU16(height);
    bytes.push(0x00);

    // Image Data (LZW minCodeSize = 8)
    bytes.push(0x08);
    const lzw = lzwEncode(indices, 8);
    for (let off = 0; off < lzw.length; off += 255) {
      const len = Math.min(255, lzw.length - off);
      bytes.push(len);
      for (let k = 0; k < len; k++) bytes.push(lzw[off + k]);
    }
    bytes.push(0x00); // Block terminator
  }

  bytes.push(0x3b); // Trailer
  return new Blob([new Uint8Array(bytes)], { type: "image/gif" });
}
