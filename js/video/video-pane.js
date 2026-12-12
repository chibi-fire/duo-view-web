// 動画側（要件 3.4）。<video> 要素1つで動画も音声も再生する。
// ファイルは blob URL で再生するだけで、どこにも送信・保存しない。一覧も再生位置も保存しない。

import { Playlist } from "./playlist.js";
import { MEDIA_ACCEPT, MEDIA_ACCEPT_ATTR, STATUS_TEXT, isAudioName, isMediaName, judge } from "./media-types.js";
import { sortEntries } from "../photo/loader.js";
import { scanHandle } from "../files.js";
import { VIDEO_RATES, saveSettings, settings } from "../settings.js";
import { makeToast, showMenu } from "../ui.js";

const SEEK_STEP = 5;
const SEEK_FINE = 1;
const PREV_RESTART = 3; // 「前」で今の動画の先頭に戻す境目（秒）
const JUDGE_AFTER = 1.5; // 再生判定までに進める秒数
const IDLE_MS = 2500;

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const rateLabel = (r) => `${r === 1 ? "1.0" : r}×`;

// 操作バーのアイコン（絵文字は環境によって色付きの四角になるので SVG にする）
const svg = (body) => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  play: svg('<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>'),
  pause: svg('<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" stroke="none"/>'),
  prev: svg('<path d="M18 5v14L8 12z" fill="currentColor" stroke="none"/><path d="M6 5v14"/>'),
  next: svg('<path d="M6 5v14l10-7z" fill="currentColor" stroke="none"/><path d="M18 5v14"/>'),
  repeat: svg('<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>'),
  repeatOne: svg('<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/><path d="M11 10h1.5v5" stroke-width="1.8"/>'),
  shuffle: svg('<path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/>'),
  vol: svg('<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a8.5 8.5 0 0 1 0 12"/>'),
  volLow: svg('<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7"/>'),
  mute: svg('<path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6"/>'),
  list: svg('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" stroke-width="3"/>'),
  full: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
};
const setIcon = (btn, name) => {
  if (btn.dataset.icon !== name) {
    btn.innerHTML = ICONS[name];
    btn.dataset.icon = name;
  }
};

export class VideoPane {
  /**
   * @param {HTMLElement} root
   * @param {{layout: import("../layout.js").Layout, onTitle: () => void}} ctx
   */
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    // 設定は画面ごとに持ち、変えたら種類ごとの既定値として保存する（U-13）
    this.s = { ...settings.video };
    /** 動画を2つ並べたとき、操作対象でない側は音を止める（M-12）。設定には残さない */
    this.silenced = false;
    /** メディアキーを受け持つ画面か（U-14） */
    this.mediaOwner = false;
    this.unsilencedAt = 0;
    const q = (id) => root.querySelector(`[data-id="${id}"]`);
    this.q = q;
    this.video = q("video");
    this.toast = makeToast(q("toast"));

    this.playlist = new Playlist();
    this.playlist.repeat = this.s.repeat;
    this.playlist.shuffle = this.s.shuffle;
    /** @type {string|null} */
    this.objectUrl = null;
    this.failStreak = 0;
    this.judgeFrom = null; // 再生判定の起点（currentTime）
    this.seeking = false;
    this.lastSeekSet = 0;
    this.noteTimer = 0;
    this.idleTimer = 0;
    this.clickTimer = 0;
    this.dragIndex = -1;

