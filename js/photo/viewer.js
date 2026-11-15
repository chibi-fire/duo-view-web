// 通常の閲覧（V-01〜V-04, V-09）: ウィンドウに合わせる・原寸・ズーム・パン・表示上の回転。

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 32;
export const WHEEL_STEP = 1.25;
const PAN_STEP = 0.1; // 矢印キー1回で動かす量（表示領域に対する割合）

export class Viewer {
  /** @param {HTMLElement} host @param {HTMLImageElement} img */
  constructor(host, img, onChange) {
    this.host = host;
    this.img = img;
    this.onChange = onChange;
    this.w = 0;
    this.h = 0;
    this.rot = 0; // 0, 90, 180, 270
    this.fit = true;
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    new ResizeObserver(() => {
      if (this.fit) this.scale = this.fitScale();
      this.clamp();
      this.apply();
    }).observe(host);
  }

  /** 新しい画像を表示する。回転とズームは毎回元に戻す（V-09） */
  show(loaded) {
    this.w = loaded.width;
    this.h = loaded.height;
    this.rot = 0;
    this.fit = true;
    this.tx = this.ty = 0;
    this.img.src = loaded.url;
    this.img.hidden = false;
    this.scale = this.fitScale();
    this.apply();
  }

  clear() {
    this.img.removeAttribute("src");
    this.img.hidden = true;
    this.w = this.h = 0;
    this.onChange?.();
  }

  get hasImage() { return this.w > 0; }

  rotatedSize() {
    return this.rot % 180 ? [this.h, this.w] : [this.w, this.h];
  }

  viewSize() {
    return [this.host.clientWidth, this.host.clientHeight];
  }

  /** ウィンドウに収まる倍率。ウィンドウより小さい画像は拡大しない（V-01） */
  fitScale() {
    if (!this.w) return 1;
    const [rw, rh] = this.rotatedSize();
    const [vw, vh] = this.viewSize();
    if (!vw || !vh) return 1;
    return Math.min(1, vw / rw, vh / rh);
  }

  setFit() {
    this.fit = true;
    this.scale = this.fitScale();
    this.tx = this.ty = 0;
    this.apply();
  }

  setActual() {
    this.zoomTo(1);
  }

  /** @param {number} factor @param {{x:number,y:number}=} at 画面上の位置（省略時は中央） */
  zoomBy(factor, at) {
    this.zoomTo(this.scale * factor, at);
  }

  zoomTo(target, at) {
    if (!this.w) return;
    const s2 = Math.min(MAX_ZOOM, Math.max(Math.min(MIN_ZOOM, this.fitScale()), target));
    const rect = this.host.getBoundingClientRect();
    const cx = rect.width / 2, cy = rect.height / 2;
    const px = at ? at.x - rect.left : cx;
    const py = at ? at.y - rect.top : cy;
    // カーソルの下の点が動かないように平行移動を直す
    const k = s2 / this.scale;
    this.tx = (px - cx) - (px - cx - this.tx) * k;
    this.ty = (py - cy) - (py - cy - this.ty) * k;
    this.scale = s2;
    this.fit = false;
    this.clamp();
    this.apply();
  }

  rotate(deg) {
    if (!this.w) return;
    this.rot = (this.rot + deg + 360) % 360;
    if (this.fit) this.scale = this.fitScale();
    this.clamp();
    this.apply();
  }

  /** 画像がはみ出しているか（横・縦） */
  overflow() {
    const [rw, rh] = this.rotatedSize();
    const [vw, vh] = this.viewSize();
    return { x: rw * this.scale > vw + 0.5, y: rh * this.scale > vh + 0.5 };
  }

  panBy(dx, dy) {
    this.tx += dx;
    this.ty += dy;
    this.clamp();
    this.apply();
  }

  /** 矢印キーでの移動。動かせたら true */
  panStep(dirX, dirY) {
    const o = this.overflow();
    const [vw, vh] = this.viewSize();
    if ((dirX && !o.x) || (dirY && !o.y)) return false;
    this.panBy(-dirX * vw * PAN_STEP, -dirY * vh * PAN_STEP);
    return true;
  }

  clamp() {
    const [rw, rh] = this.rotatedSize();
    const [vw, vh] = this.viewSize();
    const mx = Math.max(0, (rw * this.scale - vw) / 2);
    const my = Math.max(0, (rh * this.scale - vh) / 2);
    this.tx = Math.min(mx, Math.max(-mx, this.tx));
    this.ty = Math.min(my, Math.max(-my, this.ty));
  }

  apply() {
    if (!this.w) return;
    const s = this.img.style;
    // 倍率は transform ではなく大きさで指定する（縮小表示がきれいになる）
    s.width = `${this.w * this.scale}px`;
    s.height = `${this.h * this.scale}px`;
    s.transform = `translate(-50%, -50%) translate(${this.tx}px, ${this.ty}px) rotate(${this.rot}deg)`;
    // 拡大時はドットをくっきり見せる（Windows フォトと同じく 100% を超えたら）
    s.imageRendering = this.scale > 2 ? "pixelated" : "auto";
    const o = this.overflow();
    this.host.classList.toggle("can-pan", o.x || o.y);
    this.onChange?.();
  }
}
