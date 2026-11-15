// TIFF の1ページ目をデコードして ImageData を返す（外部ライブラリなし）。
// 対応: 非圧縮 / LZW / PackBits / Deflate / JPEG（新方式）、ストリップとタイル、
//       白黒2値・グレー・RGB(A)・パレット・CMYK、8bit と 16bit（上位8bitを使う）、水平予測（Predictor 2）。
// 複数ページの TIFF は1ページ目だけを表示する（exe 版と同じ）。

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

export function isTiff(bytes) {
  return bytes.length >= 4 &&
    ((bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 42 && bytes[3] === 0) ||
     (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0 && bytes[3] === 42));
}

/** IFD を読む。値は数値の配列（ASCII は文字列）で返す */
export function readIfd(view, offset, le) {
  const tags = new Map();
  const count = view.getUint16(offset, le);
  for (let i = 0; i < count; i++) {
    const p = offset + 2 + i * 12;
    const tag = view.getUint16(p, le);
    const type = view.getUint16(p + 2, le);
    const n = view.getUint32(p + 4, le);
    const size = (TYPE_SIZE[type] || 1) * n;
    const at = size <= 4 ? p + 8 : view.getUint32(p + 8, le);
    if (at + size > view.byteLength) continue;
    tags.set(tag, readValues(view, at, type, n, le));
  }
  const next = view.getUint32(offset + 2 + count * 12, le);
  return { tags, next };
}

function readValues(view, at, type, n, le) {
  if (type === 2) {
    let s = "";
    for (let i = 0; i < n; i++) {
      const c = view.getUint8(at + i);
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    switch (type) {
      case 1: case 7: out[i] = view.getUint8(at + i); break;
      case 6: out[i] = view.getInt8(at + i); break;
      case 3: out[i] = view.getUint16(at + i * 2, le); break;
      case 8: out[i] = view.getInt16(at + i * 2, le); break;
      case 4: case 13: out[i] = view.getUint32(at + i * 4, le); break;
      case 9: out[i] = view.getInt32(at + i * 4, le); break;
      case 5: out[i] = view.getUint32(at + i * 8, le) / (view.getUint32(at + i * 8 + 4, le) || 1); break;
      case 10: out[i] = view.getInt32(at + i * 8, le) / (view.getInt32(at + i * 8 + 4, le) || 1); break;
      case 11: out[i] = view.getFloat32(at + i * 4, le); break;
      case 12: out[i] = view.getFloat64(at + i * 8, le); break;
      default: out[i] = 0;
    }
  }
  return out;
}

const one = (tags, tag, def) => {
  const v = tags.get(tag);
  return v === undefined ? def : (typeof v === "string" ? v : v[0]);
};

// ---- 伸長 ----

function lzwDecode(src, expected) {
  const out = new Uint8Array(expected);
  // 辞書は「1つ前の符号 + 最後の1バイト」で持つ（配列のコピーをしないので速い）
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
    length[i] = 1;
  }
  let dictLen = 258;
  let width = 9;
  let op = 0;
  let bitBuf = 0, bitCount = 0, ip = 0;
  let prev = -1;
  const write = (code) => {
    // 符号の並びを後ろから書く
    const len = length[code];
    let p = op + len - 1;
    if (p >= expected) p = expected - 1; // 末尾ははみ出さない
    let c = code;
    for (let k = op + len - 1; k >= op; k--) {
      if (k <= p) out[k] = suffix[c];
      c = prefix[c];
    }
    op = Math.min(expected, op + len);
  };
  while (op < expected) {
    while (bitCount < width) {
      if (ip >= src.length) return out;
      bitBuf = ((bitBuf << 8) | src[ip++]) >>> 0;
      bitCount += 8;
    }
    const code = (bitBuf >>> (bitCount - width)) & ((1 << width) - 1);
    bitCount -= width;
    bitBuf &= (1 << bitCount) - 1;
    if (code === 257) break;
    if (code === 256) {
      dictLen = 258;
      width = 9;
      prev = -1;
      continue;
    }
    if (prev < 0) {
      if (code >= 256) break;
      write(code);
      prev = code;
      continue;
    }
    let firstByte;
    if (code < dictLen) firstByte = first[code];
    else if (code === dictLen) firstByte = first[prev]; // まだ辞書に無い符号（KwKwK）
    else break; // 壊れたデータ
    if (dictLen < 4096) {
      prefix[dictLen] = prev;
      suffix[dictLen] = firstByte;
      first[dictLen] = first[prev];
      length[dictLen] = length[prev] + 1;
      dictLen++;
    }
    write(code);
    prev = code;
    // TIFF の LZW は1つ早くビット幅を増やす（early change）
    if (dictLen + 1 >= (1 << width) && width < 12) width++;
  }
  return out;
}

function packBitsDecode(src, expected) {
  const out = new Uint8Array(expected);
  let ip = 0, op = 0;
  while (ip < src.length && op < expected) {
    const n = (src[ip++] << 24) >> 24;
    if (n >= 0) {
      for (let i = 0; i <= n && op < expected; i++) out[op++] = src[ip++];
    } else if (n !== -128) {
      const b = src[ip++];
      for (let i = 0; i < 1 - n && op < expected; i++) out[op++] = b;
    }
  }
  return out;
}

