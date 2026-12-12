// DuoView: 全体の土台。画面（写真・動画）を作り、ドロップ・キー・「プログラムから開く」・音の出る画面を振り分ける。
// 画像・動画はブラウザの中だけで扱い、どこにも送信・保存しない。

import { Layout } from "./layout.js";
import { settings } from "./settings.js";
import { PhotoPane } from "./photo/photo-pane.js";
import { VideoPane } from "./video/video-pane.js";
import { ChooserPane } from "./chooser.js";
import { collectDropped, splitFiles } from "./files.js";
import { hideMenu, menuOpen } from "./ui.js";

const $ = (id) => document.getElementById(id);
const app = $("app");

let ready = false;
const onTitle = () => { if (ready) updateTitle(); };

// ---- 各画面の幅で表示を切り替える（L-08） ----

const ro = new ResizeObserver((entries) => {
  for (const en of entries) {
    const w = en.contentRect.width;
    // 写真はツールバーが3段にならないよう早めに項目を減らす。動画は一覧パネルを重ねる幅
    const narrowAt = en.target.classList.contains("photo") ? 820 : 600;
    en.target.classList.toggle("narrow", w < narrowAt);
    en.target.classList.toggle("tiny", w < 420);
  }
});

const TEMPLATES = { photo: "tplPhoto", video: "tplVideo", empty: "tplEmpty" };
const CLASSES = { photo: PhotoPane, video: VideoPane, empty: ChooserPane };

const layout = new Layout(app, $("splitter"), {
  create(kind, L) {
    const el = /** @type {HTMLElement} */ ($(TEMPLATES[kind]).content.firstElementChild.cloneNode(true));
    // ResizeObserver とクラスは、要素を文書に入れる前に付けても効く
    ro.observe(el);
    const pane = new CLASSES[kind](el, { layout: L, onTitle });
    return { el, pane };
  },
  remove(slot) {
    ro.unobserve(slot.el);
  },
});
layout.onChange(() => {
  updateAudio();
  updateTitle();
});

const activePane = () => layout.activePane;
const videoPanes = () => layout.slots.filter((s) => s.kind === "video").map((s) => s.pane);

// ---- 音を出す動画とメディアキー（M-12・U-14） ----

/** @type {VideoPane|null} */
let soundPane = null;

function updateAudio() {
  const vids = videoPanes();
  const act = activePane();
  if (act instanceof VideoPane) soundPane = act;
  else if (!vids.includes(soundPane)) soundPane = vids[0] || null;
  for (const p of vids) {
    p.setSilenced(vids.length > 1 && p !== soundPane);
    if (p !== soundPane) p.mediaOwner = false;
  }
  if (soundPane && !soundPane.mediaOwner) soundPane.claimMediaSession();
  if (!soundPane && "mediaSession" in navigator) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = "none";
    for (const a of ["play", "pause", "stop", "previoustrack", "nexttrack", "seekbackward", "seekforward"]) {
      try { navigator.mediaSession.setActionHandler(a, null); } catch { /* 対応していない操作 */ }
    }
  }
}

// ---- タイトルバー（操作対象の画面のファイル名） ----

function updateTitle() {
  const t = activePane()?.title() || "";
  document.title = t ? `${t} - DuoView` : "DuoView";
}

// ---- 振り分けて開く（F-01・M-11・U-12・U-15） ----

/**
 * 種類 kind のファイルを入れる画面を決める。落とした画面がその種類ならそこ、
 * もう片方がその種類ならそちら、どちらでもなければ画面を追加する（追加できなければ null）
 */
function paneFor(kind, target) {
  if (target?.kind === kind) return target.pane;
  const other = layout.slots.find((s) => s.kind === kind);
  if (other) return other.pane;
  if (layout.slots.length < 2) return layout.addPane(kind, "right");
  return null;
}

/**
 * @param {ReturnType<typeof splitFiles>} c
 * @param {import("./layout.js").Slot|null} target 落とした位置の画面（なければ操作対象）
 */
