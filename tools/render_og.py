# -*- coding: utf-8 -*-
"""生成 1200x630 的站点分享图；纸白/墨色，不引入新字体。"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "og-image.png"
PAPER = "#F7F5F0"
INK = "#161513"
MUTED = "#6E6A61"
RULE = "#D9D2C2"
ACCENT = "#B23A2F"
SANS_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]
SANS_BOLD_CANDIDATES = [
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/System/Library/Fonts/PingFang.ttc",
]


def first_existing(paths):
    for p in paths:
        if Path(p).is_file():
            return p
    return None


def font(paths, size):
    path = first_existing(paths)
    if path:
        return ImageFont.truetype(path, size)
    # 没有中文字体时至少不崩；OG 图可由作者在 Windows 上重跑。
    return ImageFont.load_default()


def main():
    im = Image.new("RGB", (1200, 630), PAPER)
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 1199, 629), outline=RULE, width=1)

    d.text((80, 70), "CHINA METRO ATLAS", font=font(SANS_BOLD_CANDIDATES, 18), fill=MUTED)
    d.text((78, 118), "城市轨脉", font=font(SANS_BOLD_CANDIDATES, 96), fill=INK)
    d.text((82, 244), "中国城市轨道交通数据图谱", font=font(SANS_CANDIDATES, 34), fill=MUTED)

    d.rectangle((82, 330, 342, 334), fill=ACCENT)
    d.text((82, 380), "记录线路、编组、时速与自动化等级。", font=font(SANS_CANDIDATES, 24), fill=INK)
    d.text((82, 424), "可按城市、线网筛选，并逐条标注数据缺口。", font=font(SANS_CANDIDATES, 24), fill=MUTED)

    d.text((82, 540), "365 条线路 / 48 个线网 / 61 座城市", font=font(SANS_BOLD_CANDIDATES, 20), fill=INK)
    d.text((82, 575), "metro.jimmylianqwq.top", font=font(SANS_CANDIDATES, 18), fill=MUTED)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    im.save(OUT, optimize=True)
    print(OUT)


if __name__ == "__main__":
    main()
