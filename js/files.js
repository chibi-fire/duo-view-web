// ドロップ・「プログラムから開く」で渡されたものを、画像（写真側）と動画・音声（動画側）に振り分ける（要件 F-01, F-05, F-07）。
// フォルダは直下のファイルだけを読む。ファイルはブラウザの中で扱うだけで、どこにも送信・保存しない。

import { isImageName, sortEntries } from "./photo/loader.js";
import { isMediaName } from "./video/media-types.js";

/**
 * @typedef {{name:string, file:File, handle?:FileSystemFileHandle}} Entry
 * @typedef {{images: Entry[], media: Entry[], imageDir?: FileSystemDirectoryHandle|null,
 *   imageDirName?: string, singleImageHandle?: FileSystemFileHandle|null}} Collected
 */

/** フォルダ（ハンドル）の直下を読む */
async function scanHandle(dir) {
  const out = [];
  for await (const h of dir.values()) {
    if (h.kind !== "file" || !(isImageName(h.name) || isMediaName(h.name))) continue;
    try {
      out.push({ name: h.name, file: await h.getFile(), handle: h });
    } catch { /* 読めないファイルは飛ばす */ }
  }
  return out;
}

/** フォルダ（古い方式の entry）の直下を読む */
function scanEntry(dirEntry) {
  return new Promise((resolve) => {
    const reader = dirEntry.createReader();
    const all = [];
    const step = () => reader.readEntries(async (batch) => {
      if (!batch.length) {
        const files = await Promise.all(all
          .filter((e) => e.isFile && (isImageName(e.name) || isMediaName(e.name)))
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

const byName = (list) => sortEntries(list, "name");

/**
 * ドロップされたものを集める。dataTransfer からの取得は drop イベントの中（await の前）で始める必要がある。
 * @returns {Promise<Collected>}
 */
export async function collectDropped(dataTransfer) {
  const items = [...dataTransfer.items].filter((it) => it.kind === "file");
  const handlePromises = items.map((it) => (it.getAsFileSystemHandle ? it.getAsFileSystemHandle().catch(() => null) : null));
  const legacy = items.map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null));
  const plain = items.map((it) => it.getAsFile());
  const handles = await Promise.all(handlePromises);

  /** @type {Collected} */
  const out = { images: [], media: [], imageDir: null, singleImageHandle: null };
  const looseImages = [];
  const looseImageHandles = [];
  const looseMedia = [];
  for (let i = 0; i < items.length; i++) {
    const h = handles[i];
    const en = legacy[i];
    if (h?.kind === "directory" || (!h && en?.isDirectory)) {
      const entries = h ? await scanHandle(h) : await scanEntry(en);
      const imgs = entries.filter((e) => isImageName(e.name));
      // 写真側は最初のフォルダの画像だけ（SimpleView と同じく一覧を置き換える）
      if (imgs.length && !out.images.length) {
        out.images = imgs;
        out.imageDir = h || null;
        out.imageDirName = (h || en).name;
      }
      // 動画側はすべてのフォルダの動画・音声を、フォルダごとに自然順で（ドロップした順につなげる）
      out.media.push(...byName(entries.filter((e) => isMediaName(e.name))));
      continue;
    }
    const f = plain[i];
    if (!f) continue;
    const entry = { name: f.name, file: f, handle: h?.kind === "file" ? h : undefined };
    if (isImageName(f.name)) {
      looseImages.push(entry);
      looseImageHandles.push(h?.kind === "file" ? h : null);
    } else if (isMediaName(f.name)) {
      looseMedia.push(entry);
    }
  }
  out.media.push(...byName(looseMedia));
  if (!out.images.length && looseImages.length) {
    out.images = looseImages;
    if (looseImages.length === 1) out.singleImageHandle = looseImageHandles[0];
  }
  return out;
}

/** ファイルの配列（launchQueue のハンドルから取り出したもの・input から）を振り分ける */
export function splitFiles(files, handles = []) {
  const images = [];
  const media = [];
  files.forEach((f, i) => {
    const entry = { name: f.name, file: f, handle: handles[i] || undefined };
    if (isImageName(f.name)) images.push(entry);
    else if (isMediaName(f.name)) media.push(entry);
  });
  return {
    images,
    media: byName(media),
    singleImageHandle: images.length === 1 ? images[0].handle || null : null,
  };
}

export { scanHandle };
