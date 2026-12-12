// 画面の構成（要件 9.2 M-01〜M-07、v1.0 の L-02〜L-07）:
// 1画面か左右2画面。各画面に写真・動画（同じ種類も可）を置き、閉じる・追加・入れ替え・幅・畳む・操作対象・全画面を扱う。
// 画面の要素は作ったあと DOM の中で動かさない（動かすと再生中の動画が止まるため）。左右の並びは CSS の order で決める。

import { saveSettings, settings } from "./settings.js";
import { showMenu } from "./ui.js";

const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;

const KIND_LABEL = { photo: "写真", video: "動画", empty: "選択" };

/** 構成の切り替え（M-05）の候補 */
export const PRESETS = [
  { kinds: ["photo"], label: "写真だけ" },
  { kinds: ["video"], label: "動画だけ" },
  { kinds: ["photo", "video"], label: "写真＋動画" },
  { kinds: ["photo", "photo"], label: "写真＋写真" },
  { kinds: ["video", "video"], label: "動画＋動画" },
];

const SVG = (body) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON_LAYOUT = SVG('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>');
const ICON_CLOSE = SVG('<path d="M6 6l12 12M18 6L6 18"/>');

/**
 * @typedef {{kind: "photo"|"video"|"empty", el: HTMLElement, pane: any}} Slot
 */

export class Layout {
  /**
   * @param {HTMLElement} app
   * @param {HTMLElement} splitter
   * @param {{create: (kind: string, layout: Layout) => {el: HTMLElement, pane: any}, remove?: (slot: Slot) => void}} hooks
   */
  constructor(app, splitter, hooks) {
    this.app = app;
    this.splitter = splitter;
    this.hooks = hooks;
    /** @type {Slot[]} 左から順 */
    this.slots = [];
    /** @type {Slot|null} */
    this.active = null;
    this.listeners = [];

    const sp = splitter;
    sp.querySelector("[data-act=swap]").onclick = () => this.swap();
    sp.querySelector("[data-act=collapse-left]").onclick = () => this.collapseSide("left");
    sp.querySelector("[data-act=collapse-right]").onclick = () => this.collapseSide("right");
    sp.querySelector("[data-act=full]").onclick = () => this.toggleFullscreen();
    for (const b of app.querySelectorAll(".add-edge")) {
      b.onclick = () => {
        const r = b.getBoundingClientRect();
        const side = b.dataset.side;
        showMenu(side === "left" ? r.right + 4 : r.left - 4, r.top, [
          { head: `${side === "left" ? "左" : "右"}に画面を追加` },
          { label: "写真", act: () => this.addPane("photo", side) },
          { label: "動画", act: () => this.addPane("video", side) },
        ]);
      };
    }
    this.initDrag();
    document.addEventListener("fullscreenchange", () => this.onFullscreen());
  }

  /** 起動時（M-06）: 保存した構成で作る */
  init() {
    const kinds = settings.layout.panes.length ? settings.layout.panes : ["empty"];
    const collapsed = settings.layout.collapsed;
    this.setConfig(kinds, { keepCollapsed: true });
    if (collapsed && this.slots.length === 2) {
      settings.layout.collapsed = null;
      this.setCollapsed(collapsed);
    }
  }

  onChange(fn) {
    this.listeners.push(fn);
  }

  emit() {
    for (const fn of this.listeners) fn();
  }

  get panes() {
    return this.slots.map((s) => s.pane);
  }

  get activePane() {
    return this.active?.pane || null;
  }

  slotOf(pane) {
    return this.slots.find((s) => s.pane === pane) || null;
  }

  /** "left" / "right"（1画面なら "full"） */
  sideOf(slot) {
    if (this.slots.length < 2) return "full";
    return this.slots[0] === slot ? "left" : "right";
  }

  slotAtSide(side) {
    if (this.slots.length < 2) return this.slots[0];
    return side === "left" ? this.slots[0] : this.slots[1];
  }

  /** 画面上の x 座標にある画面 */
  slotAtX(x) {
    for (const s of this.slots) {
      const r = s.el.getBoundingClientRect();
      if (x >= r.left && x <= r.right) return s;
    }
    return this.active || this.slots[0];
  }

  isCollapsed(slot) {
    const c = settings.layout.collapsed;
    return !!c && this.slots.length === 2 && this.slotAtSide(c) === slot;
  }

  label(slot) {
    const side = this.sideOf(slot);
    const name = KIND_LABEL[slot.kind];
    return side === "full" ? name : `${side === "left" ? "左" : "右"}（${name}）`;
  }

  // ---- 画面を作る・消す ----

