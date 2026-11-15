// 画面の左右分割（要件 L-01〜L-07）: 入れ替え・仕切りのドラッグ・片側を畳む・操作対象の側・全画面。

import { saveSettings, settings } from "./settings.js";

const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;

export class Layout {
  /**
   * @param {HTMLElement} app
   * @param {{photo: HTMLElement, video: HTMLElement, splitter: HTMLElement}} els
   */
  constructor(app, els) {
    this.app = app;
    this.els = els;
    this.panes = {}; // name → Pane（main.js が登録）
    this.active = "photo";
    this.listeners = [];

    const sp = els.splitter;
    sp.querySelector("[data-act=swap]").onclick = () => this.swap();
    sp.querySelector("[data-act=collapse-left]").onclick = () => this.collapseSide("left");
    sp.querySelector("[data-act=collapse-right]").onclick = () => this.collapseSide("right");
    sp.querySelector("[data-act=full]").onclick = () => this.toggleFullscreen();
    for (const name of ["photo", "video"]) {
      els[name].querySelector(".strip").onclick = () => this.expand();
      // クリックした側を操作対象にする（キャプチャ段階で、中のボタンより先に）
      els[name].addEventListener("pointerdown", () => this.setActive(name), true);
      els[name].addEventListener("focusin", () => this.setActive(name));
    }
    this.initDrag();
    document.addEventListener("fullscreenchange", () => this.onFullscreen());
    this.apply();
  }

  register(name, pane) {
    this.panes[name] = pane;
  }

  onChange(fn) {
    this.listeners.push(fn);
  }

  emit() {
    for (const fn of this.listeners) fn();
  }

  /** 左側にあるのはどちらか */
  get leftName() {
    return settings.layout.photoSide === "left" ? "photo" : "video";
  }

  get rightName() {
    return this.leftName === "photo" ? "video" : "photo";
  }

  apply() {
    const { collapsed, ratio } = settings.layout;
    const left = this.leftName;
    const right = this.rightName;
    this.els[left].style.order = "0";
    this.els.splitter.style.order = "1";
    this.els[right].style.order = "2";
    const leftRatio = left === "photo" ? ratio : 1 - ratio;
    let cols;
    if (collapsed === left) cols = "var(--strip) var(--split) minmax(0, 1fr)";
    else if (collapsed === right) cols = "minmax(0, 1fr) var(--split) var(--strip)";
    else cols = `minmax(0, ${leftRatio}fr) var(--split) minmax(0, ${1 - leftRatio}fr)`;
    this.app.style.gridTemplateColumns = cols;
    for (const name of ["photo", "video"]) {
      this.els[name].classList.toggle("collapsed", collapsed === name);
    }
    this.app.dataset.collapsed = collapsed || "";
    this.app.dataset.photoSide = settings.layout.photoSide;
    const sp = this.els.splitter;
    sp.querySelector("[data-act=collapse-left]").disabled = collapsed === left;
    sp.querySelector("[data-act=collapse-right]").disabled = collapsed === right;
    sp.querySelector("[data-act=collapse-left]").title = collapsed === right
      ? `${label(right)}を元に戻す` : `${label(left)}を畳む`;
    sp.querySelector("[data-act=collapse-right]").title = collapsed === left
      ? `${label(left)}を元に戻す` : `${label(right)}を畳む`;
    for (const name of ["photo", "video"]) {
      this.els[name].classList.toggle("active", this.active === name && !collapsed);
    }
  }

  /** 左右を入れ替える（要素を作り直さないので、再生もスライドショーも止まらない） */
  swap() {
    settings.layout.photoSide = settings.layout.photoSide === "left" ? "right" : "left";
    saveSettings();
    this.apply();
    this.emit();
  }

  /** 仕切りの ‹ / ›: 左（右）側を畳む。反対側が畳まれていれば元に戻す */
  collapseSide(side) {
    const name = side === "left" ? this.leftName : this.rightName;
    const other = name === "photo" ? "video" : "photo";
    if (settings.layout.collapsed === other) this.expand();
    else this.setCollapsed(name);
  }

  setCollapsed(name) {
    const prev = settings.layout.collapsed;
    if (prev === name) return;
    settings.layout.collapsed = name;
    saveSettings();
    if (prev) this.panes[prev]?.onCollapse(false);
    if (name) {
      this.panes[name]?.onCollapse(true);
      if (this.active === name) this.setActive(name === "photo" ? "video" : "photo");
    }
    this.apply();
    this.emit();
  }

  expand() {
    this.setCollapsed(null);
  }

  setActive(name) {
    if (settings.layout.collapsed === name) return;
    // 片側の全画面中は、その側に固定する
    const fs = document.fullscreenElement;
    if (fs && fs !== document.documentElement && fs !== this.els[name]) return;
    if (this.active === name) return;
    const prev = this.active;
    this.active = name;
    this.panes[prev]?.onActive(false);
    this.panes[name]?.onActive(true);
    this.apply();
    this.emit();
  }

  toggleActive() {
    if (settings.layout.collapsed) return;
    this.setActive(this.active === "photo" ? "video" : "photo");
  }

  setRatio(photoRatio) {
    settings.layout.ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, photoRatio));
    this.apply();
  }

  initDrag() {
    const sp = this.els.splitter;
    let drag = null;
    let raf = 0;
    sp.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button")) return;
      if (settings.layout.collapsed) return;
      drag = { id: e.pointerId, x: e.clientX };
      sp.setPointerCapture(e.pointerId);
      this.app.classList.add("resizing");
      e.preventDefault();
    });
    sp.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag.x = e.clientX;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!drag) return;
        const r = this.app.getBoundingClientRect();
        const left = (drag.x - r.left) / r.width;
        this.setRatio(this.leftName === "photo" ? left : 1 - left);
      });
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      this.app.classList.remove("resizing");
      saveSettings();
      this.emit();
    };
    sp.addEventListener("pointerup", end);
    sp.addEventListener("pointercancel", end);
    sp.addEventListener("dblclick", (e) => {
      if (e.target.closest("button")) return;
      this.setRatio(0.5);
      saveSettings();
      this.emit();
    });
  }

  // ---- 全画面（要件 L-07） ----

  /** ウィンドウ全体（左右並んだまま）の全画面 */
  toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  }

  /** 片側だけの全画面 */
  togglePaneFullscreen(name) {
    const el = this.els[name];
    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    const go = () => el.requestFullscreen().catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().then(go, go);
    else go();
  }

  fullscreenKind() {
    const fs = document.fullscreenElement;
    if (!fs) return null;
    if (fs === this.els.photo) return "photo";
    if (fs === this.els.video) return "video";
    return "all";
  }

  onFullscreen() {
    const kind = this.fullscreenKind();
    this.app.dataset.fullscreen = kind || "";
    for (const name of ["photo", "video"]) {
      this.els[name].classList.toggle("pane-full", kind === name);
    }
    if (kind === "photo" || kind === "video") {
      this.active = kind;
      this.apply();
    }
    for (const p of Object.values(this.panes)) p.onFullscreen?.(kind);
    this.emit();
  }
}

function label(name) {
  return name === "photo" ? "写真側" : "動画側";
}
