// EXIF の要点を読む（I-03）。JPEG / TIFF / WebP / PNG / HEIC（読めた場合）に対応。取れない項目は null。
// 向き（V-05）はブラウザが自動で反映するので、ここでは表示用の情報だけを返す（TIFF の向きは tiff.js 側で扱う）。

import { readIfd, isTiff } from "./tiff.js";

const HEAD_BYTES = 512 * 1024;

/** @param {File} file */
export async function readExif(file) {
  try {
    const bytes = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const tiff = findTiffBlock(bytes);
    if (!tiff) return null;
    return parse(tiff);
  } catch {
    return null;
  }
}

function findTiffBlock(b) {
  // JPEG: APP1 "Exif\0\0"
  if (b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p + 4 < b.length && b[p] === 0xff) {
      const marker = b[p + 1];
      const len = (b[p + 2] << 8) | b[p + 3];
      if (marker === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) {
        return b.subarray(p + 10, p + 2 + len);
      }
      if (marker === 0xda) break;
      p += 2 + len;
    }
    return null;
  }
  if (isTiff(b)) return b;
  // WebP: RIFF ... "EXIF" チャンク
  if (str(b, 0, 4) === "RIFF" && str(b, 8, 4) === "WEBP") {
    let p = 12;
    while (p + 8 <= b.length) {
      const id = str(b, p, 4);
      const len = b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24);
      if (id === "EXIF") {
        let block = b.subarray(p + 8, p + 8 + len);
        if (str(block, 0, 4) === "Exif") block = block.subarray(6);
        return block;
      }
      p += 8 + len + (len & 1);
    }
    return null;
  }
  // PNG: eXIf チャンク
  if (b[0] === 0x89 && str(b, 1, 3) === "PNG") {
    let p = 8;
    while (p + 8 <= b.length) {
      const len = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
      const id = str(b, p + 4, 4);
      if (id === "eXIf") return b.subarray(p + 8, p + 8 + len);
      if (id === "IDAT" || id === "IEND") break;
      p += 12 + len;
    }
    return null;
  }
  // HEIC など: "Exif\0\0" の後ろに TIFF ヘッダーがある場所を探す
  for (let i = 0; i + 10 < b.length; i++) {
    if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && b[i + 4] === 0 && b[i + 5] === 0) {
      const t = b.subarray(i + 6);
      if (isTiff(t)) return t;
    }
  }
  return null;
}

function str(b, at, n) {
  let s = "";
  for (let i = 0; i < n && at + i < b.length; i++) s += String.fromCharCode(b[at + i]);
  return s;
}

function parse(block) {
  const buf = block.buffer.slice(block.byteOffset, block.byteOffset + block.byteLength);
  const view = new DataView(buf);
  const le = block[0] === 0x49;
  const ifd0 = readIfd(view, view.getUint32(4, le), le).tags;
  const exifPtr = ifd0.get(0x8769);
  const exif = exifPtr ? readIfd(view, exifPtr[0], le).tags : new Map();
  const get = (tags, tag) => {
    const v = tags.get(tag);
    if (v === undefined) return null;
    return typeof v === "string" ? v.trim() || null : v[0];
  };

  const date = get(exif, 0x9003) || get(exif, 0x9004) || get(ifd0, 0x0132);
  const make = get(ifd0, 0x010f);
  const model = get(ifd0, 0x0110);
  const focal = get(exif, 0x920a);
  const fNumber = get(exif, 0x829d);
  const exposure = get(exif, 0x829a);
  const iso = get(exif, 0x8827);
  const info = {
    date: date ? formatDate(date) : null,
    make,
    model,
    focal: focal > 0 ? `${round(focal, 1)} mm` : null,
    fNumber: fNumber > 0 ? `f/${round(fNumber, 2)}` : null,
    exposure: exposure > 0 ? formatExposure(exposure) : null,
    iso: iso > 0 ? `ISO ${Math.round(iso)}` : null,
  };
  return Object.values(info).some((v) => v) ? info : null;
}

const round = (v, d) => String(Math.round(v * 10 ** d) / 10 ** d);

export function formatExposure(seconds) {
  if (seconds >= 1) return `${round(seconds, 1)} 秒`;
  return `1/${Math.round(1 / seconds)} 秒`;
}

function formatDate(s) {
  // "2024:05:01 12:34:56" → "2024/05/01 12:34:56"
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}:\d{2}(:\d{2})?)/.exec(s);
  return m ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}` : s;
}
