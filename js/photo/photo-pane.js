// 写真側（要件 3.3）。SimpleView Web 版の app.js を、渡された領域の中だけで動く部品にしたもの。
// 画像はブラウザの中だけで扱い、どこにも送信・保存しない。フォルダの参照も保存しない（閉じると一覧は空）。

import { ACCEPT, ImageCache, isImageName, scanDirectoryHandle, sortEntries } from "./loader.js";
import { readExif } from "./exif.js";
import { Viewer, WHEEL_STEP } from "./viewer.js";
import { EFFECTS, SPEEDS, SlideshowStage, TransitionPicker, speedMs, transitionMs } from "./slideshow.js";
import { saveSettings, settings } from "../settings.js";
import { formatBytes, makeToast, showMenu } from "../ui.js";

export class PhotoPane {
  /**
   * @param {HTMLElement} root
   * @param {{layout: import("../layout.js").Layout, onTitle: () => void}} ctx
   */
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    // 設定は画面ごとに持ち、変えたら種類ごとの既定値として保存する（U-13）
    this.s = { ...settings.photo };
    const q = (id) => root.querySelector(`[data-id="${id}"]`);
    this.q = q;
    this.stage = q("stage");

    /** @type {{name:string, file:File, handle?:FileSystemFileHandle}[]} */
    this.list = [];
    this.index = -1;
    this.current = null;
    this.currentError = null;
    this.showToken = 0;
    this.pendingFileHandle = null;
    this.cache = new ImageCache(2);
    this.viewer = new Viewer(q("viewer"), q("mainImg"), () => this.updateStatus());
    this.ssStage = new SlideshowStage(q("slideshow"));
    this.picker = new TransitionPicker();
    this.ss = { on: false, paused: false, timer: 0, skipped: 0 };
    this.exifCache = new WeakMap();
    this.toast = makeToast(q("toast"));
    this.uiTimer = 0;
    this.wheelLock = 0;

