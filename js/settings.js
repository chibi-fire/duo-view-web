// 設定の読み書き（localStorage）。画像・動画・ファイル名・フォルダ・プレイリスト・再生位置は入れない（要件 3.6）。

export const SETTINGS_KEY = "duoview.settings.v1";

export const VIDEO_RATES = [0.75, 1, 1.125, 1.25, 1.5, 1.75, 2];

export const PANE_KINDS = ["photo", "video"];

const DEFAULTS = {
  // panes: 左から順の画面の種類（1つか2つ。空なら選択画面で始める）。ratio: 左の画面の幅の割合。collapsed: 畳んでいる側
  layout: { panes: ["photo", "video"], ratio: 0.5, collapsed: null },
  photo: { speed: "normal", effect: "fade", upscale: false, bg: "black", sort: "name" },
  video: { rate: 1, volume: 1, muted: false, repeat: "all", shuffle: false, listOpen: true },
};

/** 値が正しくなければ既定値に戻す */
const VALID = {
  layout: {
    panes: (v) => Array.isArray(v) && v.length <= 2 && v.every((k) => PANE_KINDS.includes(k)),
    ratio: (v) => typeof v === "number" && v >= 0.2 && v <= 0.8,
    collapsed: (v) => v === null || v === "left" || v === "right",
  },
  photo: {
    speed: (v) => ["very-fast", "fast", "normal", "slow", "very-slow"].includes(v),
    effect: (v) => ["fade", "none", "random"].includes(v),
    upscale: (v) => typeof v === "boolean",
    bg: (v) => ["black", "gray", "white"].includes(v),
    sort: (v) => v === "name" || v === "date",
  },
  video: {
    rate: (v) => VIDEO_RATES.includes(v),
    volume: (v) => typeof v === "number" && v >= 0 && v <= 1,
    muted: (v) => typeof v === "boolean",
    repeat: (v) => ["none", "all", "one"].includes(v),
    shuffle: (v) => typeof v === "boolean",
    listOpen: (v) => typeof v === "boolean",
  },
};

/** v1.0（写真側・動画側の固定）の保存形式を、画面の並びの形式に直す */
function migrate(saved) {
  const l = saved.layout;
  if (!l || l.panes || !("photoSide" in l)) return;
  const photoLeft = l.photoSide !== "right";
  const panes = photoLeft ? ["photo", "video"] : ["video", "photo"];
  const out = { panes };
  if (typeof l.ratio === "number") out.ratio = photoLeft ? l.ratio : 1 - l.ratio;
  if (l.collapsed === "photo" || l.collapsed === "video") {
    out.collapsed = panes.indexOf(l.collapsed) === 0 ? "left" : "right";
  }
  saved.layout = out;
}

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
    migrate(saved);
  } catch { /* 壊れていたら既定値 */ }
  const out = {};
  for (const [group, defs] of Object.entries(DEFAULTS)) {
    out[group] = {};
    for (const [key, def] of Object.entries(defs)) {
      const v = saved[group]?.[key];
      out[group][key] = v !== undefined && VALID[group][key](v) ? structuredClone(v) : structuredClone(def);
    }
  }
  return out;
}

export const settings = load();

export function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* 保存できなくても動かす */ }
}