async function inflate(src) {
  const ds = new DecompressionStream("deflate");
  const buf = await new Response(new Blob([src]).stream().pipeThrough(ds)).arrayBuffer();
  return new Uint8Array(buf);
}

// ---- 本体 ----

/**
 * @param {ArrayBuffer} buffer
 * @returns {Promise<{ imageData: ImageData, orientation: number, pages: number }>}
 */
export async function decodeTiff(buffer) {
  const bytes = new Uint8Array(buffer);
  if (!isTiff(bytes)) throw new Error("TIFF ではありません");
  const view = new DataView(buffer);
  const le = bytes[0] === 0x49;
  const first = view.getUint32(4, le);
  const { tags, next } = readIfd(view, first, le);

  let pages = 1;
  for (let off = next, guard = 0; off && off < view.byteLength && guard < 1000; guard++) {
    pages++;
    off = readIfd(view, off, le).next;
  }

  const width = one(tags, 256, 0);
  const height = one(tags, 257, 0);
  if (!width || !height) throw new Error("TIFF の大きさが読めません");
  if (width * height > 200e6) throw new Error("TIFF が大きすぎます");
  const compression = one(tags, 259, 1);
  const photometric = one(tags, 262, 1);
  const spp = one(tags, 277, 1);
  const bpsArr = tags.get(258) || [1];
  const bps = bpsArr[0];
  const planar = one(tags, 284, 1);
  const predictor = one(tags, 317, 1);
  const extra = tags.get(338) || [];
  const orientation = one(tags, 274, 1);
  const sampleFormat = one(tags, 339, 1);
  if (sampleFormat === 3) throw new Error("浮動小数点の TIFF には対応していません");
  if (![1, 2, 4, 8, 16].includes(bps)) throw new Error(`${bps}bit の TIFF には対応していません`);

  const tiled = tags.has(322);
  const blockW = tiled ? one(tags, 322, width) : width;
  const blockH = tiled ? one(tags, 323, height) : Math.min(one(tags, 278, height), height);
  const offsets = tags.get(tiled ? 324 : 273) || [];
  const counts = tags.get(tiled ? 325 : 279) || [];
  const across = Math.ceil(width / blockW);
  const down = Math.ceil(height / blockH);
  const planes = planar === 2 ? spp : 1;
  const sppInBlock = planar === 2 ? 1 : spp;

  const out = new ImageData(width, height);
  const rgba = out.data;
  // 一時的に全サンプルを 8bit で持つ（チャンキー形式に揃える）
  const samples = new Uint8Array(width * height * spp);

  if (compression === 7) {
    await decodeJpegBlocks();
  } else {
    for (let plane = 0; plane < planes; plane++) {
      for (let by = 0; by < down; by++) {
        for (let bx = 0; bx < across; bx++) {
          const idx = plane * across * down + by * across + bx;
          const off = offsets[idx];
          if (off === undefined) continue;
          const len = counts[idx] ?? (bytes.length - off);
          const raw = bytes.subarray(off, Math.min(off + len, bytes.length));
          const rowBytes = Math.ceil((blockW * sppInBlock * bps) / 8);
          const rows = tiled ? blockH : Math.min(blockH, height - by * blockH);
          const expected = rowBytes * rows;
          let data;
          switch (compression) {
            case 1: data = raw; break;
            case 5: data = lzwDecode(raw, expected); break;
            case 32773: data = packBitsDecode(raw, expected); break;
            case 8: case 32946: data = await inflate(raw); break;
            default: throw new Error(`この TIFF の圧縮形式（${compression}）には対応していません`);
          }
          if (predictor === 2) undoPredictor(data, rowBytes, rows, sppInBlock, bps, le);
          placeBlock(data, rowBytes, rows, bx * blockW, by * blockH, plane);
        }
      }
    }
  }

  // 色に変換
  const palette = tags.get(320);
  const alphaIndex = extra.length ? spp - extra.length : -1;
  const premultiplied = extra[0] === 1;
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    const s = i * spp;
    let r, g, b, a = 255;
    switch (photometric) {
      case 0: r = g = b = 255 - samples[s]; break;
      case 1: r = g = b = samples[s]; break;
      case 3: {
        const v = samples[s];
        const n = palette ? palette.length / 3 : 0;
        r = palette ? palette[v] >> 8 : v;
        g = palette ? palette[v + n] >> 8 : v;
        b = palette ? palette[v + 2 * n] >> 8 : v;
        break;
      }
      case 5: {
        const c = samples[s], m = samples[s + 1], y = samples[s + 2], k = samples[s + 3];
        r = 255 - Math.min(255, c + k);
        g = 255 - Math.min(255, m + k);
        b = 255 - Math.min(255, y + k);
        break;
      }
      default: // 2 = RGB, 6 = YCbCr（JPEG はブラウザが変換済み）
        r = samples[s]; g = samples[s + 1]; b = samples[s + 2];
    }
    if (alphaIndex > 0 && (photometric === 2 || photometric === 1 || photometric === 0)) {
      a = samples[s + alphaIndex];
      if (premultiplied && a > 0 && a < 255) {
        r = Math.min(255, (r * 255) / a);
        g = Math.min(255, (g * 255) / a);
        b = Math.min(255, (b * 255) / a);
      }
    }
    rgba[p] = r; rgba[p + 1] = g; rgba[p + 2] = b; rgba[p + 3] = a;
  }
  return { imageData: out, orientation, pages };

  function placeBlock(data, rowBytes, rows, x0, y0, plane) {
    if (bps === 8 && planar === 1) {
      // よくある形式（8bit・チャンキー）は行ごとにまとめてコピーする
      const cols = Math.min(blockW, width - x0);
      for (let y = 0; y < rows && y0 + y < height; y++) {
        const from = y * rowBytes;
        samples.set(data.subarray(from, from + cols * spp), ((y0 + y) * width + x0) * spp);
      }
      return;
    }
    const maxVal = (1 << Math.min(bps, 8)) - 1;
    for (let y = 0; y < rows; y++) {
      const yy = y0 + y;
      if (yy >= height) break;
      const rowStart = y * rowBytes;
      for (let x = 0; x < blockW; x++) {
        const xx = x0 + x;
        if (xx >= width) break;
        for (let c = 0; c < sppInBlock; c++) {
          const sampleIdx = x * sppInBlock + c;
          let v;
          if (bps === 8) v = data[rowStart + sampleIdx];
          else if (bps === 16) v = data[rowStart + sampleIdx * 2 + (le ? 1 : 0)];
          else {
            const bit = sampleIdx * bps;
            const byte = data[rowStart + (bit >> 3)];
            const shift = 8 - bps - (bit & 7);
            v = (byte >> shift) & maxVal;
            if (photometric !== 3) v = Math.round((v * 255) / maxVal);
          }
          const channel = planar === 2 ? plane : c;
          samples[(yy * width + xx) * spp + channel] = v ?? 0;
        }
      }
    }
  }

  async function decodeJpegBlocks() {
    // 新方式の JPEG 圧縮（Compression 7）。JPEGTables があれば各ブロックの前に付ける
    const tables = tags.get(347);
    const tableBytes = tables ? Uint8Array.from(tables) : null;
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    for (let by = 0; by < down; by++) {
      for (let bx = 0; bx < across; bx++) {
        const idx = by * across + bx;
        const off = offsets[idx];
        if (off === undefined) continue;
        let block = bytes.subarray(off, off + counts[idx]);
        if (tableBytes && tableBytes.length > 4) {
          const merged = new Uint8Array(tableBytes.length - 2 + block.length - 2);
          merged.set(tableBytes.subarray(0, tableBytes.length - 2), 0); // EOI を除く
          merged.set(block.subarray(2), tableBytes.length - 2); // SOI を除く
          block = merged;
        }
        const bmp = await createImageBitmap(new Blob([block], { type: "image/jpeg" }));
        ctx.drawImage(bmp, bx * blockW, by * blockH);
        bmp.close();
      }
    }
    const img = ctx.getImageData(0, 0, width, height).data;
    for (let i = 0; i < width * height; i++) {
      samples[i * spp] = img[i * 4];
      if (spp >= 3) {
        samples[i * spp + 1] = img[i * 4 + 1];
        samples[i * spp + 2] = img[i * 4 + 2];
      }
    }
  }
}

