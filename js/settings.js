// 設定の読み書き（localStorage）。画像・動画・ファイル名・フォルダ・プレイリスト・再生位置は入れない（要件 3.6）。

export const SETTINGS_KEY = "duoview.settings.v1";

export const VIDEO_RATES = [0.75, 1, 1.125, 1.25, 1.5, 1.75, 2];

const DEFAULTS = {
  layout: { photoSide: "left", ratio: 0.5, collapsed: null },
  photo: { speed: "normal", effect: "fade", upscale: false, bg: "black", sort: "name" },
  video: { rate: 1, volume: 1, muted: false, repeat: "all", shuffle: false, listOpen: true },
};

/** 値が正しくなければ既定値に戻す */
const VALID = {
  layout: {
    photoSide: (v) => v === "left" || v === "right",
    ratio: (v) => typeof v === "number" && v >= 0.2 && v <= 0.8,
    collapsed: (v) => v === null || v === "photo" || v === "video",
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

function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
  } catch { /* 壊れていたら既定値 */ }
  const out = {};
  for (const [group, defs] of Object.entries(DEFAULTS)) {
    out[group] = {};
    for (const [key, def] of Object.entries(defs)) {
      const v = saved[group]?.[key];
      out[group][key] = v !== undefined && VALID[group][key](v) ? v : def;
    }
  }
  return out;
}

export const settings = load();

export function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* 保存できなくても動かす */ }
}
