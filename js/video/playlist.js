// プレイリストの中身と「次に何を再生するか」（要件 PL-01〜PL-05, RP-01〜RP-05）。
// 画面に依存しない（Node で単体テストできる）。

let nextId = 1;

/**
 * @typedef {{id:number, name:string, file:any, status:"unknown"|"ok"|"videoOnly"|"audioOnly"|"error", duration?:number}} Item
 */

export class Playlist {
  constructor(random = Math.random) {
    this.random = random;
    /** @type {Item[]} 表示順 */
    this.items = [];
    /** @type {number|null} */
    this.currentId = null;
    /** @type {"none"|"all"|"one"} */
    this.repeat = "all";
    this.shuffle = false;
    /** @type {number[]} ランダムのときの再生順（一巡分） */
    this.order = [];
    this.pos = -1;
  }

  get length() { return this.items.length; }
  get current() { return this.items.find((it) => it.id === this.currentId) || null; }
  indexOf(id) { return this.items.findIndex((it) => it.id === id); }
  get(id) { return this.items.find((it) => it.id === id) || null; }

  /** 末尾に追加する。追加した項目を返す */
  add(entries) {
    const added = entries.map((e) => ({ id: nextId++, name: e.name, file: e.file, status: "unknown" }));
    this.items.push(...added);
    if (this.shuffle) {
      // 一巡の途中でも新しいものが再生されるよう、今より後ろのランダムな位置に差し込む
      for (const it of added) {
        const lo = this.pos + 1;
        const at = lo + Math.floor(this.random() * (this.order.length - lo + 1));
        this.order.splice(at, 0, it.id);
      }
    }
    return added;
  }

  /** 一覧から外す。今の項目を外したときは、次に再生する項目（なければ null）を返す */
  remove(id) {
    const i = this.indexOf(id);
    if (i < 0) return { removedCurrent: false, next: null };
    const wasCurrent = id === this.currentId;
    let next = null;
    if (wasCurrent && this.items.length > 1) {
      if (this.shuffle) {
        next = this.order[this.pos + 1] ?? this.order.find((x) => x !== id) ?? null;
      } else {
        next = this.items[(i + 1) % this.items.length].id;
      }
    }
    this.items.splice(i, 1);
    const oi = this.order.indexOf(id);
    if (oi >= 0) {
      this.order.splice(oi, 1);
      if (oi <= this.pos) this.pos--;
    }
    if (wasCurrent) {
      this.currentId = null;
      if (next !== null) this.select(next);
    }
    return { removedCurrent: wasCurrent, next: next !== null ? this.get(next) : null };
  }

  clear() {
    this.items = [];
    this.order = [];
    this.pos = -1;
    this.currentId = null;
  }

  /** 並べ替え（表示順だけ。ランダムの再生順は変えない） */
  move(fromIndex, toIndex) {
    if (fromIndex === toIndex) return;
    const [it] = this.items.splice(fromIndex, 1);
    this.items.splice(toIndex, 0, it);
  }

  setRepeat(mode) {
    this.repeat = mode;
  }

  setShuffle(on) {
    this.shuffle = on;
    if (on) this.reshuffle(this.currentId, true);
    else {
      this.order = [];
      this.pos = -1;
    }
  }

  /** ランダムの再生順を作る。first を先頭にするか、avoidFirst を先頭にしない */
  reshuffle(first, keepFirst, avoidFirst = null) {
    const ids = this.items.map((it) => it.id).filter((id) => !(keepFirst && id === first));
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    if (avoidFirst !== null && ids.length > 1 && ids[0] === avoidFirst) {
      const j = 1 + Math.floor(this.random() * (ids.length - 1));
      [ids[0], ids[j]] = [ids[j], ids[0]];
    }
    if (keepFirst && first !== null && this.get(first)) {
      this.order = [first, ...ids];
      this.pos = 0;
    } else {
      this.order = ids;
      this.pos = -1;
    }
  }

  /** 一覧から選んだもの */
  select(id) {
    if (!this.get(id)) return null;
    this.currentId = id;
    if (this.shuffle) {
      const oi = this.order.indexOf(id);
      if (oi >= 0) this.pos = oi;
      else {
        this.order.splice(this.pos + 1, 0, id);
        this.pos++;
      }
    }
    return this.current;
  }

  /** 何も再生していないときの最初の項目 */
  first() {
    if (!this.items.length) return null;
    if (this.shuffle) {
      if (!this.order.length) this.reshuffle(null, false);
      return this.select(this.order[0]);
    }
    return this.select(this.items[0].id);
  }

  /**
   * 次の項目。auto は再生が終わったとき（手で押したときは false）。
   * 繰り返しなしで自動のとき、最後の次は null（止まる）
   */
  next({ auto = false } = {}) {
    if (!this.items.length) return null;
    if (this.currentId === null || !this.get(this.currentId)) return this.first();
    if (this.shuffle) {
      if (this.pos + 1 < this.order.length) return this.select(this.order[this.pos + 1]);
      if (auto && this.repeat === "none") return null;
      // 一巡したら作り直す。直前の動画が先頭に来ないようにする
      this.reshuffle(null, false, this.currentId);
      return this.select(this.order[0]);
    }
    const i = this.indexOf(this.currentId);
    if (i + 1 < this.items.length) return this.select(this.items[i + 1].id);
    if (auto && this.repeat === "none") return null;
    return this.select(this.items[0].id);
  }

  /** 前の項目（先頭の前は末尾） */
  prev() {
    if (!this.items.length) return null;
    if (this.currentId === null || !this.get(this.currentId)) return this.first();
    if (this.shuffle) {
      const p = this.pos > 0 ? this.pos - 1 : this.order.length - 1;
      return this.select(this.order[p]);
    }
    const i = this.indexOf(this.currentId);
    return this.select(this.items[(i - 1 + this.items.length) % this.items.length].id);
  }
}
