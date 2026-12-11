// src/lib/apngEncoder.js
// Language: JavaScript / Pure client-side TrueColor APNG (Animated PNG, .png) encoder with Sub scanline filter & zlib deflate.

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(typeBytes, data) {
  let c = 0xffffffff;
  for (let i = 0; i < 4; i++) c = CRC_TABLE[(c ^ typeBytes[i]) & 0xff] ^ (c >>> 8);
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = new Uint8Array([
    type.charCodeAt(0),
    type.charCodeAt(1),
    type.charCodeAt(2),
    type.charCodeAt(3),
  ]);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(typeBytes, data), false);
  return out;
}

function adler32(bytes) {
  let s1 = 1;
  let s2 = 0;
  for (let i = 0; i < bytes.length; i++) {
    s1 = (s1 + bytes[i]) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function zlibStoreFallback(raw) {
  // Valid RFC 1950 zlib stream using uncompressed DEFLATE store blocks
  const MAX_BLK = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / MAX_BLK));
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let pos = 2;
  let off = 0;
  for (let b = 0; b < numBlocks; b++) {
    const len = Math.min(MAX_BLK, raw.length - off);
    const isFinal = b === numBlocks - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(off, off + len), pos);
    pos += len;
    off += len;
  }
  const chk = adler32(raw);
  const dv = new DataView(out.buffer);
  dv.setUint32(pos, chk, false);
  return out;
}

async function zlibCompress(raw) {
  if (typeof CompressionStream === "function") {
    try {
      const cs = new CompressionStream("deflate");
      const bufPromise = new Response(cs.readable).arrayBuffer();
      const writer = cs.writable.getWriter();
      writer.write(raw);
      writer.close();
      const buf = await bufPromise;
      const bytes = new Uint8Array(buf);
      if (bytes.length >= 6 && (bytes[0] & 0x0f) === 8 && (((bytes[0] << 8) | bytes[1]) % 31 === 0)) {
        return bytes;
      }
    } catch {}
  }
  return zlibStoreFallback(raw);
}

/**
 * Converts RGBA ImageData buffer into PNG RGB24 scanlines with Sub filter (filter byte = 1).
 */
function rgbaToFilteredRgbScanlines(rgba, width, height) {
  const rowBytes = width * 3;
  const out = new Uint8Array(height * (1 + rowBytes));
  for (let y = 0; y < height; y++) {
    const dstRow = y * (1 + rowBytes);
    const srcRow = y * width * 4;
    out[dstRow] = 1; // PNG Sub filter
    let prevR = 0;
    let prevG = 0;
    let prevB = 0;
    let d = dstRow + 1;
    let s = srcRow;
    for (let x = 0; x < width; x++) {
      const r = rgba[s];
      const g = rgba[s + 1];
      const b = rgba[s + 2];
      out[d++] = (r - prevR) & 0xff;
      out[d++] = (g - prevG) & 0xff;
      out[d++] = (b - prevB) & 0xff;
      prevR = r;
      prevG = g;
      prevB = b;
      s += 4;
    }
  }
  return out;
}

function makeFcTL(seq, width, height, delayMs) {
  const data = new Uint8Array(26);
  const dv = new DataView(data.buffer);
  dv.setUint32(0, seq, false);
  dv.setUint32(4, width, false);
  dv.setUint32(8, height, false);
  dv.setUint32(12, 0, false); // x_offset
  dv.setUint32(16, 0, false); // y_offset
  dv.setUint16(20, Math.max(10, Math.round(delayMs)), false); // delay_num
  dv.setUint16(22, 1000, false); // delay_den (ms)
  data[24] = 0; // dispose_op: NONE
  data[25] = 0; // blend_op: SOURCE
  return makeChunk("fcTL", data);
}

/**
 * Encodes an array of RGBA frames into an infinitely looping TrueColor Animated PNG (.png) Blob.
 * @param {{ width: number, height: number, frames: Uint8ClampedArray[], delayMs: number, onProgress?: (p: number) => void }} opts
 * @returns {Promise<Blob>}
 */
export async function encodeAnimatedPng({ width, height, frames, delayMs, onProgress }) {
  if (!frames || !frames.length) throw new Error("No APNG frames provided");

  // IHDR: TrueColor RGB (colorType = 2, bitDepth = 8)
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type: TrueColor RGB
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  // acTL: num_frames, num_plays = 0 (infinite loop)
  const actlData = new Uint8Array(8);
  const actlView = new DataView(actlData.buffer);
  actlView.setUint32(0, frames.length, false);
  actlView.setUint32(4, 0, false);

  const chunks = [
    PNG_SIG,
    makeChunk("IHDR", ihdrData),
    makeChunk("acTL", actlData),
  ];

  let seq = 0;
  for (let i = 0; i < frames.length; i++) {
    const scanlines = rgbaToFilteredRgbScanlines(frames[i], width, height);
    const compressed = await zlibCompress(scanlines);

    chunks.push(makeFcTL(seq++, width, height, delayMs));

    if (i === 0) {
      chunks.push(makeChunk("IDAT", compressed));
    } else {
      const fdatData = new Uint8Array(4 + compressed.length);
      new DataView(fdatData.buffer).setUint32(0, seq++, false);
      fdatData.set(compressed, 4);
      chunks.push(makeChunk("fdAT", fdatData));
    }

    onProgress?.((i + 1) / frames.length);
  }

  chunks.push(makeChunk("IEND", new Uint8Array(0)));
  return new Blob(chunks, { type: "image/png" });
}
