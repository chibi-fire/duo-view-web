// 空の画面（要件 9.4 U-11）: すべての画面を閉じたとき・初回に、写真／動画／両方を選ぶ。

import { makeToast, showMenu } from "./ui.js";

export class ChooserPane {
  /**
   * @param {HTMLElement} root
   * @param {{layout: import("./layout.js").Layout, onTitle: () => void}} ctx
   */
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.toast = makeToast(root.querySelector('[data-id="toast"]'));
    for (const b of root.querySelectorAll(".choice")) {
      b.onclick = () => ctx.layout.setConfig(b.dataset.kinds.split(","));
    }
    root.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, this.menuItems());
    });
  }

  title() { return ""; }

  handleKey(e) {
    const k = e.key;
    if (k === "1") this.ctx.layout.setConfig(["photo"]);
    else if (k === "2") this.ctx.layout.setConfig(["video"]);
    else if (k === "3") this.ctx.layout.setConfig(["photo", "video"]);
    else return false;
    return true;
  }

  pickFiles() { this.toast("先に「写真」か「動画」を選んでください"); }
  pickFolder() { this.pickFiles(); }
  prev() {}
  next() {}

  menuItems() {
    return this.ctx.layout.menuItems(this).filter((it) => it === "-" || it.head || it.label !== "この画面を閉じる");
  }
}
