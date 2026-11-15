// 右クリックメニューとトースト（写真側・動画側で共用）。

const menu = document.getElementById("ctxMenu");

/**
 * 右クリックメニューを出す。
 * items: "-"（区切り） / { head } / { label, key?, check?, off?, act }
 */
export function showMenu(x, y, items) {
  menu.innerHTML = "";
  for (const it of items) {
    if (it === "-") {
      menu.append(document.createElement("hr"));
      continue;
    }
    if (it.head) {
      const h = document.createElement("div");
      h.className = "head";
      h.textContent = it.head;
      menu.append(h);
      continue;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", it.check === undefined ? "menuitem" : "menuitemcheckbox");
    if (it.check !== undefined) b.setAttribute("aria-checked", String(it.check));
    b.disabled = !!it.off;
    b.innerHTML = '<span class="check"></span><span class="label"></span><span class="key"></span>';
    b.querySelector(".check").textContent = it.check ? "✓" : "";
    b.querySelector(".label").textContent = it.label;
    b.querySelector(".key").textContent = it.key || "";
    b.onclick = () => {
      hideMenu();
      it.act();
    };
    menu.append(b);
  }
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
  menu.querySelector("button:not(:disabled)")?.focus();
}

export function hideMenu() {
  menu.hidden = true;
}

export const menuOpen = () => !menu.hidden;

window.addEventListener("pointerdown", (e) => {
  if (!menu.hidden && !e.target.closest("#ctxMenu")) hideMenu();
});
window.addEventListener("blur", hideMenu);

// 全画面中は、全画面にした要素の中にメニューを置かないと見えない
document.addEventListener("fullscreenchange", () => {
  hideMenu();
  (document.fullscreenElement || document.body).append(menu);
});

/** トースト。host（各側の表示領域）の下のほうに出す */
export function makeToast(el) {
  let timer = 0;
  return (text, ms = 1500) => {
    clearTimeout(timer);
    if (!text) {
      el.classList.remove("show");
      return;
    }
    el.textContent = text;
    el.classList.add("show");
    timer = setTimeout(() => el.classList.remove("show"), ms);
  };
}

/** 自然順の比較（img2 が img10 より前） */
export const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