function openCollected(c, target = layout.active) {
  if (!c.images.length && !c.media.length) {
    activePane()?.toast("開けるファイルがありません（画像・動画・音声ではありません）");
    return;
  }
  // 選択画面に落としたときは、選択画面を置き換える
  if (target?.kind === "empty") {
    const kinds = [];
    if (c.images.length) kinds.push("photo");
    if (c.media.length) kinds.push("video");
    layout.setConfig(kinds);
    target = layout.slots[0];
  }
  const missing = [];
  let photoPane = null;
  let videoPane = null;
  // 落とした画面の種類を先に決める（2画面で片方を置き換えないように）
  const order = target?.kind === "video" ? ["video", "photo"] : ["photo", "video"];
  for (const kind of order) {
    const has = kind === "photo" ? c.images.length : c.media.length;
    if (!has) continue;
    const p = paneFor(kind, target);
    if (!p) missing.push(kind === "photo" ? "画像" : "動画・音声");
    else if (kind === "photo") photoPane = p;
    else videoPane = p;
  }
  for (const p of [photoPane, videoPane]) {
    const s = p && layout.slotOf(p);
    if (s && layout.isCollapsed(s)) layout.expand();
  }
  photoPane?.openCollected(c);
  videoPane?.add(c.media);
  if (missing.length) {
    activePane()?.toast(`${missing.join("・")}を開く画面がありません（「画面の構成」から追加してください）`);
  }
  // 片方だけなら、その画面を操作対象にする
  const only = photoPane && !videoPane ? photoPane : videoPane && !photoPane ? videoPane : null;
  if (only) layout.setActive(layout.slotOf(only));
}

// ---- ドラッグ&ドロップ ----

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  app.classList.add("dragover");
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
window.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    app.classList.remove("dragover");
  }
});
window.addEventListener("drop", async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  app.classList.remove("dragover");
  const target = layout.slotAtX(e.clientX);
  try {
    openCollected(await collectDropped(e.dataTransfer), target);
  } catch (err) {
    activePane()?.toast(`開けませんでした: ${err.message}`);
  }
});

// 「プログラムから開く」・関連付け（F-03・U-15。インストールした PWA で有効）
if ("launchQueue" in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    const handles = params.files;
    const files = await Promise.all(handles.map((h) => h.getFile()));
    openCollected(splitFiles(files, handles));
  });
}

// ---- キーの振り分け（設計 5.1） ----

window.addEventListener("keydown", (e) => {
  const inField = e.target.closest?.("select, input");
  if (inField && !["Escape", "F11"].includes(e.key)) return;
  if (menuOpen()) {
    if (e.key === "Escape") {
      hideMenu();
      e.preventDefault();
    }
    return;
  }
  const pane = activePane();
  if (!pane) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key;
  let handled = true;
  if (k === "F11") layout.toggleFullscreen();
  else if (k === "Tab" && !ctrl && !e.altKey) {
    // 一覧パネルの中では Tab で項目を移動できるようにする
    if (e.target.closest?.(".playlist")) handled = false;
    else layout.toggleActive();
  } else if (ctrl && !e.shiftKey && (k === "o" || k === "O")) pane.pickFiles();
  else if (ctrl && e.shiftKey && (k === "o" || k === "O")) pane.pickFolder();
  else handled = pane.handleKey(e);
  if (handled) e.preventDefault();
});

// マウスの戻る / 進むボタン: 操作対象の画面の前・次
window.addEventListener("mousedown", (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
});
window.addEventListener("mouseup", (e) => {
  if (e.button === 3) { e.preventDefault(); activePane()?.prev(); }
  if (e.button === 4) { e.preventDefault(); activePane()?.next(); }
});

// ---- 起動（M-06: 前回の構成で始める） ----

layout.init();
ready = true;
updateAudio();
updateTitle();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// 動作確認用（localhost で開いたときだけ）
if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
  window.__duoview = { layout, settings, openCollected, splitFiles, get soundPane() { return soundPane; } };
}