  createSlot(kind) {
    const { el, pane } = this.hooks.create(kind, this);
    /** @type {Slot} */
    const slot = { kind, el, pane };
    el.querySelector(".strip")?.addEventListener("click", () => this.expand());
    // クリックした画面を操作対象にする（キャプチャ段階で、中のボタンより先に）
    el.addEventListener("pointerdown", () => this.setActive(slot), true);
    el.addEventListener("focusin", () => this.setActive(slot));
    const tb = el.querySelector(".toolbar");
    if (tb) {
      const g = document.createElement("div");
      g.className = "group pane-ctl";
      g.innerHTML = `<button type="button" class="tb icon" data-act="layout" title="画面の構成" aria-label="画面の構成">${ICON_LAYOUT}</button>`
        + `<button type="button" class="tb icon close" data-act="close" title="この画面を閉じる" aria-label="この画面を閉じる">${ICON_CLOSE}</button>`;
      g.querySelector("[data-act=layout]").onclick = (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        showMenu(r.left, r.bottom + 4, [{ head: "画面の構成" }, ...this.presetItems()]);
      };
      g.querySelector("[data-act=close]").onclick = () => this.closePane(pane);
      tb.append(g);
    }
    this.app.append(el);
    return slot;
  }

  destroySlot(slot) {
    try { slot.pane.destroy?.(); } catch { /* 片付けに失敗しても画面は消す */ }
    this.hooks.remove?.(slot);
    slot.el.remove();
  }

  /**
   * 構成を変える。同じ種類の画面はできるだけそのまま使い（再生も続く）、要らなくなった画面は終了する
   * @param {string[]} kinds 左から順。1つか2つ
   */
  setConfig(kinds, { keepCollapsed = false } = {}) {
    const old = this.slots;
    const used = new Set();
    const next = kinds.map((k, i) => {
      let s = old[i] && old[i].kind === k && !used.has(old[i]) ? old[i] : old.find((o) => o.kind === k && !used.has(o));
      if (!s) s = this.createSlot(k);
      used.add(s);
      return s;
    });
    for (const s of old) if (!used.has(s)) this.destroySlot(s);
    this.slots = next;
    if (!keepCollapsed || next.length < 2) settings.layout.collapsed = null;
    // 1画面から2画面にしたときは半分ずつで始める（起動時の復元は保存した比率のまま）
    if (!keepCollapsed && old.length < 2 && next.length === 2) settings.layout.ratio = 0.5;
    if (!this.active || !next.includes(this.active)) this.active = null;
    this.save();
    this.apply();
    if (!this.active) this.setActive(next[0], { force: true });
    else this.emit();
  }

  /** ×ボタン（M-03）。2画面なら残った画面を全幅に、1画面なら選択画面に（U-11） */
  closePane(pane) {
    const slot = this.slotOf(pane);
    if (!slot) return;
    if (document.fullscreenElement === slot.el) document.exitFullscreen().catch(() => {});
    if (this.slots.length === 2) {
      const other = this.slots.find((s) => s !== slot);
      if (settings.layout.collapsed) other.pane.onCollapse?.(false);
      this.slots = [other];
      this.destroySlot(slot);
      settings.layout.collapsed = null;
      this.active = null;
      this.save();
      this.apply();
      this.setActive(other, { force: true });
    } else {
      this.setConfig(["empty"]);
    }
  }

  /** 画面を追加して2画面にする（M-04）。選択画面だけのときは置き換える。追加した画面を返す */
  addPane(kind, side = "right") {
    if (this.slots.length === 2) return null;
    const cur = this.slots[0];
    if (!cur || cur.kind === "empty") {
      this.setConfig([kind]);
      return this.slots[0].pane;
    }
    const slot = this.createSlot(kind);
    this.slots = side === "left" ? [slot, cur] : [cur, slot];
    settings.layout.collapsed = null;
    settings.layout.ratio = 0.5; // 追加した画面が狭くならないよう半分ずつに戻す
    this.save();
    this.apply();
    this.setActive(slot);
    return slot.pane;
  }

  /** 構成の候補（M-05）のメニュー項目 */
  presetItems() {
    const kinds = this.slots.filter((s) => s.kind !== "empty").map((s) => s.kind);
    const key = (a) => [...a].sort().join(",");
    return PRESETS.map((p) => ({
      label: p.label,
      check: key(p.kinds) === key(kinds),
      act: () => {
        if (key(p.kinds) === key(kinds)) return; // 写真＋動画で左右が逆なだけなら今のまま
        this.setConfig(p.kinds);
      },
    }));
  }

  /** 各画面の右クリックメニューの末尾に付ける共通の項目 */
  menuItems(pane) {
    const slot = this.slotOf(pane);
    const two = this.slots.length === 2;
    const items = [
      { label: "全体を全画面", key: "F11", check: this.fullscreenKind() === "all", act: () => this.toggleFullscreen() },
    ];
    if (two) {
      items.push({ label: "左右を入れ替え", act: () => this.swap() });
      items.push({ label: "この画面を畳む", act: () => this.setCollapsed(this.sideOf(slot)) });
    }
    items.push({ label: "この画面を閉じる", act: () => this.closePane(pane) });
    items.push({ head: "画面の構成" });
    items.push(...this.presetItems());
    return items;
  }

  save() {
    settings.layout.panes = this.slots.filter((s) => s.kind !== "empty").map((s) => s.kind);
    saveSettings();
  }

