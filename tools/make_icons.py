"""DuoView の PWA アイコン（左に写真、右に再生ボタン）を作る。

使い方（Pillow が必要）:
    py -3 tools/make_icons.py
出力: icons/icon-192.png と icons/icon-512.png（icons/icon.svg は同じ図形を手で書いたもの）

図形は 64x64 の座標で定義し、1024px で描いてから各サイズに縮小する。
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"

BIG = 1024
K = BIG / 64
SIZES = [192, 512]

NAVY = "#26215C"
SCREEN = "#7F77DD"
PHOTO = "#EEEEFE"
MOUNTAIN = "#534AB7"
AMBER = "#EF9F27"


def s(*v):
    return [x * K for x in v]


def draw_icon() -> Image.Image:
    img = Image.new("RGBA", (BIG, BIG), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(s(2, 2, 62, 62), radius=13 * K, fill=NAVY)

    # 左: 写真（山と太陽）。写真の枠で切り抜く
    photo = Image.new("RGBA", (BIG, BIG), (0, 0, 0, 0))
    pd = ImageDraw.Draw(photo)
    pd.rounded_rectangle(s(7, 14, 32, 50), radius=4 * K, fill=PHOTO)
    pd.ellipse(s(20.5, 19.5, 27.5, 26.5), fill=AMBER)
    pd.polygon(s(7, 50, 15, 33, 21, 41, 25, 37, 32, 46, 32, 50), fill=MOUNTAIN)
    mask = Image.new("L", (BIG, BIG), 0)
    ImageDraw.Draw(mask).rounded_rectangle(s(7, 14, 32, 50), radius=4 * K, fill=255)
    clipped = Image.new("RGBA", (BIG, BIG), (0, 0, 0, 0))
    clipped.paste(photo, (0, 0), mask)
    img.alpha_composite(clipped)

    # 右: 画面と再生ボタン
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(s(35, 14, 57, 50), radius=4 * K, fill=SCREEN)
    d.ellipse(s(38, 24, 54, 40), fill=AMBER)
    d.polygon(s(43.5, 27.5, 51, 32, 43.5, 36.5), fill=NAVY)
    return img


def main():
    big = draw_icon()
    OUT.mkdir(parents=True, exist_ok=True)
    for n in SIZES:
        path = OUT / f"icon-{n}.png"
        big.resize((n, n), Image.LANCZOS).save(path)
        print(f"wrote {path}")


if __name__ == "__main__":
    main()
