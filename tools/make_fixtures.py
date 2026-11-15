"""検証用の画像を test-fixtures/ に作る（公開サイトには含めない。.gitignore 済み）。

使い方（Pillow が必要。HEIC は pillow-heif があるときだけ作る）:
    python tools/make_fixtures.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "test-fixtures"


def pattern(w=300, h=200):
    """位置ごとに色が変わる絵（TIFF のデコード結果を画素単位で比べるため）"""
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = ((x * 255) // (w - 1), (y * 255) // (h - 1), ((x + y) * 7) % 256)
    d = ImageDraw.Draw(img)
    d.rectangle([10, 10, 60, 40], fill=(255, 255, 255))
    d.text((14, 18), "TOP", fill=(0, 0, 0))
    return img


def exif_bytes(orientation=1):
    ex = Image.Exif()
    ex[0x010F] = "TestMaker"
    ex[0x0110] = "Model X100"
    ex[0x0112] = orientation
    ifd = ex.get_ifd(0x8769)
    ifd[0x9003] = "2024:05:01 12:34:56"
    ifd[0x829D] = 2.8
    ifd[0x829A] = 1 / 250
    ifd[0x8827] = 400
    ifd[0x920A] = 35.0
    return ex.tobytes()


def main():
    OUT.mkdir(exist_ok=True)
    (OUT / "sub").mkdir(exist_ok=True)
    ref = pattern()
    ref.save(OUT / "ref.png")

    # 自然順の確認（img2 が img10 より前）
    for n in (2, 10, 1):
        im = Image.new("RGB", (320, 240), (40 * n % 256, 90, 160))
        ImageDraw.Draw(im).text((20, 20), f"img{n}", fill=(255, 255, 255))
        im.save(OUT / f"img{n}.png")

    # 大きい写真風の JPEG と EXIF
    big = ref.resize((4000, 3000))
    big.save(OUT / "photo_big.jpg", quality=90, exif=exif_bytes(1))
    # 横長に保存して Orientation=6（右に90度）→ 縦長で表示されるはず
    ref.save(OUT / "exif_rot6.jpg", quality=92, exif=exif_bytes(6))

    # アニメーション GIF
    frames = []
    for i, c in enumerate([(255, 0, 0), (0, 200, 0), (0, 0, 255)]):
        f = Image.new("RGB", (160, 120), c)
        ImageDraw.Draw(f).text((10, 10), f"frame {i + 1}", fill=(255, 255, 255))
        frames.append(f)
    frames[0].save(OUT / "anim.gif", save_all=True, append_images=frames[1:], duration=300, loop=0)

    Image.new("RGB", (64, 48), (200, 120, 30)).save(OUT / "small.bmp")
    ref.save(OUT / "lossy.webp", quality=80)
    ref.save(OUT / "lossless.webp", lossless=True, exif=exif_bytes(1))

    # TIFF のいろいろな形式（すべて ref.png と同じ絵）
    ref.save(OUT / "t_raw.tif", compression=None)
    ref.save(OUT / "t_lzw.tif", compression="tiff_lzw")
    ref.save(OUT / "t_deflate.tif", compression="tiff_adobe_deflate")
    ref.save(OUT / "t_packbits.tif", compression="packbits")
    ref.save(OUT / "t_jpeg.tif", compression="jpeg", quality=95)
    ref.convert("RGBA").save(OUT / "t_rgba_lzw.tif", compression="tiff_lzw")
    ref.convert("L").save(OUT / "t_gray.tif", compression="tiff_lzw")
    ref.convert("P", palette=Image.ADAPTIVE, colors=64).save(OUT / "t_palette.tif")
    ref.convert("1").save(OUT / "t_1bit.tif")
    ref.convert("CMYK").save(OUT / "t_cmyk.tif")
    # 16bit は 0〜65535 の全域を使う（Pillow の L→I;16 変換は 0〜255 のままなので 257 倍する）
    ref.convert("L").convert("I").point(lambda v: v * 257).convert("I;16").save(OUT / "t_gray16.tif")
    # 正解画像: Pillow でデコードした結果（ブラウザ側の TIFF デコードと画素を比べる）
    for name in ("t_palette", "t_1bit", "t_gray16", "t_cmyk"):
        im = Image.open(OUT / f"{name}.tif")
        (im.convert("I").point(lambda v: v * (1 / 257)).convert("L") if im.mode.startswith("I") else im.convert("RGB")).save(OUT / f"expect_{name}.png")
    page2 = Image.new("RGB", ref.size, (255, 0, 255))
    ref.save(OUT / "t_multipage.tif", compression="tiff_lzw", save_all=True, append_images=[page2])
    # 大きい LZW TIFF（速度の確認用、2400 万画素）
    ref.resize((6000, 4000)).save(OUT / "t_big_lzw.tif", compression="tiff_lzw")

    # 壊れたファイル・画像でないファイル・サブフォルダの画像（一覧に入らないこと）
    (OUT / "broken.jpg").write_bytes(b"\xff\xd8\xff\xe0 this is not a real jpeg" * 10)
    (OUT / "notes.txt").write_text("not an image", encoding="utf-8")
    ref.save(OUT / "sub" / "in_subfolder.png")

    try:
        from pillow_heif import register_heif_opener

        register_heif_opener()
        ref.save(OUT / "photo.heic")
    except Exception as e:  # noqa: BLE001
        print("HEIC は作りませんでした:", e)

    print("wrote", OUT)


if __name__ == "__main__":
    main()
