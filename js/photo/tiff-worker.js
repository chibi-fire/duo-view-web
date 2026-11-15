// TIFF のデコードを画面とは別のスレッドで行う（大きな TIFF でも操作が固まらないように）
import { tiffToBlob } from "./tiff.js";

self.onmessage = async (e) => {
  const { id, buffer } = e.data;
  try {
    const r = await tiffToBlob(buffer);
    self.postMessage({ id, ok: true, ...r });
  } catch (err) {
    self.postMessage({ id, ok: false, message: err?.message || String(err) });
  }
};
