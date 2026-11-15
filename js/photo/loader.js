// 画像の一覧化（F-04, F-05, F-08）と読み込み・先読み（非機能要件）。
// 画像はブラウザの中だけで扱い、どこにも送信・保存しない。

import { isTiff } from "./tiff.js";

export const IMAGE_EXTS = new Set([
  "jpg", "jpeg", "jpe", "jfif", "png", "gif", "bmp", "dib", "webp", "avif", "tif", "tiff", "heic", "heif",
]);

export const ACCEPT = {
  "image/jpeg": [".jpg", ".jpeg", ".jpe", ".jfif"],
  "image/png": [".png"],
  "image/gif": [".gif"],
  "image/bmp": [".bmp", ".dib"],
  "image/webp": [".webp"],
  "image/avif": [".avif"],
  "image/tiff": [".tif", ".tiff"],
  "image/heic": [".heic"],
  "image/heif": [".heif"],
};

export const ext = (name) => {
  const i = name.lastIndexOf(".");
  return i < 0 ? "" : name.slice(i + 1).toLowerCase();
};

export const isImageName = (name) => IMAGE_EXTS.has(ext(name));

const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

/** @param {{name:string, file:File}[]} entries @param {"name"|"date"} order */
export function sortEntries(entries, order) {
  const byName = (a, b) => collator.compare(a.name, b.name);
  if (order === "date") {
    return entries.sort((a, b) => (a.file.lastModified - b.file.lastModified) || byName(a, b));
  }
  return entries.sort(byName);
}

/** フォルダの直下にある画像だけを集める（サブフォルダは含めない） */
export async function scanDirectoryHandle(dir) {
  const out = [];
  for await (const handle of dir.values()) {
    if (handle.kind !== "file" || !isImageName(handle.name)) continue;
    try {
      out.push({ name: handle.name, file: await handle.getFile(), handle });
    } catch { /* 読めないファイルは飛ばす */ }
  }
  return out;
}

/** 古い方式（webkitGetAsEntry）でドロップされたフォルダの直下を読む */
export function scanDirectoryEntry(dirEntry) {
  return new Promise((resolve) => {
    const reader = dirEntry.createReader();
    const all = [];
    const step = () => reader.readEntries(async (batch) => {
      if (!batch.length) {
        const files = await Promise.all(all
          .filter((e) => e.isFile && isImageName(e.name))
          .map((e) => new Promise((res) => e.file((f) => res({ name: f.name, file: f }), () => res(null)))));
        resolve(files.filter(Boolean));
        return;
      }
      all.push(...batch);
      step();
    }, () => resolve([]));
    step();
  });
}

// ---- 読み込み ----

/**
 * img 要素に読み込む。decode() はウィンドウが隠れていると終わらないことがあるので、
 * 読み込み完了（load）を待ち、デコードは少しだけ待つ（表示のときのカクつきを減らすため）
 */
export function loadElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = async () => {
      await Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 500))]);
      resolve(img);
    };
    img.onerror = () => reject(new Error("decode failed"));
    img.src = url;
  });
}

export class LoadError extends Error {}

/**
 * 画像を読み込み、表示用の URL と大きさを返す。
 * @returns {Promise<{url:string, width:number, height:number, revoke:()=>void}>}
 */
export async function loadImage(entry) {
  const file = entry.file;
  const e = ext(file.name);
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (e === "tif" || e === "tiff" || isTiff(head)) {
    return loadTiff(file);
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadElement(url);
    return { url, width: img.naturalWidth, height: img.naturalHeight, image: img, revoke: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    if (e === "heic" || e === "heif") throw new LoadError("HEIC / HEIF はこのブラウザでは表示できません");
    throw new LoadError("この画像は表示できません（壊れているか、対応していない形式です）");
  }
}

let worker = null;
let nextId = 0;
const pending = new Map();

const TIFF_TIMEOUT = 60000;

function failAll(message) {
  for (const p of pending.values()) p.reject(new Error(message));
  pending.clear();
  worker?.terminate();
  worker = null;
}

function tiffWorker() {
  if (!worker) {
    worker = new Worker(new URL("./tiff-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      clearTimeout(p.timer);
      if (e.data.ok) p.resolve(e.data);
      else p.reject(new Error(e.data.message));
    };
    worker.onerror = (e) => failAll(e.message || "デコード処理が止まりました");
  }
  return worker;
}

/** TIFF は Worker でデコードして PNG にする */
async function loadTiff(file) {
  let r;
  try {
    const buffer = await file.arrayBuffer();
    r = await new Promise((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => failAll("時間がかかりすぎたため中止しました"), TIFF_TIMEOUT);
      pending.set(id, { resolve, reject, timer });
      tiffWorker().postMessage({ id, buffer }, [buffer]);
    });
  } catch (err) {
    throw new LoadError(`TIFF を表示できません: ${err.message}`);
  }
  const url = URL.createObjectURL(r.blob);
  const img = await loadElement(url);
  return { url, width: r.width, height: r.height, image: img, pages: r.pages, revoke: () => URL.revokeObjectURL(url) };
}

/** 今の画像の前後を先読みし、離れた画像は解放する */
export class ImageCache {
  constructor(radius = 2) {
    this.radius = radius;
    /** @type {Map<object, Promise<any>>} */
    this.map = new Map();
  }

  get(entry) {
    let p = this.map.get(entry);
    if (!p) {
      p = loadImage(entry);
      p.catch(() => {}); // 先読みの失敗は表示するときに扱う
      this.map.set(entry, p);
    }
    return p;
  }

  /** @param {object[]} list @param {number} index */
  around(list, index) {
    const keep = new Set();
    const n = list.length;
    if (!n) {
      this.clear();
      return;
    }
    for (let d = -this.radius; d <= this.radius; d++) keep.add(list[(((index + d) % n) + n) % n]);
    for (const [entry, p] of this.map) {
      if (!keep.has(entry)) {
        this.map.delete(entry);
        p.then((r) => r.revoke(), () => {});
      }
    }
    // 次 → 前 → 2つ先 … の順に先読みする
    const order = [0, 1, -1, 2, -2].filter((d) => Math.abs(d) <= this.radius);
    for (const d of order) this.get(list[(((index + d) % n) + n) % n]);
  }

  clear() {
    for (const p of this.map.values()) p.then((r) => r.revoke(), () => {});
    this.map.clear();
  }
}
