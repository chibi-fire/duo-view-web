// DuoView: 全体の土台。左右の領域を作り、ドロップ・キー・「プログラムから開く」を振り分ける。
// 画像・動画はブラウザの中だけで扱い、どこにも送信・保存しない。

import { Layout } from "./layout.js";
import { settings } from "./settings.js";
import { PhotoPane } from "./photo/photo-pane.js";
import { VideoPane } from "./video/video-pane.js";
import { collectDropped, splitFiles } from "./files.js";
import { hideMenu, menuOpen } from "./ui.js";

const $ = (id) => document.getElementById(id);
const app = $("app");

const layout = new Layout(app, { photo: $("photoPane"), video: $("videoPane"), splitter: $("splitter") });
let ready = false;
const ctx = { layout, onTitle: () => { if (ready) updateTitle(); } };
const photo = new PhotoPane($("photoPane"), ctx);
const video = new VideoPane($("videoPane"), ctx);
layout.register("photo", photo);
layout.register("video", video);
layout.onChange(() => updateTitle());
const panes = { photo, video };
const activePane = () => panes[layout.active];

// ---- タイトルバー（操作対象の側のファイル名） ----

function updateTitle() {
  const t = activePane()?.title() || "";
  document.title = t ? `${t} - DuoView` : "DuoView";
}

// ---- 各側の幅で表示を切り替える（L-08） ----

const ro = new ResizeObserver((entries) => {
  for (const en of entries) {
    const w = en.contentRect.width;
    // 写真側はツールバーが3段にならないよう早めに項目を減らす。動画側は一覧パネルを重ねる幅
    const narrowAt = en.target.id === "photoPane" ? 820 : 600;
    en.target.classList.toggle("narrow", w < narrowAt);
    en.target.classList.toggle("tiny", w < 420);
  }
});
ro.observe($("photoPane"));
ro.observe($("videoPane"));

// ---- 振り分けて開く（F-01） ----

function openCollected(c) {
  if (!c.images.length && !c.media.length) {
    activePane().toast("開けるファイルがありません（画像・動画・音声ではありません）");
    return;
  }
  if (c.images.length) {
    if (settings.layout.collapsed === "photo") layout.expand();
    photo.openCollected(c);
  }
  if (c.media.length) {
    if (settings.layout.collapsed === "video") layout.expand();
    video.add(c.media);
  }
  // 片方だけなら、その側を操作対象にする
  if (c.images.length && !c.media.length) layout.setActive("photo");
  if (c.media.length && !c.images.length) layout.setActive("video");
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
  try {
    openCollected(await collectDropped(e.dataTransfer));
  } catch (err) {
    activePane().toast(`開けませんでした: ${err.message}`);
  }
});

// 「プログラムから開く」・関連付け（F-03。インストールした PWA で有効）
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
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key;
  let handled = true;
  if (k === "F11") layout.toggleFullscreen();
  else if (k === "Tab" && !ctrl && !e.altKey) {
    // 一覧パネルの中では Tab で項目を移動できるようにする
    if (e.target.closest?.(".playlist")) handled = false;
    else layout.toggleActive();
  } else if (ctrl && !e.shiftKey && (k === "o" || k === "O")) activePane().pickFiles();
  else if (ctrl && e.shiftKey && (k === "o" || k === "O")) activePane().pickFolder();
  else handled = activePane().handleKey(e);
  if (handled) e.preventDefault();
});

// マウスの戻る / 進むボタン: 操作対象の側の前・次
window.addEventListener("mousedown", (e) => {
  if (e.button === 3 || e.button === 4) e.preventDefault();
});
window.addEventListener("mouseup", (e) => {
  if (e.button === 3) { e.preventDefault(); activePane().prev(); }
  if (e.button === 4) { e.preventDefault(); activePane().next(); }
});

// ---- 起動 ----

ready = true;
updateTitle();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

// 動作確認用（localhost で開いたときだけ）
if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
  window.__duoview = { layout, photo, video, settings, openCollected, splitFiles };
}