  apply() {
    const n = this.slots.length;
    const { collapsed, ratio } = settings.layout;
    this.slots.forEach((s, i) => { s.el.style.order = String(i * 2); });
    this.splitter.style.order = "1";
    let cols;
    if (n < 2) cols = "minmax(0, 1fr)";
    else if (collapsed === "left") cols = "var(--strip) var(--split) minmax(0, 1fr)";
    else if (collapsed === "right") cols = "minmax(0, 1fr) var(--split) var(--strip)";
    else cols = `minmax(0, ${ratio}fr) var(--split) minmax(0, ${1 - ratio}fr)`;
    this.app.style.gridTemplateColumns = cols;
    this.app.dataset.count = String(n);
    this.app.dataset.collapsed = n === 2 && collapsed ? collapsed : "";
    this.app.dataset.empty = this.slots[0]?.kind === "empty" ? "1" : "";
    for (const s of this.slots) {
      s.el.classList.toggle("collapsed", this.isCollapsed(s));
      s.el.classList.toggle("active", this.active === s && n === 2 && !collapsed);
      const strip = s.el.querySelector(".strip");
      if (strip) strip.title = `${this.label(s)}を元に戻す`;
    }
    if (n === 2) {
      const sp = this.splitter;
      const [l, r] = this.slots;
      const cl = sp.querySelector("[data-act=collapse-left]");
      const cr = sp.querySelector("[data-act=collapse-right]");
      cl.disabled = collapsed === "left";
      cr.disabled = collapsed === "right";
      cl.title = collapsed === "right" ? `${this.label(r)}を元に戻す` : `${this.label(l)}を畳む`;
      cr.title = collapsed === "left" ? `${this.label(l)}を元に戻す` : `${this.label(r)}を畳む`;
    }
  }

  /** 左右を入れ替える（要素は動かさないので、再生もスライドショーも止まらない） */
  swap() {
    if (this.slots.length < 2) return;
    this.slots.reverse();
    const l = settings.layout;
    l.ratio = Math.round((1 - l.ratio) * 1000) / 1000;
    if (l.collapsed) l.collapsed = l.collapsed === "left" ? "right" : "left";
    this.save();
    this.apply();
    this.emit();
  }

  /** 仕切りの ‹ / ›: 左（右）の画面を畳む。反対側が畳まれていれば元に戻す */
  collapseSide(side) {
    const other = side === "left" ? "right" : "left";
    if (settings.layout.collapsed === other) this.expand();
    else this.setCollapsed(side);
  }

  /** @param {"left"|"right"|null} side */
  setCollapsed(side) {
    if (this.slots.length < 2) side = null;
    const prev = settings.layout.collapsed;
    if (prev === side) return;
    if (prev && this.slots.length === 2) this.slotAtSide(prev).pane.onCollapse?.(false);
    settings.layout.collapsed = side;
    saveSettings();
    if (side) {
      const s = this.slotAtSide(side);
      s.pane.onCollapse?.(true);
      if (this.active === s) this.setActive(this.slots.find((o) => o !== s), { force: true });
    }
    this.apply();
    this.emit();
  }

  expand() {
    this.setCollapsed(null);
  }

  setActive(slot, { force = false } = {}) {
    if (!slot || !this.slots.includes(slot)) return;
    if (!force && this.isCollapsed(slot)) return;
    // 片側の全画面中は、その画面に固定する
    const fs = document.fullscreenElement;
    if (!force && fs && fs !== document.documentElement && fs !== slot.el) return;
    if (this.active === slot) return;
    const prev = this.active;
    this.active = slot;
    prev?.pane.onActive?.(false);
    slot.pane.onActive?.(true);
    this.apply();
    this.emit();
  }

  toggleActive() {
    if (this.slots.length < 2 || settings.layout.collapsed) return;
    this.setActive(this.slots.find((s) => s !== this.active));
  }

  setRatio(left) {
    settings.layout.ratio = Math.min(MAX_RATIO, Math.max(MIN_RATIO, left));
    this.apply();
  }

  initDrag() {
    const sp = this.splitter;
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
        this.setRatio((drag.x - r.left) / r.width);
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

  /** 1つの画面だけの全画面 */
  togglePaneFullscreen(pane) {
    const el = this.slotOf(pane)?.el;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    const go = () => el.requestFullscreen().catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().then(go, go);
    else go();
  }

  /** @returns {"all"|Slot|null} */
  fullscreenKind() {
    const fs = document.fullscreenElement;
    if (!fs) return null;
    return this.slots.find((s) => s.el === fs) || "all";
  }

  onFullscreen() {
    const kind = this.fullscreenKind();
    this.app.dataset.fullscreen = kind === "all" ? "all" : kind ? "pane" : "";
    for (const s of this.slots) s.el.classList.toggle("pane-full", kind === s);
    if (kind && kind !== "all") {
      this.active = kind;
      this.apply();
    }
    for (const s of this.slots) s.pane.onFullscreen?.(kind === s ? "self" : kind === "all" ? "all" : null);
    this.emit();
  }
}