function undoPredictor(data, rowBytes, rows, spp, bps, le) {
  if (bps === 8) {
    for (let y = 0; y < rows; y++) {
      const r = y * rowBytes;
      for (let i = spp; i < rowBytes; i++) data[r + i] = (data[r + i] + data[r + i - spp]) & 0xff;
    }
  } else if (bps === 16) {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let y = 0; y < rows; y++) {
      const r = y * rowBytes;
      for (let i = spp; i < rowBytes / 2; i++) {
        const v = (dv.getUint16(r + i * 2, le) + dv.getUint16(r + (i - spp) * 2, le)) & 0xffff;
        dv.setUint16(r + i * 2, v, le);
      }
    }
  }
}

/** EXIF / TIFF の向き（1〜8）に合わせて canvas の座標を変える */
export function applyOrientation(ctx, o, w, h) {
  switch (o) {
    case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
    case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
    case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
    case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
    case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
    case 7: ctx.transform(0, -1, -1, 0, h, w); break;
    case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
    default: break;
  }
}

/** TIFF をデコードし、向きを直した PNG の Blob にする（Worker の中で呼ぶ） */
export async function tiffToBlob(buffer) {
  const { imageData, orientation, pages } = await decodeTiff(buffer);
  const src = new OffscreenCanvas(imageData.width, imageData.height);
  src.getContext("2d").putImageData(imageData, 0, 0);
  const swap = orientation >= 5;
  const w = swap ? imageData.height : imageData.width;
  const h = swap ? imageData.width : imageData.height;
  let canvas = src;
  if (orientation > 1 && orientation <= 8) {
    canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    applyOrientation(ctx, orientation, imageData.width, imageData.height);
    ctx.drawImage(src, 0, 0);
  }
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { blob, width: w, height: h, pages };
}