    this.initControls();
    this.initVideoEvents();
    this.initList();
    this.initPointer();
    this.applyVolume();
    this.syncControls();
    this.renderList();
  }

  // ---- 操作バー ----

  initControls() {
    const q = this.q;
    for (const [id, icon] of [["btnStop", "stop"], ["btnPrev", "prev"], ["btnNext", "next"], ["btnShuffle", "shuffle"], ["btnList", "list"], ["btnFull", "full"]]) {
      setIcon(q(id), icon);
    }
    const sel = q("selRate");
    for (const r of VIDEO_RATES) sel.add(new Option(rateLabel(r), String(r)));
    sel.onchange = () => this.setRate(Number(sel.value));

    q("btnPlay").onclick = () => this.togglePlay();
    q("btnStop").onclick = () => this.stop();
    q("btnPrev").onclick = () => this.prev();
    q("btnNext").onclick = () => this.next();
    q("btnRepeat").onclick = () => this.cycleRepeat();
    q("btnShuffle").onclick = () => this.toggleShuffle();
    q("btnMute").onclick = () => {
      // 音を止めていた画面のボタンを押したときは、クリックで音がこちらに移るだけにする（ミュートにしない）
      if (performance.now() - this.unsilencedAt < 600) return;
      this.toggleMute();
    };
    q("btnFull").onclick = () => this.toggleFullscreen();
    q("btnList").onclick = () => this.toggleList();
    q("plClose").onclick = () => this.toggleList(false);
    q("plClear").onclick = () => this.clear();
    q("bigPlay").onclick = () => this.play();
    q("btnOpen").onclick = () => this.pickFiles();
    q("btnFolder").onclick = () => this.pickFolder();

    q("fileInput").accept = MEDIA_ACCEPT_ATTR;
    q("fileInput").onchange = (e) => {
      this.addFiles([...e.target.files]);
      e.target.value = "";
    };
    q("folderInput").onchange = (e) => {
      // webkitdirectory はサブフォルダも含むので、直下だけに絞る（要件 F-07）
      const files = [...e.target.files].filter((f) => (f.webkitRelativePath.match(/\//g) || []).length === 1);
      this.addFiles(files);
      e.target.value = "";
    };

    // 音量: 動かしている間は反映だけ、離したら保存
    const vol = q("vol");
    vol.addEventListener("input", () => {
      this.s.volume = Number(vol.value) / 100;
      if (this.s.muted && this.s.volume > 0) this.s.muted = false;
      this.applyVolume();
    });
    vol.addEventListener("change", () => this.save());

    // シークバー（V-02）
    const bar = q("seekBar");
    bar.addEventListener("input", () => {
      this.seeking = true;
      const t = this.barTime();
      q("timeCur").textContent = formatTime(t);
      const now = performance.now();
      if (now - this.lastSeekSet > 200) {
        this.lastSeekSet = now;
        this.seekTo(t);
      }
    });
    bar.addEventListener("change", () => {
      this.seekTo(this.barTime());
      this.seeking = false;
    });
    const seek = q("seek");
    const tip = q("seekTip");
    seek.addEventListener("mousemove", (e) => {
      const d = this.video.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      const r = bar.getBoundingClientRect();
      const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      tip.textContent = formatTime(f * d);
      tip.style.left = `${f * 100}%`;
      tip.hidden = false;
    });
    seek.addEventListener("mouseleave", () => { tip.hidden = true; });
  }

  barTime() {
    const d = this.video.duration;
    return Number.isFinite(d) ? (Number(this.q("seekBar").value) / 1000) * d : 0;
  }

  seekTo(t) {
    if (!this.video.src || !Number.isFinite(this.video.duration)) return;
    this.video.currentTime = Math.min(Math.max(0, t), this.video.duration);
  }

  syncControls() {
    const q = this.q;
    const v = this.video;
    const has = this.playlist.length > 0;
    const playing = !!v.src && !v.paused && !v.ended;
    setIcon(q("btnPlay"), playing ? "pause" : "play");
    q("btnPlay").setAttribute("aria-label", playing ? "一時停止" : "再生");
    for (const id of ["btnPlay", "btnStop", "btnPrev", "btnNext"]) q(id).disabled = !has;
    q("seekBar").disabled = !v.src;
    q("selRate").value = String(this.s.rate);

    const rep = this.s.repeat;
    const rb = q("btnRepeat");
    setIcon(rb, rep === "one" ? "repeatOne" : "repeat");
    rb.classList.toggle("mode-off", rep === "none");
    rb.classList.toggle("on", rep !== "none");
    rb.title = `繰り返し: ${{ none: "なし", all: "全体", one: "1曲" }[rep]} (R)`;
    const sb = q("btnShuffle");
    sb.classList.toggle("mode-off", !this.s.shuffle);
    sb.classList.toggle("on", this.s.shuffle);
    sb.title = `ランダム: ${this.s.shuffle ? "オン" : "オフ"} (S)`;
    q("btnList").classList.toggle("on", this.s.listOpen);
    q("playlist").hidden = !this.s.listOpen;
    q("empty").hidden = has;

    const cur = this.playlist.current;
    const i = cur ? this.playlist.indexOf(cur.id) : -1;
    q("nowName").textContent = cur ? `${cur.name}  (${i + 1} / ${this.playlist.length})` : "";
    q("nowName").title = cur ? cur.name : "";
    if (this.mediaOwner && "mediaSession" in navigator) {
      navigator.mediaSession.playbackState = !v.src ? "none" : playing ? "playing" : "paused";
    }
    this.ctx.onTitle();
  }

  applyVolume() {
    const v = this.video;
    v.volume = this.s.volume;
    v.muted = this.s.muted || this.silenced;
    this.q("vol").value = String(Math.round((this.s.muted ? 0 : this.s.volume) * 100));
    const b = this.q("btnMute");
    b.classList.toggle("silenced", this.silenced && !this.s.muted);
    b.title = this.silenced && !this.s.muted ? "もう片方の動画の音を出しています（クリックでこちらに切り替え）" : "ミュート (M)";
    setIcon(b, this.s.muted || this.silenced || this.s.volume === 0 ? "mute" : this.s.volume < 0.5 ? "volLow" : "vol");
    b.setAttribute("aria-label", this.s.muted ? "ミュート解除" : "ミュート");
  }

  // ---- 再生 ----

  initVideoEvents() {
    const v = this.video;
    v.addEventListener("loadedmetadata", () => {
      const cur = this.playlist.current;
      if (!cur) return;
      cur.duration = v.duration;
      this.updateItem(cur);
      this.q("timeDur").textContent = formatTime(v.duration);
      // 映像がないとき（音声ファイル・映像が未対応）は名前と音符を出す
      const noVideo = v.videoWidth === 0;
      this.q("audioView").hidden = !noVideo;
      this.q("audioName").textContent = cur.name;
    });
    v.addEventListener("error", () => this.onError());
    v.addEventListener("playing", () => {
      this.failStreak = 0;
      this.q("bigPlay").hidden = true;
      if (this.judgeFrom === null) this.judgeFrom = v.currentTime;
      this.syncControls();
      this.pokeIdle();
    });
    v.addEventListener("pause", () => {
      this.syncControls();
      this.pokeIdle();
    });
    v.addEventListener("ended", () => this.onEnded());
    v.addEventListener("timeupdate", () => {
      if (!this.seeking) {
        const d = v.duration;
        this.q("seekBar").value = Number.isFinite(d) && d > 0 ? String(Math.round((v.currentTime / d) * 1000)) : "0";
        this.q("timeCur").textContent = formatTime(v.currentTime);
      }
      this.maybeJudge();
    });
    v.addEventListener("ratechange", () => {
      // src を変えると速度が戻るので、設定と違えば直す
      if (v.playbackRate !== this.s.rate) v.playbackRate = this.s.rate;
    });
  }

  /** 再生位置が少し進んだら、映像と音声が出ているかを判定する（設計 4.5 の 6） */
  maybeJudge() {
    const cur = this.playlist.current;
    const v = this.video;
    if (!cur || this.judgeFrom === null || cur.status !== "unknown") return;
    if (v.currentTime - this.judgeFrom < JUDGE_AFTER && !v.ended) return;
    cur.status = judge(v, cur.name);
    this.updateItem(cur);
    if (cur.status !== "ok") this.showNote(STATUS_TEXT[cur.status]);
  }

  showNote(text) {
    const n = this.q("note");
    clearTimeout(this.noteTimer);
    n.textContent = text;
    n.hidden = false;
    this.noteTimer = setTimeout(() => { n.hidden = true; }, 6000);
  }

  /** 項目を読み込んで（必要なら）再生する */
  load(item, { autoplay = true } = {}) {
    const v = this.video;
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    clearTimeout(this.noteTimer);
    this.q("note").hidden = true;
    this.q("message").hidden = true;
    this.q("bigPlay").hidden = true;
    if (!item) {
      v.removeAttribute("src");
      v.load();
      this.q("audioView").hidden = true;
      this.q("timeCur").textContent = "0:00";
      this.q("timeDur").textContent = "0:00";
      this.q("seekBar").value = "0";
      this.syncControls();
      this.renderList();
      return;
    }
    this.objectUrl = URL.createObjectURL(item.file);
    this.judgeFrom = null;
    v.src = this.objectUrl;
    v.playbackRate = this.s.rate;
    v.defaultPlaybackRate = this.s.rate;
    v.preservesPitch = true;
    v.loop = this.s.repeat === "one";
    this.q("audioView").hidden = !isAudioName(item.name);
    this.q("audioName").textContent = item.name;
    this.q("timeCur").textContent = "0:00";
    this.q("timeDur").textContent = "0:00";
    this.q("seekBar").value = "0";
    if (autoplay) this.play();
    this.updateMediaMetadata(item);
    this.syncControls();
    this.renderList();
    this.scrollToCurrent();
  }

  play() {
    const v = this.video;
    if (!v.src) {
      const first = this.playlist.current || this.playlist.first();
      if (first) this.load(first);
      return;
    }
    v.play().catch((err) => {
      // 音の出る自動再生をブラウザが止めたとき（設計 4.5）は、クリックで再生してもらう
      if (err?.name === "NotAllowedError") this.q("bigPlay").hidden = false;
    });
  }

  togglePlay() {
    const v = this.video;
    if (!v.src) return this.play();
    if (v.paused || v.ended) this.play();
    else v.pause();
  }

  stop() {
    const v = this.video;
    if (!v.src) return;
    v.pause();
    v.currentTime = 0;
    this.syncControls();
  }

  prev() {
    if (!this.playlist.length) return;
    const v = this.video;
    if (v.src && v.currentTime > PREV_RESTART) {
      v.currentTime = 0;
      if (v.paused) this.play();
      return;
    }
    this.load(this.playlist.prev());
  }

  next() {
    if (!this.playlist.length) return;
    this.load(this.playlist.next({ auto: false }));
  }

  onEnded() {
    // 1曲リピートは video.loop が繰り返すので、ここには来ない
    const n = this.playlist.next({ auto: true });
    if (n) this.load(n);
    else this.syncControls(); // 繰り返しなしで最後まで再生した
  }

  onError() {
    const cur = this.playlist.current;
    if (!cur || !this.video.getAttribute("src")) return;
    cur.status = "error";
    this.updateItem(cur);
    this.failStreak++;
    if (this.failStreak >= this.playlist.length) {
      this.failStreak = 0;
      this.load(null);
      this.showMessage("再生できるファイルがありません");
      return;
    }
    this.toast(`再生できません: ${cur.name}`, 2500);
    const n = this.playlist.next({ auto: this.s.repeat !== "one" });
    if (n) this.load(n);
    else {
      this.syncControls();
      this.showMessage(`${cur.name}\n再生できません`);
    }
  }

  showMessage(text) {
    const m = this.q("message");
    m.hidden = !text;
    m.textContent = text || "";
  }

  // ---- 速度・音量・繰り返し・ランダム ----

  setRate(r) {
    if (!VIDEO_RATES.includes(r)) return;
    this.s.rate = r;
    this.save();
    this.video.defaultPlaybackRate = r;
    this.video.playbackRate = r;
    this.syncControls();
    this.toast(`速度 ${rateLabel(r)}`);
  }

  stepRate(dir) {
    const i = VIDEO_RATES.indexOf(this.s.rate);
    const j = Math.min(VIDEO_RATES.length - 1, Math.max(0, i + dir));
    this.setRate(VIDEO_RATES[j]);
  }

  stepVolume(delta) {
    this.s.muted = false;
    this.s.volume = Math.round(Math.min(1, Math.max(0, this.s.volume + delta)) * 100) / 100;
    this.save();
    this.applyVolume();
    this.toast(`音量 ${Math.round(this.s.volume * 100)}%`, 800);
  }

  toggleMute() {
    if (this.s.muted || this.s.volume === 0) {
      this.s.muted = false;
      if (this.s.volume === 0) this.s.volume = 0.5;
    } else {
      this.s.muted = true;
    }
    this.save();
    this.applyVolume();
    this.toast(this.s.muted ? "ミュート" : "ミュート解除", 800);
  }

  setRepeat(mode) {
    this.s.repeat = mode;
    this.playlist.setRepeat(mode);
    this.video.loop = mode === "one";
    this.save();
    this.syncControls();
  }

  cycleRepeat() {
    const next = { none: "all", all: "one", one: "none" }[this.s.repeat];
    this.setRepeat(next);
    this.toast(`繰り返し: ${{ none: "なし", all: "全体", one: "1曲" }[next]}`);
  }

  setShuffle(on) {
    this.s.shuffle = on;
    this.playlist.setShuffle(on);
    this.save();
    this.syncControls();
  }

  toggleShuffle() {
    this.setShuffle(!this.s.shuffle);
    this.toast(`ランダム: ${this.s.shuffle ? "オン" : "オフ"}`);
  }

  // ---- ファイルの追加（要件 F-05: 末尾に追加） ----

  /** @param {{name:string, file:File}[]} entries */
  add(entries) {
    const media = entries.filter((e) => isMediaName(e.name));
    if (!media.length) return;
    const wasEmpty = !this.video.getAttribute("src");
    this.playlist.add(media);
    this.toast(`${media.length} 件を追加しました（全 ${this.playlist.length} 件）`);
    this.renderList();
    this.syncControls();
    // 何も再生していなければ、追加した先頭から再生する
    if (wasEmpty) {
      const target = this.playlist.shuffle ? this.playlist.first() : this.playlist.select(this.playlist.items[this.playlist.length - media.length].id);
      this.load(target);
    }
  }

  addFiles(files) {
    const entries = sortEntries(files.filter((f) => isMediaName(f.name)).map((f) => ({ name: f.name, file: f })), "name");
    if (!entries.length) {
      this.toast("動画・音声ファイルがありません");
      return;
    }
    this.add(entries);
  }

  async pickFiles() {
    if ("showOpenFilePicker" in window) {
      try {
        const handles = await window.showOpenFilePicker({
          id: "duoview-video",
          multiple: true,
          types: [{ description: "動画・音声", accept: MEDIA_ACCEPT }],
          excludeAcceptAllOption: false,
        });
        this.addFiles(await Promise.all(handles.map((h) => h.getFile())));
      } catch (err) {
        if (err?.name !== "AbortError") this.q("fileInput").click();
      }
    } else {
      this.q("fileInput").click();
    }
  }

  async pickFolder() {
    if ("showDirectoryPicker" in window) {
      try {
        const dir = await window.showDirectoryPicker({ id: "duoview-video", mode: "read" });
        this.toast("フォルダを読み込んでいます…", 60000);
        const entries = (await scanHandle(dir)).filter((e) => isMediaName(e.name));
        if (!entries.length) {
          this.toast("このフォルダに動画・音声ファイルがありません");
          return;
        }
        this.add(sortEntries(entries, "name"));
      } catch (err) {
        if (err?.name !== "AbortError") this.toast(`フォルダを開けませんでした: ${err.message}`);
      }
    } else {
      this.q("folderInput").click();
    }
  }

  clear() {
    if (!this.playlist.length) return;
    this.playlist.clear();
    this.load(null);
    this.showMessage(null);
    this.toast("一覧を消去しました");
  }

  removeItem(id) {
    const { removedCurrent, next } = this.playlist.remove(id);
    if (removedCurrent) {
      const wasPlaying = !this.video.paused;
      if (next) this.load(next, { autoplay: wasPlaying });
      else this.load(null);
    } else {
      this.renderList();
      this.syncControls();
    }
  }

  // ---- 一覧パネル ----

  toggleList(open = !this.s.listOpen) {
    this.s.listOpen = open;
    this.save();
    this.syncControls();
    if (open) this.scrollToCurrent();
  }

  initList() {
    const ol = this.q("plItems");
    ol.addEventListener("click", (e) => {
      const li = e.target.closest("li[data-item]");
      if (!li) return;
      const id = Number(li.dataset.item);
      if (e.target.closest(".del")) {
        this.removeItem(id);
        return;
      }
      const it = this.playlist.select(id);
      if (it) this.load(it);
    });
    ol.addEventListener("contextmenu", (e) => {
      const li = e.target.closest("li[data-item]");
      if (!li) return;
      e.preventDefault();
      e.stopPropagation();
      const id = Number(li.dataset.item);
      showMenu(e.clientX, e.clientY, [
        { label: "再生", act: () => { const it = this.playlist.select(id); if (it) this.load(it); } },
        { label: "一覧から外す", key: "Delete", act: () => this.removeItem(id) },
        "-",
        { label: "一覧をすべて消去", act: () => this.clear() },
      ]);
    });
    ol.addEventListener("keydown", (e) => {
      const li = e.target.closest("li[data-item]");
      if (!li) return;
      if (e.key === "Delete") {
        e.preventDefault();
        e.stopPropagation();
        const nextLi = li.nextElementSibling || li.previousElementSibling;
        this.removeItem(Number(li.dataset.item));
        if (nextLi) ol.querySelector(`li[data-item="${nextLi.dataset.item}"]`)?.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const it = this.playlist.select(Number(li.dataset.item));
        if (it) this.load(it);
      }
    });

    // ドラッグで並べ替え（PL-04）。ファイルのドロップと区別するため、独自の種類を使う
    const TYPE = "application/x-duoview-item";
    const clearMarks = () => ol.querySelectorAll(".drop-before, .drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
    ol.addEventListener("dragstart", (e) => {
      const li = e.target.closest("li[data-item]");
      if (!li) return;
      this.dragIndex = this.playlist.indexOf(Number(li.dataset.item));
      e.dataTransfer.setData(TYPE, String(this.dragIndex));
      e.dataTransfer.effectAllowed = "move";
      li.classList.add("dragging");
    });
    ol.addEventListener("dragover", (e) => {
      if (!e.dataTransfer.types.includes(TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      const li = e.target.closest("li[data-item]");
      clearMarks();
      if (!li) return;
      const r = li.getBoundingClientRect();
      li.classList.add(e.clientY < r.top + r.height / 2 ? "drop-before" : "drop-after");
    });
    ol.addEventListener("dragleave", (e) => {
      if (!ol.contains(e.relatedTarget)) clearMarks();
    });
    ol.addEventListener("drop", (e) => {
      if (!e.dataTransfer.types.includes(TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      const li = e.target.closest("li[data-item]");
      const from = this.dragIndex;
      clearMarks();
      if (from < 0) return;
      let to = this.playlist.length - 1;
      if (li) {
        const r = li.getBoundingClientRect();
        const target = this.playlist.indexOf(Number(li.dataset.item));
        to = e.clientY < r.top + r.height / 2 ? target : target + 1;
        if (to > from) to--;
      }
      this.playlist.move(from, to);
      this.renderList();
      this.syncControls();
    });
    ol.addEventListener("dragend", () => {
      this.dragIndex = -1;
      clearMarks();
      ol.querySelectorAll(".dragging").forEach((x) => x.classList.remove("dragging"));
    });
  }

  renderList() {
    const ol = this.q("plItems");
    const pl = this.playlist;
    this.q("plCount").textContent = pl.length ? `一覧（${pl.length} 件）` : "一覧";
    this.q("plClear").disabled = !pl.length;
    ol.innerHTML = "";
    if (!pl.length) {
      const li = document.createElement("li");
      li.className = "pl-empty";
      li.textContent = "動画・音声をドロップすると、ここに追加されます";
      ol.append(li);
      return;
    }
    const frag = document.createDocumentFragment();
    pl.items.forEach((it, i) => {
      const li = document.createElement("li");
      li.dataset.item = String(it.id);
      li.draggable = true;
      li.tabIndex = 0;
      li.innerHTML = '<span class="no"></span><span class="mk"></span><span class="nm"></span><span class="du"></span><button type="button" class="del" aria-label="一覧から外す" title="一覧から外す">×</button>';
      li.querySelector(".no").textContent = String(i + 1);
      li.querySelector(".nm").textContent = it.name;
      li.title = it.name;
      this.fillItem(li, it);
      frag.append(li);
    });
    ol.append(frag);
  }

  fillItem(li, it) {
    li.classList.toggle("current", it.id === this.playlist.currentId);
    li.querySelector(".du").textContent = it.duration ? formatTime(it.duration) : "";
    const mk = li.querySelector(".mk");
    mk.className = "mk";
    mk.textContent = "";
    if (it.status === "error") {
      mk.textContent = "✕";
      mk.classList.add("error");
    } else if (it.status === "videoOnly" || it.status === "audioOnly") {
      mk.textContent = "⚠";
      mk.classList.add("warn");
    }
    mk.title = STATUS_TEXT[it.status] || "";
  }

  updateItem(it) {
    const li = this.q("plItems").querySelector(`li[data-item="${it.id}"]`);
    if (li) this.fillItem(li, it);
  }

  scrollToCurrent() {
    const id = this.playlist.currentId;
    if (id === null || this.q("playlist").hidden) return;
    this.q("plItems").querySelector(`li[data-item="${id}"]`)?.scrollIntoView({ block: "nearest" });
  }

  // ---- マウス・全画面・UI の自動非表示 ----

  initPointer() {
    const vbox = this.q("vbox");
    // クリックで再生 / 一時停止、ダブルクリックで動画側だけ全画面（クリックは少し待ってから）
    vbox.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      if (!this.video.getAttribute("src")) return;
      clearTimeout(this.clickTimer);
      this.clickTimer = setTimeout(() => this.togglePlay(), 230);
    });
    vbox.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      clearTimeout(this.clickTimer);
      this.toggleFullscreen();
    });
    vbox.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, this.menuItems());
    });
    vbox.addEventListener("wheel", (e) => {
      // ホイールで音量（Media Player と同じ）
      if (!e.deltaY) return;
      e.preventDefault();
      this.stepVolume(e.deltaY < 0 ? 0.05 : -0.05);
    }, { passive: false });
    this.root.addEventListener("mousemove", () => this.pokeIdle());
    this.root.addEventListener("mouseleave", () => this.pokeIdle(true));
  }

  /** 全画面で再生中は、マウスを動かさなければ操作バーを隠す（V-08）。通常表示では隠さない */
  pokeIdle(soon = false) {
    this.root.classList.remove("idle");
    this.root.classList.add("ui-shown");
    clearTimeout(this.idleTimer);
    if (!this.root.classList.contains("overlay")) return;
    this.idleTimer = setTimeout(() => {
      const v = this.video;
      if (v.paused || v.ended) return;
      if (this.q("controls").matches(":hover") || this.root.querySelector(".toolbar").matches(":hover")) return this.pokeIdle();
      if (document.activeElement?.tagName === "SELECT" && this.root.contains(document.activeElement)) return this.pokeIdle();
      this.root.classList.add("idle");
      this.root.classList.remove("ui-shown");
    }, soon ? 600 : IDLE_MS);
  }

  toggleFullscreen() {
    this.ctx.layout.togglePaneFullscreen(this);
  }

  onFullscreen(kind) {
    this.root.classList.toggle("overlay", kind === "self" || kind === "all");
    this.pokeIdle();
  }

  // ---- Media Session（V-09） ----

  /** メディアキーをこの画面で受け持つ（main.js が決める） */
  claimMediaSession() {
    this.mediaOwner = true;
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action, fn) => {
      try { ms.setActionHandler(action, fn); } catch { /* 対応していない操作 */ }
    };
    set("play", () => this.play());
    set("pause", () => this.video.pause());
    set("stop", () => this.stop());
    set("previoustrack", () => this.prev());
    set("nexttrack", () => this.next());
    set("seekbackward", (d) => this.seekTo(this.video.currentTime - (d.seekOffset || SEEK_STEP)));
    set("seekforward", (d) => this.seekTo(this.video.currentTime + (d.seekOffset || SEEK_STEP)));
    const cur = this.playlist.current;
    if (cur) this.updateMediaMetadata(cur);
    else ms.metadata = null;
    this.syncControls();
  }

  updateMediaMetadata(item) {
    if (!this.mediaOwner || !("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: item.name, artist: "DuoView" });
  }

  // ---- キー操作（要件5章） ----

  /** @returns {boolean} 処理したら true */
  handleKey(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    const v = this.video;
    if (ctrl && (k === "p" || k === "P")) this.togglePlay();
    else if (ctrl && (k === "b" || k === "B")) this.prev();
    else if (ctrl && (k === "f" || k === "F")) this.next();
    else if (ctrl) return false;
    else if (k === " " || k === "Spacebar") this.togglePlay();
    else if (k === "ArrowLeft") this.seekTo(v.currentTime - (e.shiftKey ? SEEK_FINE : SEEK_STEP));
    else if (k === "ArrowRight") this.seekTo(v.currentTime + (e.shiftKey ? SEEK_FINE : SEEK_STEP));
    else if (k === "PageUp") this.prev();
    else if (k === "PageDown") this.next();
    else if (k === "ArrowUp") this.stepVolume(0.05);
    else if (k === "ArrowDown") this.stepVolume(-0.05);
    else if (k === "m" || k === "M") this.toggleMute();
    else if (k === "+" || k === "=" || k === ";" || e.code === "NumpadAdd") this.stepRate(1);
    else if (k === "-" || e.code === "NumpadSubtract") this.stepRate(-1);
    else if (k === "l" || k === "L") this.toggleList();
    else if (k === "r" || k === "R") this.cycleRepeat();
    else if (k === "s" || k === "S") this.toggleShuffle();
    else if (k === "Home") this.seekTo(0);
    else if (k === "End") this.seekTo(v.duration - 0.05);
    else if (k === "Escape") {
      // 重ねて表示している一覧パネルを閉じる
      if (this.root.classList.contains("narrow") && this.s.listOpen) this.toggleList(false);
      else return false;
    } else return false;
    this.pokeIdle();
    return true;
  }

  // ---- 右クリックメニュー ----

  menuItems() {
    const has = this.playlist.length > 0;
    const v = this.video;
    const playing = !!v.src && !v.paused && !v.ended;
    const L = this.ctx.layout;
    const items = [
      { label: playing ? "一時停止" : "再生", key: "Space", act: () => this.togglePlay(), off: !has },
      { label: "停止", act: () => this.stop(), off: !v.src },
      { label: "前", key: "PageUp", act: () => this.prev(), off: !has },
      { label: "次", key: "PageDown", act: () => this.next(), off: !has },
      { head: "再生速度" },
    ];
    for (const r of VIDEO_RATES) items.push({ label: rateLabel(r), check: this.s.rate === r, act: () => this.setRate(r) });
    items.push({ head: "繰り返し" });
    for (const [id, label] of [["none", "なし"], ["all", "全体リピート"], ["one", "1曲リピート"]]) {
      items.push({ label, check: this.s.repeat === id, act: () => this.setRepeat(id) });
    }
    items.push({ label: "ランダム", key: "S", check: this.s.shuffle, act: () => this.toggleShuffle() });
    items.push("-");
    items.push({ label: "ミュート", key: "M", check: this.s.muted, act: () => this.toggleMute() });
    items.push({ label: "一覧", key: "L", check: this.s.listOpen, act: () => this.toggleList() });
    items.push({ label: "この画面だけ全画面", key: "ダブルクリック", check: this.root.classList.contains("pane-full"), act: () => this.toggleFullscreen() });
    items.push(...L.menuItems(this));
    items.push("-");
    items.push({ label: "ファイルを追加…", key: "Ctrl+O", act: () => this.pickFiles() });
    items.push({ label: "フォルダを追加…", key: "Ctrl+Shift+O", act: () => this.pickFolder() });
    items.push({ label: "一覧をすべて消去", act: () => this.clear(), off: !has });
    return items;
  }

  title() {
    const cur = this.playlist.current;
    if (!cur) return "";
    return `${cur.name}  (${this.playlist.indexOf(cur.id) + 1} / ${this.playlist.length})`;
  }

  // ---- Layout から ----

  /** 畳んでも再生は続ける（要件 L-05） */
  onCollapse() {}

  onActive() {}

  /** 音を止める・戻す（M-12） */
  setSilenced(on) {
    if (this.silenced === on) return;
    this.silenced = on;
    if (!on) this.unsilencedAt = performance.now();
    this.applyVolume();
  }

  save() {
    Object.assign(settings.video, this.s);
    saveSettings();
  }

  /** ×で閉じたとき（M-03）: 再生を止め、プレイリストを消す */
  destroy() {
    clearTimeout(this.noteTimer);
    clearTimeout(this.idleTimer);
    clearTimeout(this.clickTimer);
    this.video.pause();
    this.playlist.clear();
    this.load(null);
    this.mediaOwner = false;
  }
}