    this.initControls();
    this.initPointer();
    this.syncControls();
  }

  // ---- 選択肢・ボタン ----

  initControls() {
    const q = this.q;
    const fill = (sel, items) => {
      sel.innerHTML = "";
      for (const it of items) sel.add(new Option(it.label, it.id));
    };
    for (const id of ["selSpeed", "ssSpeed"]) fill(q(id), SPEEDS);
    for (const id of ["selEffect", "ssEffect"]) fill(q(id), EFFECTS);

    q("selSpeed").onchange = q("ssSpeed").onchange = (e) => this.setSpeed(e.target.value);
    q("selEffect").onchange = q("ssEffect").onchange = (e) => this.setEffect(e.target.value);
    q("selSize").onchange = q("ssSize").onchange = (e) => this.setUpscale(e.target.value === "yes");
    q("selBg").onchange = (e) => {
      this.s.bg = e.target.value;
      this.save();
      this.syncControls();
    };
    q("selSort").onchange = (e) => this.setSort(e.target.value);

    q("btnOpen").onclick = () => this.pickFiles();
    q("btnFolder").onclick = () => this.pickFolder();
    q("btnGrant").onclick = () => this.pickFolder(this.pendingFileHandle || undefined);
    q("btnGrantClose").onclick = () => this.hideFolderPrompt();
    q("fileInput").onchange = (e) => {
      this.openFiles([...e.target.files]);
      e.target.value = "";
    };
    q("folderInput").onchange = (e) => {
      // webkitdirectory はサブフォルダも含むので、直下だけに絞る
      const files = [...e.target.files].filter((f) => (f.webkitRelativePath.match(/\//g) || []).length === 1);
      this.hideFolderPrompt();
      this.setList(files.map((f) => ({ name: f.name, file: f })));
      e.target.value = "";
    };

    q("btnSlideshow").onclick = () => this.startSlideshow();
    q("ssExit").onclick = () => this.stopSlideshow();
    q("ssPause").onclick = () => this.togglePause();
    q("ssPrev").onclick = () => this.go(-1);
    q("ssNext").onclick = () => this.go(1);
    q("ssFull").onclick = () => this.toggleFullscreen();
    q("btnFull").onclick = () => this.toggleFullscreen();
    q("btnPrev").onclick = () => this.go(-1);
    q("btnNext").onclick = () => this.go(1);
    q("edgePrev").onclick = () => this.go(-1);
    q("edgeNext").onclick = () => this.go(1);
    q("btnFit").onclick = () => this.viewer.setFit();
    q("btnActual").onclick = () => this.viewer.setActual();
    q("btnRotL").onclick = () => this.viewer.rotate(-90);
    q("btnRotR").onclick = () => this.viewer.rotate(90);
    q("btnInfo").onclick = () => this.toggleInfo();
  }

  syncControls() {
    const q = this.q;
    const s = this.s;
    for (const id of ["selSpeed", "ssSpeed"]) q(id).value = s.speed;
    for (const id of ["selEffect", "ssEffect"]) q(id).value = s.effect;
    for (const id of ["selSize", "ssSize"]) q(id).value = s.upscale ? "yes" : "no";
    q("selSort").value = s.sort;
    q("selBg").value = s.bg;
    this.root.dataset.bg = s.bg;
    this.ssStage.setUpscale(s.upscale);
    q("ssPause").textContent = this.ss.paused ? "▶" : "❚❚";
    q("ssPause").setAttribute("aria-label", this.ss.paused ? "再開" : "一時停止");
    q("btnInfo").classList.toggle("on", !q("infoPanel").hidden);
    const has = this.list.length > 0;
    for (const id of ["btnPrev", "btnNext", "btnSlideshow"]) q(id).disabled = !has;
    for (const id of ["btnFit", "btnActual", "btnRotL", "btnRotR"]) q(id).disabled = !this.current;
    for (const id of ["edgePrev", "edgeNext"]) q(id).classList.toggle("visible", this.list.length > 1);
  }

  setSpeed(id) {
    this.s.speed = id;
    this.save();
    this.syncControls();
  }

  setEffect(id) {
    this.s.effect = id;
    this.save();
    this.syncControls();
  }

  setUpscale(v) {
    this.s.upscale = v;
    this.save();
    this.syncControls();
  }

  setSort(order) {
    this.s.sort = order;
    this.save();
    if (this.list.length) {
      const cur = this.list[this.index];
      sortEntries(this.list, order);
      this.index = this.list.indexOf(cur);
      this.updateStatus();
      this.cache.around(this.list, this.index);
    }
    this.syncControls();
  }

  stepSpeed(dir) {
    // + で速く、- で遅く
    const i = SPEEDS.findIndex((x) => x.id === this.s.speed);
    const j = Math.min(SPEEDS.length - 1, Math.max(0, i - dir));
    this.setSpeed(SPEEDS[j].id);
    this.toast(`速度: ${SPEEDS[j].label}`);
  }

  // ---- 一覧を開く ----

  setList(entries, start) {
    this.cache.clear();
    this.list = sortEntries(entries.filter((e) => isImageName(e.name)), this.s.sort);
    if (!this.list.length) {
      this.index = -1;
      this.current = null;
      this.viewer.clear();
      this.showMessage(null);
      this.q("empty").hidden = false;
      this.toast("表示できる画像がありません");
      this.syncControls();
      this.ctx.onTitle();
      return;
    }
    let i = 0;
    if (start) {
      const byName = typeof start === "string";
      i = this.list.findIndex((e) => (byName ? e.name === start : e === start));
      if (i < 0) i = 0;
    }
    this.q("empty").hidden = true;
    if (this.ss.on) this.stopSlideshow(false);
    this.show(i);
  }

  /**
   * main.js から（ドロップ・プログラムから開く）。files.js の振り分け結果を受け取る
   * @param {{images: any[], imageDir?: any, imageDirName?: string, singleImageHandle?: any}} c
   */
  openCollected(c) {
    if (!c.images.length) return;
    this.hideFolderPrompt();
    if (c.imageDir || c.imageDirName) {
      this.toast(`${c.imageDirName}（${c.images.length} 枚）`);
      this.setList(c.images);
      return;
    }
    this.setList(c.images, c.images[0]);
    if (c.images.length === 1 && "showDirectoryPicker" in window) {
      this.pendingFileHandle = c.singleImageHandle || null;
      this.q("folderPrompt").hidden = false;
    }
  }

  /** ファイルを開く。1枚だけなら、同じフォルダを開くための案内を出す */
  openFiles(files, handle = null) {
    const images = files.filter((f) => isImageName(f.name));
    if (!images.length) {
      this.toast("画像ファイルではありません");
      return;
    }
    this.openCollected({ images: images.map((f) => ({ name: f.name, file: f })), singleImageHandle: handle });
  }

  async openDirectory(dir, selectName = null) {
    this.hideFolderPrompt();
    this.toast("フォルダを読み込んでいます…", 60000);
    const entries = await scanDirectoryHandle(dir);
    this.toast(entries.length ? `${dir.name}（${entries.length} 枚）` : "");
    this.setList(entries, selectName);
  }

  hideFolderPrompt() {
    this.q("folderPrompt").hidden = true;
    this.pendingFileHandle = null;
  }

  async pickFiles() {
    if ("showOpenFilePicker" in window) {
      try {
        const handles = await window.showOpenFilePicker({
          id: "duoview-photo",
          multiple: true,
          types: [{ description: "画像", accept: ACCEPT }],
          excludeAcceptAllOption: false,
        });
        const files = await Promise.all(handles.map((h) => h.getFile()));
        this.openFiles(files, handles.length === 1 ? handles[0] : null);
      } catch (err) {
        if (err?.name !== "AbortError") this.q("fileInput").click();
      }
    } else {
      this.q("fileInput").click();
    }
  }

  async pickFolder(startIn) {
    if ("showDirectoryPicker" in window) {
      try {
        const opts = { id: "duoview-photo", mode: "read" };
        if (startIn) opts.startIn = startIn;
        const dir = await window.showDirectoryPicker(opts);
        const keep = startIn && this.list.length === 1 ? this.list[0].name : null;
        await this.openDirectory(dir, keep);
        if (keep && this.list[this.index]?.name !== keep) this.toast("選んだフォルダにこの画像が見つからなかったため、先頭から表示します");
      } catch (err) {
        if (err?.name !== "AbortError") this.toast(`フォルダを開けませんでした: ${err.message}`);
      }
    } else {
      this.q("folderInput").click();
    }
  }

  // ---- 表示 ----

  async show(i, opts = {}) {
    if (!this.list.length) return;
    const n = this.list.length;
    this.index = ((i % n) + n) % n;
    const entry = this.list[this.index];
    const token = ++this.showToken;
    this.updateStatus();
    this.cache.around(this.list, this.index);
    try {
      const loaded = await this.cache.get(entry);
      if (token !== this.showToken) return;
      this.current = loaded;
      this.currentError = null;
      this.showMessage(null);
      if (this.ss.on) await this.showSlide(loaded, opts.effect !== false);
      else this.viewer.show(loaded);
    } catch (err) {
      if (token !== this.showToken) return;
      this.current = null;
      this.currentError = err.message;
      if (this.ss.on) {
        // 読めない画像は飛ばす。スライドショーは止めない
        this.ss.skipped++;
        if (this.ss.skipped >= n) {
          this.stopSlideshow(false);
          this.showMessage("表示できる画像がありません");
          return;
        }
        this.show(this.index + (opts.dir || 1), opts);
        return;
      }
      this.viewer.clear();
      this.showMessage(`${entry.name}\n${err.message}`);
    }
    if (token === this.showToken) {
      this.ss.skipped = 0;
      this.updateStatus();
      this.updateInfo();
      this.syncControls();
    }
  }

  go(delta) {
    if (!this.list.length) return;
    if (this.ss.on) clearTimeout(this.ss.timer);
    this.show(this.index + delta, { dir: delta });
  }

  prev() { this.go(-1); }
  next() { this.go(1); }

  showMessage(text) {
    const m = this.q("message");
    m.hidden = !text;
    m.textContent = text || "";
  }

  /** タイトルバーに出す文字（操作対象のとき） */
  title() {
    const entry = this.list[this.index];
    return entry ? `${entry.name}  (${this.index + 1} / ${this.list.length})` : "";
  }

  updateStatus() {
    const q = this.q;
    const entry = this.list[this.index];
    if (!entry) {
      for (const id of ["stName", "stPos", "stRes", "stSize", "stZoom"]) q(id).textContent = "";
      this.ctx.onTitle();
      return;
    }
    q("stName").textContent = entry.name;
    q("stPos").textContent = `${this.index + 1} / ${this.list.length}`;
    q("stSize").textContent = formatBytes(entry.file.size);
    const cur = this.current;
    q("stRes").textContent = cur ? `${cur.width} × ${cur.height}` : "";
    q("stZoom").textContent = cur && this.viewer.hasImage && !this.ss.on ? `${Math.round(this.viewer.scale * 100)}%` : "";
    this.ctx.onTitle();
  }

  async updateInfo() {
    const panel = this.q("infoPanel");
    if (panel.hidden) return;
    const entry = this.list[this.index];
    const dl = this.q("infoList");
    dl.innerHTML = "";
    if (!entry) return;
    const cur = this.current;
    const rows = [
      ["ファイル名", entry.name],
      ["大きさ", cur ? `${cur.width} × ${cur.height}` : "—"],
      ["ファイルサイズ", formatBytes(entry.file.size)],
      ["更新日時", new Date(entry.file.lastModified).toLocaleString("ja-JP")],
    ];
    if (cur?.pages > 1) rows.push(["ページ", `${cur.pages} ページ中 1 ページ目を表示`]);
    const add = (k, v) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      dl.append(dt, dd);
    };
    rows.forEach(([k, v]) => add(k, v));
    let exif = this.exifCache.get(entry.file);
    if (exif === undefined) {
      exif = await readExif(entry.file);
      this.exifCache.set(entry.file, exif);
      if (this.list[this.index] !== entry) return;
    }
    if (exif) {
      const camera = [exif.make, exif.model].filter(Boolean).join(" ");
      const pairs = [
        ["撮影日時", exif.date], ["カメラ", camera], ["焦点距離", exif.focal],
        ["F 値", exif.fNumber], ["露出時間", exif.exposure], ["ISO 感度", exif.iso],
      ];
      for (const [k, v] of pairs) if (v) add(k, v);
    } else {
      add("EXIF", "なし");
    }
  }

  toggleInfo() {
    const p = this.q("infoPanel");
    p.hidden = !p.hidden;
    this.updateInfo();
    this.syncControls();
  }

  // ---- スライドショー ----

  async showSlide(loaded, withEffect) {
    const kind = withEffect ? this.picker.next(this.s.effect) : "none";
    clearTimeout(this.ss.timer);
    const done = await this.ssStage.show(loaded, kind, transitionMs(this.s.speed));
    if (done && this.ss.on) this.scheduleNext();
  }

  scheduleNext() {
    clearTimeout(this.ss.timer);
    if (!this.ss.on || this.ss.paused) return;
    // 表示時間は、切替効果が終わった時点から数える
    this.ss.timer = setTimeout(() => {
      if (this.list.length > 1) this.go(1);
      else this.scheduleNext(); // 1枚だけのフォルダは、その1枚を表示し続ける
    }, speedMs(this.s.speed));
  }

  startSlideshow() {
    if (!this.list.length || this.ss.on) return;
    this.ss.on = true;
    this.ss.paused = false;
    this.ss.skipped = 0;
    this.root.classList.add("slideshow-on");
    this.q("viewer").hidden = true;
    this.q("slideshow").hidden = false;
    this.q("ssBar").hidden = false;
    this.showMessage(null);
    this.pokeUi();
    this.syncControls();
    this.show(this.index, { effect: false });
  }

  stopSlideshow(reshow = true) {
    if (!this.ss.on) return;
    this.ss.on = false;
    clearTimeout(this.ss.timer);
    this.ssStage.reset();
    this.root.classList.remove("slideshow-on");
    this.q("slideshow").hidden = true;
    this.q("ssBar").hidden = true;
    this.q("viewer").hidden = false;
    this.syncControls();
    if (reshow && this.list.length) this.show(this.index);
  }

  togglePause() {
    if (!this.ss.on) return;
    this.setPaused(!this.ss.paused);
    this.toast(this.ss.paused ? "一時停止" : "再開");
  }

  setPaused(paused) {
    if (!this.ss.on || this.ss.paused === paused) return;
    this.ss.paused = paused;
    clearTimeout(this.ss.timer);
    // 再開したら、表示時間を最初から数え直す
    if (!paused) this.scheduleNext();
    this.syncControls();
  }

  // ---- 全画面と UI の自動非表示 ----

  toggleFullscreen() {
    this.ctx.layout.togglePaneFullscreen(this);
  }

  onFullscreen() {
    this.pokeUi();
  }

  pokeUi() {
    this.root.classList.add("ui-shown");
    clearTimeout(this.uiTimer);
    this.uiTimer = setTimeout(() => {
      const bar = this.q("ssBar");
      const tb = this.root.querySelector(".toolbar");
      if (bar.matches(":hover") || tb.matches(":hover")) return this.pokeUi();
      if (document.activeElement?.tagName === "SELECT" && this.root.contains(document.activeElement)) return this.pokeUi();
      this.root.classList.remove("ui-shown");
    }, 2000);
  }

  // ---- マウス ----

  initPointer() {
    const stage = this.stage;
    const viewerEl = this.q("viewer");

    this.root.addEventListener("mousemove", (e) => {
      const full = this.root.classList.contains("pane-full");
      if (!this.ss.on && !full) return;
      if (full && !this.ss.on) {
        // 全画面の通常閲覧では、上端に近づけたときだけツールバーを出す
        if (e.clientY - this.root.getBoundingClientRect().top < 60) this.pokeUi();
        return;
      }
      this.pokeUi();
    });

    // ホイール: 通常はズーム（カーソル位置が中心）、スライドショー中は前・次
    stage.addEventListener("wheel", (e) => {
      if (!this.list.length) return;
      e.preventDefault();
      if (this.ss.on) {
        const now = performance.now();
        if (now - this.wheelLock < 200) return;
        this.wheelLock = now;
        this.go(e.deltaY > 0 ? 1 : -1);
        return;
      }
      if (!this.viewer.hasImage || !e.deltaY) return;
      this.viewer.zoomBy(e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP, { x: e.clientX, y: e.clientY });
    }, { passive: false });

    // ドラッグでパン
    let drag = null;
    viewerEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !this.viewer.hasImage) return;
      const o = this.viewer.overflow();
      if (!o.x && !o.y) return;
      drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
      viewerEl.setPointerCapture(e.pointerId);
      viewerEl.classList.add("dragging");
    });
    viewerEl.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      this.viewer.panBy(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const endDrag = () => {
      drag = null;
      viewerEl.classList.remove("dragging");
    };
    viewerEl.addEventListener("pointerup", endDrag);
    viewerEl.addEventListener("pointercancel", endDrag);

    stage.addEventListener("dblclick", (e) => {
      if (e.target.closest("button, select, .ss-bar, .info, .folder-prompt")) return;
      this.toggleFullscreen();
    });

    stage.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".info")) return; // 情報パネルは文字のコピー用に標準メニュー
      e.preventDefault();
      showMenu(e.clientX, e.clientY, this.menuItems());
    });
  }

  // ---- コピー ----

  async copyImage() {
    const cur = this.current;
    if (!cur) return;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = cur.width;
      canvas.height = cur.height;
      canvas.getContext("2d").drawImage(cur.image, 0, 0, cur.width, cur.height);
      const blob = new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("変換に失敗"))), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      this.toast("画像をコピーしました");
    } catch (err) {
      this.toast(`コピーできませんでした: ${err.message}`);
    }
  }

  // ---- キー操作（SimpleView の5章。F11・Tab・Ctrl+O は main.js） ----

  /** @returns {boolean} 処理したら true */
  handleKey(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    const ss = this.ss;
    const viewer = this.viewer;
    let handled = true;

    if (k === "F5") this.startSlideshow();
    else if (k === "Escape") {
      if (ss.on) this.stopSlideshow();
      else if (!this.q("folderPrompt").hidden) this.hideFolderPrompt();
      else handled = false;
    } else if ((e.altKey && k === "Enter") || (!ctrl && !e.altKey && (k === "i" || k === "I"))) this.toggleInfo();
    else if (ctrl && (k === "c" || k === "C")) {
      if (window.getSelection()?.toString()) handled = false;
      else this.copyImage();
    } else if (ctrl && (k === "+" || k === "=" || k === ";" || e.code === "NumpadAdd")) {
      if (!ss.on) viewer.zoomBy(WHEEL_STEP);
    } else if (ctrl && (k === "-" || e.code === "NumpadSubtract")) {
      if (!ss.on) viewer.zoomBy(1 / WHEEL_STEP);
    } else if (k === "0" || e.code === "Numpad0") {
      if (!ss.on) viewer.setFit();
    } else if (!ctrl && (k === "1" || e.code === "Numpad1")) {
      if (!ss.on) viewer.setActual();
    } else if (k === "r" || k === "R") {
      if (!ss.on) viewer.rotate(e.shiftKey ? -90 : 90);
    } else if (!ctrl && (k === "+" || k === "=" || k === ";" || e.code === "NumpadAdd")) this.stepSpeed(1);
    else if (!ctrl && (k === "-" || e.code === "NumpadSubtract")) this.stepSpeed(-1);
    else if (k === " " || k === "Spacebar") {
      if (ss.on) this.togglePause();
      else handled = false;
    } else if (k === "ArrowLeft" || k === "ArrowRight") {
      const dir = k === "ArrowLeft" ? -1 : 1;
      if (ss.on || !viewer.panStep(dir, 0)) this.go(dir);
    } else if (k === "ArrowUp" || k === "ArrowDown") {
      if (!ss.on) viewer.panStep(0, k === "ArrowUp" ? -1 : 1);
    } else if (k === "Home") { if (this.list.length) this.show(0, { dir: 1 }); }
    else if (k === "End") { if (this.list.length) this.show(this.list.length - 1, { dir: -1 }); }
    else handled = false;

    if (ss.on && handled) this.pokeUi();
    return handled;
  }

  // ---- 右クリックメニュー ----

  menuItems() {
    const has = this.list.length > 0;
    const ss = this.ss;
    const s = this.s;
    const img = !!this.current && !ss.on;
    const v = this.viewer;
    const items = [
      { label: "前へ", key: "←", act: () => this.go(-1), off: !has },
      { label: "次へ", key: "→", act: () => this.go(1), off: !has },
      "-",
      ss.on
        ? { label: "スライドショーを終了", key: "Esc", act: () => this.stopSlideshow() }
        : { label: "スライドショーを開始", key: "F5", act: () => this.startSlideshow(), off: !has },
    ];
    if (ss.on) items.push({ label: ss.paused ? "再開" : "一時停止", key: "Space", act: () => this.togglePause() });
    items.push({ head: "速度" });
    for (const x of SPEEDS) items.push({ label: x.label, check: s.speed === x.id, act: () => this.setSpeed(x.id) });
    items.push({ head: "切替効果" });
    for (const ef of EFFECTS) items.push({ label: ef.label, check: s.effect === ef.id, act: () => this.setEffect(ef.id) });
    items.push({ head: "スライドショーでの画像の大きさ" });
    items.push({ label: "小さい画像は拡大しない", check: !s.upscale, act: () => this.setUpscale(false) });
    items.push({ label: "領域いっぱいに拡大", check: s.upscale, act: () => this.setUpscale(true) });
    items.push("-");
    items.push({ label: "領域に合わせる", key: "Ctrl+0", act: () => v.setFit(), off: !img });
    items.push({ label: "原寸表示", key: "1", act: () => v.setActual(), off: !img });
    items.push({ label: "右に回転", key: "Ctrl+R", act: () => v.rotate(90), off: !img });
    items.push({ label: "左に回転", key: "Shift+R", act: () => v.rotate(-90), off: !img });
    items.push({ head: "並び順・背景" });
    items.push({ label: "名前順", check: s.sort === "name", act: () => this.setSort("name") });
    items.push({ label: "更新日時順", check: s.sort === "date", act: () => this.setSort("date") });
    for (const [id, label] of [["black", "背景: 黒"], ["gray", "背景: グレー"], ["white", "背景: 白"]]) {
      items.push({ label, check: s.bg === id, act: () => { s.bg = id; this.save(); this.syncControls(); } });
    }
    items.push("-");
    items.push({ label: "画像をコピー", key: "Ctrl+C", act: () => this.copyImage(), off: !this.current });
    items.push({ label: "詳細情報", key: "I", check: !this.q("infoPanel").hidden, act: () => this.toggleInfo(), off: !has });
    items.push({ label: "この画面だけ全画面", key: "ダブルクリック", check: this.root.classList.contains("pane-full"), act: () => this.toggleFullscreen() });
    items.push(...this.ctx.layout.menuItems(this));
    items.push("-");
    items.push({ label: "ファイルを開く…", key: "Ctrl+O", act: () => this.pickFiles() });
    items.push({ label: "フォルダを開く…", key: "Ctrl+Shift+O", act: () => this.pickFolder() });
    return items;
  }

  // ---- Layout から ----

  /** 畳まれたらスライドショーは一時停止（終了はしない）。戻しても一時停止のまま（要件 L-05） */
  onCollapse(collapsed) {
    if (collapsed && this.ss.on) this.setPaused(true);
  }

  onActive() { /* 枠は Layout が表示する */ }

  save() {
    Object.assign(settings.photo, this.s);
    saveSettings();
  }

  /** ×で閉じたとき（M-03）: スライドショーを止め、読み込んだ画像を手放す */
  destroy() {
    this.stopSlideshow(false);
    clearTimeout(this.uiTimer);
    this.cache.clear();
    this.viewer.clear();
    this.list = [];
    this.current = null;
  }
}
