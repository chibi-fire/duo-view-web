// スライドショー（S-01〜S-14）。
// 2枚のレイヤーを重ね、切替効果で入れ替える。各レイヤーは「ぼかし背景 + 減光 + 前面の画像」。

export const SPEEDS = [
  { id: "very-fast", label: "very fast（1秒）", ms: 1000 },
  { id: "fast", label: "fast（2秒）", ms: 2000 },
  { id: "normal", label: "normal（4秒）", ms: 4000 },
  { id: "slow", label: "slow（7秒）", ms: 7000 },
  { id: "very-slow", label: "very slow（12秒）", ms: 12000 },
];

export const EFFECTS = [
  { id: "fade", label: "フェード" },
  { id: "none", label: "なし" },
  { id: "random", label: "ランダム" },
];

/** ぼかし背景の明るさ（exe 版と同じ 60%） */
export const DIM_BRIGHTNESS = 0.6;
/** ぼかし用に縮める大きさ（長い辺のピクセル数）。小さく縮めてからぼかすので軽い */
const BLUR_SOURCE = 96;
/** ぼかしの強さ（CSS ピクセル。exe 版の半径 40 に相当） */
export const BLUR_PX = 40;
const ZOOM_START = 1.08;
/** canvas の filter（ぼかし）が使えるか */
const CANVAS_FILTER = typeof CanvasRenderingContext2D !== "undefined" && "filter" in CanvasRenderingContext2D.prototype;
const NORMAL_TRANSITION = 400;

export const speedMs = (id) => (SPEEDS.find((s) => s.id === id) || SPEEDS[2]).ms;

/** 効果の時間: 約 0.4 秒。ただし表示時間の 40% を超えない */
export const transitionMs = (speedId) => Math.min(NORMAL_TRANSITION, speedMs(speedId) * 0.4);

/** 次に使う切替効果を決める。ランダム時は同じ効果が3回以上続かない */
export class TransitionPicker {
  constructor(random = Math.random) {
    this.random = random;
    this.last = null;
    this.beforeLast = null;
  }

  next(mode) {
    let kind;
    if (mode === "none") kind = "none";
    else if (mode === "fade") kind = "fade";
    else {
      const all = ["fade", "slide", "zoom", "wipe"];
      const candidates = this.last && this.last === this.beforeLast ? all.filter((k) => k !== this.last) : all;
      kind = candidates[Math.floor(this.random() * candidates.length)];
    }
    this.beforeLast = this.last;
    this.last = kind;
    return kind;
  }
}

export class SlideshowStage {
  /** @param {HTMLElement} host */
  constructor(host) {
    this.host = host;
    this.layers = [this.createLayer(), this.createLayer()];
    this.current = 0;
    this.upscale = false;
    this.anims = [];
    this.token = 0;
    new ResizeObserver(() => this.layout()).observe(host);
  }

  createLayer() {
    const root = document.createElement("div");
    root.className = "ss-layer";
    const bg = document.createElement("canvas");
    bg.className = "ss-bg";
    // DuoView: ぼかしは CSS ではなく、小さな canvas に1回だけ描いておく（動画と同時に動かすときの負荷を減らす）。
    // canvas の filter が使えないブラウザだけ、SimpleView と同じ CSS のぼかしにする
    if (!CANVAS_FILTER) bg.style.filter = `blur(${BLUR_PX}px) brightness(${DIM_BRIGHTNESS})`;
    const fg = document.createElement("img");
    fg.className = "ss-fg";
    fg.alt = "";
    fg.draggable = false;
    root.append(bg, fg);
    root.style.visibility = "hidden";
    this.host.append(root);
    return { root, bg, fg, loaded: null };
  }

  setUpscale(v) {
    this.upscale = v;
    this.layout();
  }

  layout() {
    for (const layer of this.layers) this.layoutLayer(layer);
  }

  layoutLayer(layer) {
    const l = layer.loaded;
    if (!l) return;
    const vw = this.host.clientWidth, vh = this.host.clientHeight;
    let s = Math.min(vw / l.width, vh / l.height);
    if (!this.upscale) s = Math.min(1, s);
    layer.fg.style.width = `${l.width * s}px`;
    layer.fg.style.height = `${l.height * s}px`;
    if (CANVAS_FILTER) this.blurBackground(layer, vw, vh);
  }

  /** 背景用に、画像を小さく縮めたもの（ぼかしの元）を作る */
  paintBackground(layer, loaded) {
    const k = BLUR_SOURCE / Math.max(loaded.width, loaded.height);
    const w = Math.max(1, Math.round(loaded.width * k));
    const h = Math.max(1, Math.round(loaded.height * k));
    if (!CANVAS_FILTER) {
      layer.bg.width = w;
      layer.bg.height = h;
      layer.bg.getContext("2d").drawImage(loaded.image, 0, 0, w, h);
      return;
    }
    const small = layer.small || (layer.small = document.createElement("canvas"));
    small.width = w;
    small.height = h;
    small.getContext("2d").drawImage(loaded.image, 0, 0, w, h);
    layer.blurKey = "";
  }

