// 動画・音声の種類（要件 3.5, A-01）と、再生できているかの判定。

import { ext } from "../photo/loader.js";

export const VIDEO_EXTS = new Set([
  "mp4", "m4v", "mov", "qt", "webm", "mkv", "ogv",
  // 下はブラウザでは再生できないことが多いが、一覧には入れて「再生できません」と表示する
  "avi", "wmv", "asf", "flv", "f4v", "mpg", "mpeg", "m2v", "vob", "ts", "m2ts", "mts", "3gp", "3g2", "divx", "rm", "rmvb",
]);
export const AUDIO_EXTS = new Set(["mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "flac", "wma", "aif", "aiff", "mka", "weba"]);

export const isVideoName = (name) => VIDEO_EXTS.has(ext(name));
export const isAudioName = (name) => AUDIO_EXTS.has(ext(name));
export const isMediaName = (name) => isVideoName(name) || isAudioName(name);

/** ファイル選択画面の種類（showOpenFilePicker） */
export const MEDIA_ACCEPT = {
  "video/mp4": [".mp4", ".m4v"],
  "video/quicktime": [".mov"],
  "video/webm": [".webm"],
  "video/x-matroska": [".mkv"],
  "video/ogg": [".ogv"],
  "video/x-msvideo": [".avi"],
  "video/x-ms-wmv": [".wmv"],
  "video/mpeg": [".mpg", ".mpeg", ".ts", ".m2ts", ".mts"],
  "audio/mpeg": [".mp3"],
  "audio/mp4": [".m4a", ".aac"],
  "audio/wav": [".wav"],
  "audio/ogg": [".ogg", ".oga", ".opus"],
  "audio/flac": [".flac"],
};

/** input[type=file] の accept */
export const MEDIA_ACCEPT_ATTR = ["video/*", "audio/*", ...[...VIDEO_EXTS, ...AUDIO_EXTS].map((e) => `.${e}`)].join(",");

/**
 * 再生中の video 要素から、映像と音声が実際に出ているかを判定する。
 * 再生位置が少し進んでから呼ぶ（検証ページと同じ考え方）。
 * @returns {"ok"|"videoOnly"|"audioOnly"}
 */
export function judge(video, name) {
  const hasVideo = video.videoWidth > 0;
  const audioBytes = video.webkitAudioDecodedByteCount;
  // webkitAudioDecodedByteCount が無いブラウザでは判定しない
  const hasAudio = audioBytes === undefined ? true : audioBytes > 0;
  if (!hasVideo && isVideoName(name)) return "audioOnly";
  if (hasVideo && !hasAudio) return "videoOnly";
  return "ok";
}

export const STATUS_TEXT = {
  error: "再生できません",
  videoOnly: "音声なし、または音声の形式に未対応",
  audioOnly: "映像の形式に未対応（音声だけ再生）",
};