  /**
   * 小さな画像にぼかしと減光をかけて背景の canvas に描く。
   * 画面上でのぼかしの強さが BLUR_PX になるよう、拡大率に合わせて半径を決める（大きさが変わったときだけ描き直す）
   */
  blurBackground(layer, vw, vh) {
    const small = layer.small;
    if (!small || !vw || !vh) return;
    const w = small.width, h = small.height;
    // CSS の object-fit: cover と scale(1.15) で、小さな画像は画面上でこの倍率に拡大される
    const scale = Math.max(vw / w, vh / h) * 1.15;
    const radius = Math.max(0.5, BLUR_PX / scale);
    const key = `${w}x${h}@${radius.toFixed(2)}`;
    if (layer.blurKey === key) return;
    layer.blurKey = key;
    layer.bg.width = w;
    layer.bg.height = h;
    const ctx = layer.bg.getContext("2d");
    // 端がぼかしで透けないよう、少し大きく描いてからぼかす
    const pad = Math.ceil(radius * 2);
    ctx.filter = `blur(${radius}px) brightness(${DIM_BRIGHTNESS})`;
    ctx.drawImage(small, -pad, -pad, w + pad * 2, h + pad * 2);
    ctx.filter = "none";
  }

  /**
   * 画像を表示する。効果が終わったら resolve する（表示時間はそこから数える）
   * @param {string} kind "none" | "fade" | "slide" | "zoom" | "wipe"
   */
  async show(loaded, kind, duration) {
    const token = ++this.token;
    this.finishAnimations();
    const prev = this.layers[this.current];
    const next = this.layers[1 - this.current];
    next.loaded = loaded;
    next.fg.src = loaded.url;
    this.paintBackground(next, loaded);
    this.layoutLayer(next);
    // 先読みでデコード済み。ウィンドウが隠れていると decode() が終わらないので待ちすぎない
    await Promise.race([next.fg.decode().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
    if (token !== this.token) return false;

    const first = !prev.loaded || prev.root.style.visibility === "hidden";
    if (first || kind === "none" || duration <= 0) kind = "none";

    next.root.style.visibility = "visible";
    next.root.style.zIndex = "2";
    prev.root.style.zIndex = "1";
    this.current = 1 - this.current;

    const opts = { duration, easing: "ease-in-out", fill: "both" };
    const anims = [];
    switch (kind) {
      case "fade":
        anims.push(next.root.animate([{ opacity: 0 }, { opacity: 1 }], opts));
        break;
      case "slide": {
        const dir = Math.random() < 0.5 ? 1 : -1;
        anims.push(next.root.animate([{ transform: `translateX(${dir * 100}%)` }, { transform: "translateX(0)" }], opts));
        anims.push(prev.root.animate([{ transform: "translateX(0)" }, { transform: `translateX(${-dir * 100}%)` }], opts));
        break;
      }
      case "zoom":
        anims.push(next.root.animate(
          [{ opacity: 0, transform: `scale(${ZOOM_START})` }, { opacity: 1, transform: "scale(1)" }], opts));
        break;
      case "wipe": {
        const fromLeft = Math.random() < 0.5;
        const start = fromLeft ? "inset(0 100% 0 0)" : "inset(0 0 0 100%)";
        anims.push(next.root.animate([{ clipPath: start }, { clipPath: "inset(0 0 0 0)" }], opts));
        break;
      }
      default:
        break;
    }
    this.anims = anims;
    if (anims.length) {
      // ウィンドウが隠れているとアニメーションが進まないことがあるので、時間が来たら打ち切る
      const timeout = new Promise((res) => setTimeout(res, duration + 150));
      try { await Promise.race([Promise.all(anims.map((a) => a.finished)), timeout]); } catch { /* 途中で打ち切られた */ }
      for (const a of anims) {
        try { a.finish(); } catch { /* 無視 */ }
      }
    }
    if (token !== this.token) return false;
    this.cleanup(prev, next);
    return true;
  }

  finishAnimations() {
    for (const a of this.anims) {
      try { a.finish(); } catch { /* 無視 */ }
    }
    this.anims = [];
    const cur = this.layers[this.current];
    this.cleanup(this.layers[1 - this.current], cur);
  }

  cleanup(prev, next) {
    for (const a of next.root.getAnimations()) a.cancel();
    for (const a of prev.root.getAnimations()) a.cancel();
    if (next.loaded) next.root.style.visibility = "visible";
    prev.root.style.visibility = "hidden";
    prev.root.style.transform = "";
  }

  reset() {
    this.token++;
    for (const l of this.layers) {
      for (const a of l.root.getAnimations()) a.cancel();
      l.root.style.visibility = "hidden";
      l.loaded = null;
      l.fg.removeAttribute("src");
    }
  }
}
